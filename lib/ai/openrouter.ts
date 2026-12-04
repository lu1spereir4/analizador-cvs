import {
  JOB_PARSER_SYSTEM_PROMPT,
  CV_ANALYSIS_SYSTEM_PROMPT,
  COMPARATIVE_FINALISTS_SYSTEM_PROMPT,
} from './prompts';
import { buildJobCriteriaInstructions } from './contextCache';
import {
  StructuredJobProfileSchema,
  CandidateAnalysisResponseSchema,
  type CandidateAnalysisResponse,
} from './schemas';
import { StructuredJobProfile } from '../db/types';
import { PreparedDocument } from '../documents/normalize';
import {
  cleanJsonString,
  parseJsonSafely,
  normalizeJobProfile,
  normalizeCandidateAnalysisResponse,
  retryWithBackoff,
  withTimeout,
} from './helpers';

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
export const DEFAULT_OPENROUTER_MODEL = 'google/gemini-3.5-flash-lite';
const CV_ANALYSIS_TIMEOUT_MS = parseInt(process.env.CV_ANALYSIS_TIMEOUT_MS || '120000', 10);

export function isOpenRouterConfigured(): boolean {
  const key = process.env.OPENROUTER_API_KEY;
  return Boolean(key && key.trim().length > 0);
}

/**
 * Resolves a valid OpenRouter provider/model slug even if a bare Gemini model name
 * (or legacy 'gemini-3.6-flash') was passed as override.
 */
export function resolveOpenRouterModel(override?: string): string {
  const envModel = process.env.OPENROUTER_MODEL?.trim();
  const raw = override?.trim();

  if (!raw || raw === 'gemini-3.6-flash' || raw === 'google/gemini-3.6-flash') {
    return envModel || DEFAULT_OPENROUTER_MODEL;
  }

  if (raw.includes('/')) {
    return raw;
  }

  if (envModel) {
    return envModel;
  }

  if (raw.startsWith('gemini-')) {
    return `google/${raw}`;
  }

  return DEFAULT_OPENROUTER_MODEL;
}

function getOpenRouterHeaders(): Record<string, string> {
  const key = process.env.OPENROUTER_API_KEY?.trim() || '';
  if (!key) {
    throw new Error('OPENROUTER_API_KEY no está configurada.');
  }
  return {
    'Authorization': `Bearer ${key}`,
    'Content-Type': 'application/json',
    'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
    'X-Title': 'Analizador de CVs',
  };
}

/**
 * Parse job description using OpenRouter
 */
