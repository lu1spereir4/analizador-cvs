import { GoogleGenerativeAI } from '@google/generative-ai';
import {
  CandidateAnalysisRecord,
  CandidateInterviewGuide,
  InterviewGuideQuestion,
  StructuredJobProfile,
} from '../db/types';
import { analyzeCareerStability } from '../analysis/experience';
import {
  buildDeterministicInterviewGuide,
  formatInterviewGuideAsText,
  resolveCriterionMeta,
} from '../analysis/interviewGuideClient';
import { isOpenRouterConfigured, resolveOpenRouterModel } from './openrouter';
import { parseJsonSafely, retryWithBackoff } from './helpers';

export {
  buildDeterministicInterviewGuide,
  formatInterviewGuideAsText,
  resolveCriterionMeta,
};

const INTERVIEW_GUIDE_SYSTEM_PROMPT = `
Eres un Headhunter Ejecutivo y Psicólogo Organizacional experto en entrevistas por competencias (metodología STAR: Situación, Tarea, Acción, Resultado).
Tu objetivo es diseñar una Guía de Entrevista Personalizada de entre 5 y 7 preguntas agudas para evaluar a un candidato específico según las BRECHAS (gaps), coincidencias parciales y alertas de estabilidad detectadas en su CV frente al perfil del cargo.

Reglas estrictas:
1. Cada pregunta debe ser directa, específica al historial real del candidato (mencionando sus brechas o empresas/roles cuando aporte contexto) y formulada para exigir evidencia STAR concreta (evitando preguntas hipotéticas genéricas).
2. Clasifica cada pregunta en una de estas categorías exactas:
   - "brecha_critica"
   - "validacion_parcial"
   - "estabilidad_trayectoria"
   - "competencia_conductual"
3. En "whatToLookFor" indica qué evidencia concreta valida una buena respuesta y qué señales de alerta (red flags) descartarían al candidato.
4. Responde ÚNICAMENTE en JSON válido con la forma:
{
  "introSummary": "string breve de 1-2 oraciones con el foco estratégico de esta entrevista",
  "questions": [
    {
      "id": "q_1",
      "category": "brecha_critica" | "validacion_parcial" | "estabilidad_trayectoria" | "competencia_conductual",
      "targetGap": "Brecha o criterio específico que se indaga",
      "question": "Pregunta exacta para formular al candidato",
      "whatToLookFor": "Qué respuesta esperada o bandera roja observar"
    }
  ]
}
`.trim();

/**
 * Generates a tailored Interview Guide using AI (OpenRouter / Gemini) with deterministic fallback
 */
