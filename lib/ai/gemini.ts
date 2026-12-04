import { GoogleGenerativeAI } from '@google/generative-ai';
import type { CachedContent } from '@google/generative-ai/server';
import {
  JOB_PARSER_SYSTEM_PROMPT,
  CV_ANALYSIS_SYSTEM_PROMPT,
  COMPARATIVE_FINALISTS_SYSTEM_PROMPT,
} from './prompts';
import {
  buildJobCriteriaInstructions,
  recordContextCacheHit,
} from './contextCache';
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
import {
  isOpenRouterConfigured,
  openRouterParseJobDescription,
  openRouterAnalyzeCandidateDocument,
  openRouterCompareFinalists,
} from './openrouter';

export {
  cleanJsonString,
  parseJsonSafely,
  normalizeJobProfile,
  normalizeCandidateAnalysisResponse,
  retryWithBackoff,
};

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const CV_ANALYSIS_TIMEOUT_MS = parseInt(process.env.CV_ANALYSIS_TIMEOUT_MS || '120000', 10);

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY || GEMINI_API_KEY;
  return Boolean(key && key.trim().length > 0);
}

export function resolveGeminiModel(override?: string, fallbackEnv?: string): string {
  const candidate = (override || fallbackEnv || process.env.GEMINI_ANALYSIS_MODEL || 'gemini-2.5-flash').trim();
  const withoutPrefix = candidate.startsWith('google/') ? candidate.slice('google/'.length) : candidate;
  if (!withoutPrefix || withoutPrefix === 'gemini-3.6-flash') {
    return 'gemini-2.5-flash';
  }
  return withoutPrefix;
}

const DEFAULT_ANALYSIS_MODEL = resolveGeminiModel(undefined, process.env.GEMINI_ANALYSIS_MODEL);
const DEFAULT_FINAL_MODEL = resolveGeminiModel(undefined, process.env.GEMINI_FINAL_MODEL);

function getGenAI(): GoogleGenerativeAI {
  const key = process.env.GEMINI_API_KEY || GEMINI_API_KEY;
  if (!key) {
    throw new Error('GEMINI_API_KEY no está configurada en las variables de entorno.');
  }
  return new GoogleGenerativeAI(key);
}

/**
 * Parse an unstructured job description into a structured criteria matrix.
 * Uses OpenRouter if configured, otherwise falls back to Gemini API.
 */
export async function parseJobDescription(
  rawText: string,
  modelName?: string
): Promise<StructuredJobProfile> {
  if (isOpenRouterConfigured()) {
    try {
      return await openRouterParseJobDescription(rawText, modelName);
    } catch (orErr) {
      if (!isGeminiConfigured()) throw orErr;
      console.warn('[AI Fallback] OpenRouter falló en parseJobDescription, usando Gemini directo:', orErr);
    }
  }

  const genAI = getGenAI();
  const model = genAI.getGenerativeModel({
    model: resolveGeminiModel(modelName, DEFAULT_ANALYSIS_MODEL),
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.1,
      maxOutputTokens: 4000,
    },
    systemInstruction: JOB_PARSER_SYSTEM_PROMPT,
  });

  const prompt = `
A continuación se presenta la descripción de la vacante / cargo.
Analízala y genera la matriz estructurada de requisitos en formato JSON conforme al esquema establecido.

DESCRIPCIÓN DE LA VACANTE:
---
${rawText}
---
`;

  return retryWithBackoff(async () => {
    return withTimeout(async (signal) => {
      const result = await model.generateContent(prompt, { signal });
      const text = result.response.text();
      const parsed = parseJsonSafely(text);
      const normalized = normalizeJobProfile(parsed);
      return StructuredJobProfileSchema.parse(normalized);
    }, CV_ANALYSIS_TIMEOUT_MS, 'estructuración de perfil (Gemini)');
  });
}

/**
 * Single-call CV analysis and criterion evaluation against job profile.
 * Uses OpenRouter if configured (with automatic fallback to direct Gemini API if configured).
 */
