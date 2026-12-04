import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StructuredJobProfile } from '../lib/db/types';

type GeminiModule = typeof import('../lib/ai/gemini');

const openRouterModel = 'google/gemini-2.5-flash';
const analysisModel = 'gemini-3.5-flash-lite';
const finalModel = 'gemini-3.5-flash';
const jobProfile: StructuredJobProfile = {
  jobTitle: 'Analista de Datos',
  mustHave: [],
  niceToHave: [],
  experienceRequirements: { minYears: 0, description: '' },
  educationRequirements: [],
  languageRequirements: [],
  responsibilities: [],
  contextualRequirements: [],
};

const candidateAnalysis = {
  candidate: { fullName: 'Candidata Sintética' },
  evaluation: { criteria: [] },
  document: { extractionConfidence: 1, needsManualReview: false },
};
const comparison = [{ candidateId: 'synthetic', reasonForRank: 'Cumple los criterios.' }];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Gemini fallback after an OpenRouter model becomes unavailable', () => {
  it.each([
    {
      operation: 'CV analysis',
      run: (gemini: GeminiModule) => gemini.analyzeCandidateDocument({
        document: { type: 'text', mimeType: 'text/plain', text: 'CV sintético.', needsReview: false },
        jobProfile,
        modelOverride: openRouterModel,
      }),
      model: analysisModel,
      response: candidateAnalysis,
      expectedResponse: { ...candidateAnalysis, modelUsed: analysisModel },
    },
    {
      operation: 'job profile parsing',
      run: (gemini: GeminiModule) => gemini.parseJobDescription('Analista de datos.', openRouterModel),
      model: analysisModel,
      response: jobProfile,
    },
    {
      operation: 'finalist comparison',
      run: (gemini: GeminiModule) => gemini.compareFinalists({
        jobProfile,
        candidates: [{
          id: 'synthetic',
          name: 'Candidata Sintética',
          score: 90,
          rank: 1,
          strengths: ['SQL'],
          gaps: [],
          notEvidenced: [],
          experienceYears: 2,
        }],
        modelOverride: openRouterModel,
      }),
      model: finalModel,
      response: comparison,
    },
  ])('uses the configured direct Gemini model for $operation', async ({
    run,
    model,
    response,
    expectedResponse = response,
  }) => {
    vi.stubEnv('OPENROUTER_API_KEY', 'openrouter-test-key');
    vi.stubEnv('OPENROUTER_MODEL', 'google/gemini-3.5-flash');
    vi.stubEnv('GEMINI_API_KEY', 'gemini-test-key');
    vi.stubEnv('GEMINI_ANALYSIS_MODEL', analysisModel);
    vi.stubEnv('GEMINI_FINAL_MODEL', finalModel);
    vi.resetModules();

    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: { message: 'No endpoints found' } }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({
        candidates: [{
          content: { role: 'model', parts: [{ text: JSON.stringify(response) }] },
          finishReason: 'STOP',
        }],
      }));
    vi.stubGlobal('fetch', fetchMock);

    const gemini = await import('../lib/ai/gemini');
    await expect(run(gemini)).resolves.toMatchObject(expectedResponse);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [openRouterRequest, geminiRequest] = fetchMock.mock.calls;
    expect(openRouterRequest[0]).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(JSON.parse(String(openRouterRequest[1]?.body))).toMatchObject({ model: openRouterModel });

    const geminiUrl = new URL(String(geminiRequest[0]));
    expect(geminiUrl.origin).toBe('https://generativelanguage.googleapis.com');
    expect(geminiUrl.pathname.split('/').at(-1)).toBe(`${model}:generateContent`);
  });
});