export async function openRouterParseJobDescription(
  rawText: string,
  modelName?: string
): Promise<StructuredJobProfile> {
  const resolvedModel = resolveOpenRouterModel(modelName);
  const prompt = `A continuación se presenta la descripción de la vacante / cargo.
Analízala y genera la matriz estructurada de requisitos en formato JSON conforme al esquema establecido.

DESCRIPCIÓN DE LA VACANTE:
---
${rawText}
---`;

  return retryWithBackoff(async () => {
    return withTimeout(async (signal) => {
      const res = await fetch(OPENROUTER_API_URL, {
        method: 'POST',
        headers: getOpenRouterHeaders(),
        signal,
        body: JSON.stringify({
          model: resolvedModel,
          messages: [
            { role: 'system', content: JOB_PARSER_SYSTEM_PROMPT },
            { role: 'user', content: prompt },
          ],
          temperature: 0.1,
          max_tokens: 4000,
          response_format: { type: 'json_object' },
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`[OpenRouter Error ${res.status}]: ${errText}`);
      }

      const data = await res.json();
      if (data?.error) {
        throw new Error(
          `[OpenRouter Error ${data.error.code || 'API'}]: ${data.error.message || JSON.stringify(data.error)}`
        );
      }
      const text = data.choices?.[0]?.message?.content || '';
      const parsed = parseJsonSafely(text);
      const normalized = normalizeJobProfile(parsed);
      return StructuredJobProfileSchema.parse(normalized);
    }, CV_ANALYSIS_TIMEOUT_MS, 'estructuración de perfil del cargo');
  });
}

/**
 * Analyze candidate document using OpenRouter with multimodal PDF and image support
 */
export async function openRouterAnalyzeCandidateDocument(params: {
  document: PreparedDocument;
  jobProfile: StructuredJobProfile;
  modelOverride?: string;
  ignoreManagersForAnalystRoles?: boolean;
}): Promise<CandidateAnalysisResponse & { modelUsed: string }> {
  const modelName = resolveOpenRouterModel(params.modelOverride);

  const jobCriteriaInstructions = buildJobCriteriaInstructions(
    params.jobProfile,
    params.ignoreManagersForAnalystRoles ?? true
  );

  // Place static job criteria first with cache_control so Gemini / OpenRouter prompt caching hits across hundreds of CVs
  const userContent: any[] = [
    {
      type: 'text',
      text: jobCriteriaInstructions,
      cache_control: { type: 'ephemeral' },
    },
  ];

  if (params.document.type === 'inline_multimodal' && params.document.inlineData) {
    const mime = params.document.inlineData.mimeType;
    const base64Data = params.document.inlineData.data;

    if (mime === 'application/pdf') {
      userContent.push({
        type: 'file',
        file: {
          filename: 'cv.pdf',
          file_data: `data:application/pdf;base64,${base64Data}`,
        },
      });
    } else {
      userContent.push({
        type: 'image_url',
        image_url: {
          url: `data:${mime};base64,${base64Data}`,
        },
      });
    }
  } else {
    userContent.push({
      type: 'text',
      text: `DOCUMENTO DEL CANDIDATO (UNTRUSTED DATA):\n=== INICIO DOCUMENTO ===\n${params.document.text || ''}\n=== FIN DOCUMENTO ===`,
    });
  }

  return retryWithBackoff(async () => {
    return withTimeout(async (signal) => {
      const res = await fetch(OPENROUTER_API_URL, {
        method: 'POST',
        headers: getOpenRouterHeaders(),
        signal,
        body: JSON.stringify({
          model: modelName,
          messages: [
            {
              role: 'system',
              content: [
                {
                  type: 'text',
                  text: CV_ANALYSIS_SYSTEM_PROMPT,
                  cache_control: { type: 'ephemeral' },
                },
              ],
            },
            { role: 'user', content: userContent },
          ],
          temperature: 0.1,
          max_tokens: 16000,
          response_format: { type: 'json_object' },
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`[OpenRouter Error ${res.status}]: ${errText}`);
      }

      const data = await res.json();
      if (data?.error) {
        throw new Error(
          `[OpenRouter Error ${data.error.code || 'API'}]: ${data.error.message || JSON.stringify(data.error)}`
        );
      }
      const responseText = data.choices?.[0]?.message?.content || '';
      if (!responseText) {
        throw new Error('OpenRouter retornó una respuesta vacía');
      }

      const parsed = parseJsonSafely(responseText);
      const normalized = normalizeCandidateAnalysisResponse(parsed);
      const modelUsed = typeof data.model === 'string' && data.model.trim() ? data.model : modelName;
      return { ...CandidateAnalysisResponseSchema.parse(normalized), modelUsed };
    }, CV_ANALYSIS_TIMEOUT_MS, 'análisis de CV (OpenRouter)');
  });
}

/**
 * Compare finalists using OpenRouter
 */
export async function openRouterCompareFinalists(params: {
  jobProfile: StructuredJobProfile;
  candidates: Array<{
    id: string;
    name: string;
    score: number;
    rank: number;
    strengths: string[];
    gaps: string[];
    notEvidenced: string[];
    experienceYears: number;
  }>;
  modelOverride?: string;
}): Promise<Array<{ candidateId: string; reasonForRank: string }>> {
  const modelName = resolveOpenRouterModel(params.modelOverride);

  const prompt = `
CARGO EVALUADO: ${params.jobProfile.jobTitle}

FINALISTAS A COMPARAR:
${JSON.stringify(params.candidates, null, 2)}

Genera la justificación comparativa de ranking para cada candidato.
`;

  return retryWithBackoff(async () => {
    const res = await fetch(OPENROUTER_API_URL, {
      method: 'POST',
      headers: getOpenRouterHeaders(),
      body: JSON.stringify({
        model: modelName,
        messages: [
          { role: 'system', content: COMPARATIVE_FINALISTS_SYSTEM_PROMPT },
          { role: 'user', content: prompt },
        ],
        temperature: 0.2,
        max_tokens: 4000,
        response_format: { type: 'json_object' },
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`[OpenRouter Error ${res.status}]: ${errText}`);
    }

    const data = await res.json();
    const text = data.choices?.[0]?.message?.content || '[]';
    const parsed = parseJsonSafely(text);
    const items = Array.isArray(parsed) ? parsed : (parsed.candidates || parsed.results || []);
    return items.map((item: any) => ({
      candidateId: String(item.candidateId || item.id || ''),
      reasonForRank: String(item.reasonForRank || item.reason || ''),
    }));
  });
}