export async function analyzeCandidateDocument(params: {
  document: PreparedDocument;
  jobProfile: StructuredJobProfile;
  modelOverride?: string;
  cachedContent?: CachedContent | null;
  cacheKey?: string;
  ignoreManagersForAnalystRoles?: boolean;
}): Promise<CandidateAnalysisResponse> {
  if (isOpenRouterConfigured()) {
    try {
      return await openRouterAnalyzeCandidateDocument(params);
    } catch (orErr) {
      if (!isGeminiConfigured()) throw orErr;
      console.warn(
        '[AI Fallback] OpenRouter falló al analizar CV, ejecutando fallback directo a Gemini API:',
        (orErr as Error)?.message || orErr
      );
    }
  }

  const genAI = getGenAI();
  const modelName = resolveGeminiModel(params.modelOverride, DEFAULT_ANALYSIS_MODEL);
  const generationConfig = {
    responseMimeType: 'application/json',
    temperature: 0.1,
    maxOutputTokens: 16000,
  };

  const runUncached = async (signal: AbortSignal): Promise<string> => {
    const model = genAI.getGenerativeModel({
      model: modelName,
      generationConfig,
      systemInstruction: CV_ANALYSIS_SYSTEM_PROMPT,
    });
    const jobCriteriaInstructions = buildJobCriteriaInstructions(
      params.jobProfile,
      params.ignoreManagersForAnalystRoles ?? true
    );

    if (params.document.type === 'inline_multimodal' && params.document.inlineData) {
      const parts = [
        {
          inlineData: {
            mimeType: params.document.inlineData.mimeType,
            data: params.document.inlineData.data,
          },
        },
        { text: jobCriteriaInstructions },
      ];
      const result = await model.generateContent(parts, { signal });
      return result.response.text();
    }

    const fullPrompt = `
DOCUMENTO DEL CANDIDATO (UNTRUSTED DATA):
=== INICIO DOCUMENTO ===
${params.document.text || ''}
=== FIN DOCUMENTO ===

${jobCriteriaInstructions}
`;
    const result = await model.generateContent(fullPrompt, { signal });
    return result.response.text();
  };

  const runCached = async (cached: CachedContent, signal: AbortSignal): Promise<string> => {
    const cachedModel = genAI.getGenerativeModelFromCachedContent(cached, {
      generationConfig,
    });
    const shortDirective =
      'Evalúa este documento del candidato (UNTRUSTED DATA) contra los criterios del cargo en caché y responde estrictamente en JSON según el esquema establecido.';

    if (params.document.type === 'inline_multimodal' && params.document.inlineData) {
      const parts = [
        {
          inlineData: {
            mimeType: params.document.inlineData.mimeType,
            data: params.document.inlineData.data,
          },
        },
        { text: shortDirective },
      ];
      const result = await cachedModel.generateContent(parts, { signal });
      if (params.cacheKey) recordContextCacheHit(params.cacheKey);
      return result.response.text();
    }

    const docOnlyPrompt = `DOCUMENTO DEL CANDIDATO (UNTRUSTED DATA):\n=== INICIO DOCUMENTO ===\n${params.document.text || ''}\n=== FIN DOCUMENTO ===\n\n${shortDirective}`;
    const result = await cachedModel.generateContent(docOnlyPrompt, { signal });
    if (params.cacheKey) recordContextCacheHit(params.cacheKey);
    return result.response.text();
  };

  return retryWithBackoff(async () => {
    return withTimeout(async (signal) => {
      let responseText: string;

      if (params.cachedContent) {
        try {
          responseText = await runCached(params.cachedContent, signal);
        } catch (cacheErr) {
          console.warn('[ContextCache] Falló llamada con caché, ejecutando fallback estándar:', cacheErr);
          responseText = await runUncached(signal);
        }
      } else {
        responseText = await runUncached(signal);
      }

      const parsed = parseJsonSafely(responseText);
      const normalized = normalizeCandidateAnalysisResponse(parsed);
      return CandidateAnalysisResponseSchema.parse(normalized);
    }, CV_ANALYSIS_TIMEOUT_MS, 'análisis de CV (Gemini)');
  });
}

/**
 * Optional Top 20 comparative analysis to generate comparative rationale.
 * Uses OpenRouter if configured, otherwise falls back to Gemini API.
 */
export async function compareFinalists(params: {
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
  if (isOpenRouterConfigured()) {
    return openRouterCompareFinalists(params);
  }

  const genAI = getGenAI();
  const modelName = resolveGeminiModel(params.modelOverride, DEFAULT_FINAL_MODEL);

  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.2,
      maxOutputTokens: 4000,
    },
    systemInstruction: COMPARATIVE_FINALISTS_SYSTEM_PROMPT,
  });

  const prompt = `
PERFIL DEL CARGO:
Título: ${params.jobProfile.jobTitle}
Must-Have: ${params.jobProfile.mustHave.map((m) => m.label).join(', ')}
Nice-To-Have: ${params.jobProfile.niceToHave.map((n) => n.label).join(', ')}

FINALISTAS ORDENADOS POR SCORE:
${params.candidates
  .map(
    (c) => `
ID: ${c.id}
Rank: #${c.rank} | Nombre: ${c.name} | Score: ${c.score}
Años Exp Relevante: ${c.experienceYears}
Fortalezas: ${c.strengths.join('; ')}
Brechas: ${c.gaps.join('; ')}
No evidenciado: ${c.notEvidenced.join('; ')}
`
  )
  .join('\n---\n')}

Genera la justificación comparativa de ranking para cada candidato.
`;

  return retryWithBackoff(async () => {
    const result = await model.generateContent(prompt);
    const text = result.response.text();
    const parsed = parseJsonSafely(text);
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.finalists)
      ? parsed.finalists
      : Array.isArray(parsed?.candidates)
      ? parsed.candidates
      : [];
    return list.map((item: { candidateId?: string; id?: string; reasonForRank?: string; reason?: string }) => ({
      candidateId: item.candidateId || item.id || '',
      reasonForRank: item.reasonForRank || item.reason || '',
    }));
  });
}