export async function generateCandidateInterviewGuide(params: {
  candidate: CandidateAnalysisRecord;
  jobProfile?: StructuredJobProfile | null;
  jobTitle?: string;
  preferAI?: boolean;
}): Promise<CandidateInterviewGuide> {
  const { candidate, jobProfile, jobTitle, preferAI = true } = params;
  const fallback = buildDeterministicInterviewGuide(candidate, jobProfile, jobTitle);

  const hasOpenRouter = isOpenRouterConfigured();
  const hasGemini = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);

  if (!preferAI || (!hasOpenRouter && !hasGemini)) {
    return fallback;
  }

  const profile = candidate.candidate_profile;
  const evalResult = candidate.criterion_evaluation;
  const stability =
    candidate.stability_analysis ||
    analyzeCareerStability(profile?.experience || [], profile?.totalExperienceYears);

  const partialOrMissingCriteria = (evalResult?.criteria || [])
    .filter((c) => c.status !== 'VERIFIED_MATCH')
    .map((c) => {
      const meta = resolveCriterionMeta(c.criterionId, jobProfile);
      return `- [${c.status}] ${meta.label} (${meta.isMustHave ? 'Obligatorio' : 'Deseable'}): ${c.notes || 'Sin evidencia suficiente'}`;
    })
    .join('\n');

  const userPrompt = `
CARGO OBJETIVO: ${jobTitle || jobProfile?.jobTitle || 'Cargo Profesional'}
CANDIDATO: ${profile?.fullName || 'Candidato'} (${profile?.currentRole || 'Sin cargo actual'})
SCORE CV: ${candidate.score}/100 | COBERTURA MUST-HAVE: ${candidate.must_have_coverage}% | EXP. RELEVANTE: ${candidate.relevant_experience} años
ESTABILIDAD LABORAL: ${stability.level} (${stability.score}/100) — ${stability.summary}

EXPERIENCIA RECIENTE:
${(profile?.experience || [])
  .slice(0, 4)
  .map((e) => `- ${e.role} en ${e.company} (${e.startDate || '?'} a ${e.endDate || (e.isCurrent ? 'Actual' : '?')})`)
  .join('\n')}

BRECHAS DETECTADAS EN CV:
${(evalResult?.gaps || []).map((g) => `- ${g}`).join('\n') || '- Ninguna explícita'}

NO EVIDENCIADOS EN CV:
${(evalResult?.notEvidenced || []).map((n) => `- ${n}`).join('\n') || '- Ninguno explícito'}

CRITERIOS PARCIALES O PENDIENTES DE VALIDAR:
${partialOrMissingCriteria || '- Todos los criterios principales verificados; indagar profundidad y liderazgo'}

FORTALEZAS A CONTRASTAR:
${(evalResult?.strengths || []).slice(0, 4).map((s) => `- ${s}`).join('\n')}

Genera la Guía de Preguntas de Entrevista en JSON.
`.trim();

  try {
    let rawResponse = '';

    if (hasOpenRouter) {
      const apiKey = process.env.OPENROUTER_API_KEY!.trim();
      const modelName = resolveOpenRouterModel();
      rawResponse = await retryWithBackoff(async () => {
        const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'http://localhost:3001',
            'X-Title': 'Analizador de CVs - Guía de Entrevista',
          },
          body: JSON.stringify({
            model: modelName,
            messages: [
              { role: 'system', content: INTERVIEW_GUIDE_SYSTEM_PROMPT },
              { role: 'user', content: userPrompt },
            ],
            temperature: 0.25,
            max_tokens: 3500,
            response_format: { type: 'json_object' },
          }),
        });
        if (!res.ok) throw new Error(`OpenRouter status ${res.status}`);
        const data = await res.json();
        return data.choices?.[0]?.message?.content || '';
      }, 2);
    } else {
      const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);
      const rawGeminiModel = process.env.GEMINI_ANALYSIS_MODEL || 'gemini-2.5-flash';
      const geminiModel = rawGeminiModel === 'gemini-3.6-flash' ? 'gemini-2.5-flash' : rawGeminiModel;
      const model = genAI.getGenerativeModel({
        model: geminiModel,
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.25,
          maxOutputTokens: 3500,
        },
        systemInstruction: INTERVIEW_GUIDE_SYSTEM_PROMPT,
      });
      rawResponse = await retryWithBackoff(async () => {
        const res = await model.generateContent(userPrompt);
        return res.response.text();
      }, 2);
    }

    const parsed = parseJsonSafely(rawResponse);
    const validCategories = new Set([
      'brecha_critica',
      'validacion_parcial',
      'estabilidad_trayectoria',
      'competencia_conductual',
    ]);

    const rawQuestions = Array.isArray(parsed?.questions) ? parsed.questions : [];
    const normalizedQuestions: InterviewGuideQuestion[] = rawQuestions
      .filter((q: any) => q && q.question)
      .slice(0, 8)
      .map((q: any, idx: number) => ({
        id: String(q.id || `q_${idx + 1}`),
        category: validCategories.has(q.category) ? q.category : 'brecha_critica',
        targetGap: String(q.targetGap || 'Validación de perfil'),
        question: String(q.question),
        whatToLookFor: String(q.whatToLookFor || 'Evidencia concreta bajo estructura STAR.'),
      }));

    if (normalizedQuestions.length === 0) {
      return fallback;
    }

    return {
      generatedAt: new Date().toISOString(),
      mode: 'ai',
      introSummary: String(parsed?.introSummary || fallback.introSummary),
      questions: normalizedQuestions,
    };
  } catch (err) {
    console.warn('[InterviewGuide] Fallback a generador determinista:', err);
    return fallback;
  }
}
