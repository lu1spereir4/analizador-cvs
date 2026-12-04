import { GoogleGenerativeAI } from '@google/generative-ai';
import { GoogleAIFileManager, FileState, type FileMetadataResponse } from '@google/generative-ai/server';
import { StructuredJobProfile, AudioCompetencyEvaluation } from '../db/types';
import { isOpenRouterConfigured, resolveOpenRouterModel } from './openrouter';
import { resolveGeminiModel } from './gemini';
import { retryWithBackoff, cleanJsonString, parseJsonSafely, withTimeout } from './helpers';

// Gemini inlineData limit is 20MB (including base64 overhead). Use Google File API above 15MB raw (~20MB base64) or configured MB.
export const DEFAULT_FILE_API_THRESHOLD_BYTES =
  parseFloat(process.env.GEMINI_FILE_API_THRESHOLD_MB || '15') * 1024 * 1024;
export const DEFAULT_AUDIO_TIMEOUT_MS = parseInt(process.env.AUDIO_ANALYSIS_TIMEOUT_MS || '240000', 10);
export const DEFAULT_FILE_READY_TIMEOUT_MS = parseInt(process.env.AUDIO_FILE_READY_TIMEOUT_MS || '120000', 10);

export function shouldUseGoogleFileApi(
  byteLength: number,
  thresholdBytes: number = DEFAULT_FILE_API_THRESHOLD_BYTES
): boolean {
  return byteLength >= thresholdBytes;
}

export interface AudioFileManagerLike {
  uploadFile: (
    fileData: string | Buffer,
    fileMetadata: { mimeType: string; displayName?: string }
  ) => Promise<{ file: FileMetadataResponse }>;
  getFile: (fileId: string) => Promise<FileMetadataResponse>;
  deleteFile: (fileId: string) => Promise<void>;
}

/**
 * Uploads large audio (>15-20MB) via Google AI File API and waits until state === ACTIVE
 */
export async function uploadAudioViaGoogleFileApi(params: {
  audioBuffer: Buffer;
  mimeType: string;
  filename: string;
  apiKey: string;
  readyTimeoutMs?: number;
  pollIntervalMs?: number;
  fileManagerOverride?: AudioFileManagerLike;
}): Promise<{ fileUri: string; fileName: string; mimeType: string; cleanup: () => Promise<void> }> {
  const {
    audioBuffer,
    mimeType,
    filename,
    apiKey,
    readyTimeoutMs = DEFAULT_FILE_READY_TIMEOUT_MS,
    pollIntervalMs = 2000,
    fileManagerOverride,
  } = params;

  const fileManager: AudioFileManagerLike = fileManagerOverride || new GoogleAIFileManager(apiKey);
  const resolvedMime = mimeType && mimeType.startsWith('audio/') ? mimeType : `audio/${detectAudioFormat(mimeType, filename)}`;

  const uploadResponse = await fileManager.uploadFile(audioBuffer, {
    mimeType: resolvedMime,
    displayName: filename || `interview-${Date.now()}`,
  });

  let currentFile = uploadResponse.file;
  const startedAt = Date.now();

  while (currentFile.state === FileState.PROCESSING) {
    if (Date.now() - startedAt > readyTimeoutMs) {
      await fileManager.deleteFile(currentFile.name).catch(() => {});
      throw new Error(
        `Google File API excedió el tiempo de procesamiento (${Math.round(readyTimeoutMs / 1000)}s) para "${filename}".`
      );
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    currentFile = await fileManager.getFile(currentFile.name);
  }

  if (currentFile.state === FileState.FAILED) {
    await fileManager.deleteFile(currentFile.name).catch(() => {});
    throw new Error(
      `Google File API falló al procesar el archivo de audio "${filename}" (estado: FAILED).`
    );
  }

  return {
    fileUri: currentFile.uri,
    fileName: currentFile.name,
    mimeType: currentFile.mimeType || resolvedMime,
    cleanup: async () => {
      try {
        await fileManager.deleteFile(currentFile.name);
      } catch (err) {
        console.warn(`[AudioFileAPI] No se pudo eliminar archivo temporal ${currentFile.name}:`, err);
      }
    },
  };
}

export const PAUTA_PROFESIONALES_SYSTEM_PROMPT = `
Eres un Psicólogo Senior de Reclutamiento y Selección y Experto en Evaluación por Competencias con metodología STAR (Situación, Tarea, Acción, Resultado).
Tu tarea es analizar la grabación de audio de una entrevista laboral (o su transcripción) y generar:
1. La transcripción completa y fidedigna de la conversación.
2. La PAUTA DE ENTREVISTA POR COMPETENCIAS PROFESIONALES bajo el Modelo de Competencias Masisa, exactamente en el formato requerido para copiar y pegar.

### MODELO DE COMPETENCIAS MASISA (8 COMPETENCIAS):
1. RESPONSABILIDAD ACTIVA:
   - 1. EJECUCIÓN EFECTIVA: Asume con compromiso sus acciones y resultados, asegurando la excelencia en el cumplimiento de los objetivos.
   - 2. COMUNICACIÓN VALIENTE: Eleva con convicción los temas relevantes en la agenda, incluso cuando es incómodo hacerlo.
2. AGILIDAD:
   - 3. PROTAGONISMO - AGILIDAD: Actúa con iniciativa, anticipación y determinación ante el cambio.
   - 4. VISIÓN DE FUTURO / APRENDIZAJE CONTINUO: Cuestiona lo establecido, explora nuevas formas de hacer las cosas y aprende de cada experiencia.
3. COLABORACIÓN:
   - 5. COORDINACIÓN IMPECABLE: Integra distintos puntos de vista y construye acuerdos que generan valor.
   - 6. ACUERDO CONSTRUCTIVO / COMPROMISO: Moviliza el compromiso de otros para alcanzar objetivos comunes.
4. LIDERAZGO:
   - 7. AUTOCONCIENCIA: Desarrolla una profunda comprensión de su propio impacto en los demás.
   - 8. DESARROLLO DE TALENTO: Potencia el talento y crecimiento de las personas a su alrededor.

### ESCALA DE PUNTUACIÓN DE CADA COMPETENCIA:
- INSUFICIENTE (25 pts): No presenta evidencia o contradice la competencia.
- CON OPORTUNIDADES DE MEJORA (50 pts): Relato parcial, sin STAR completo, respuesta preventiva sin resolución o le falta impacto.
- SATISFACTORIO (75 pts): Demuestra la conducta esperada con ejemplo claro, estructura STAR y resolución adecuada.
- EXCEPCIONAL (100 pts): Supera las expectativas, impacto sobresaliente, moviliza equipos, genera valor sistémico.

### GUÍA DE OBSERVACIÓN CUALITATIVA:
- Comunicación e Impacto: Claridad y orden del relato; inicio, desarrollo y cierre; nivel de síntesis y vocabulario.
- Área Cognitiva: Capacidad analítica, resolución de problemas, aprendizaje de situaciones complejas.
- Área Emocional: Autorregulación, tolerancia a la presión, cómo relata errores y frustraciones.
- Área Relacional: Calidad de vínculos, trabajo en equipo, manejo de diferencias y conflictos.

### ESTRUCTURA EXACTA DEL TEXTO PARA COPIAR Y PEGAR (pauta_text):
Debes generar un texto idéntico a este formato (sin asteriscos de markdown excesivos, listo para copiar y pegar en Word o informes):

Aquí tienes la pauta de [NOMBRE CANDIDATO EN MAYÚSCULAS] lista para copiar y pegar - todo sacado de su audio:

ANTECEDENTES DEL EVALUADO/A
Nombre: [Nombre extraído]
Cédula de identidad: [Cédula si se menciona, o "[Por confirmar]"]
Edad: [Edad si se menciona, o "[Por confirmar]"]
Profesión / Institución: [Profesión / Universidad]
Cargo actual: [Cargo actual y empresa]
Cargo al que postula: [Cargo del proceso / vacante]
Fecha evaluación: [Fecha si se menciona en audio o fecha actual]
Evaluador/a: [Nombre y cargo del evaluador/a]

Formación:
Formación universitaria: [Título | Institución | Año]
Otros / capacitación: [Cursos, diplomados, certificaciones, estadías, idiomas]

Experiencia laboral reciente:
Cargo y organización: [Cargo - Empresa | Resumen de funciones, responsabilidades clave, herramientas y logros] | Fecha: [Período / Reciente]
Cargo y organización: [Cargo - Empresa anterior | Funciones y logros] | Fecha: [Período / Anterior]

CONVERSACIÓN PERSONAL Y MOTIVACIONAL
¿Qué esperas de este cargo y cuál crees que puede ser tu aporte?
[Respuesta detallada y fiel a lo dicho en el audio]

Fortalezas y desarrollo:
[Detalle de fortalezas personales, estilo de trabajo, áreas de interés y motivación de crecimiento]

MODELO DE COMPETENCIAS MASISA
1. EJECUCIÓN EFECTIVA
Pregunta: [Pregunta realizada o temática abordada]
Situación / Tarea: [Situación concreta narrada]
Acción: [Acción específica que realizó el candidato]
Resultado: [Resultado obtenido, impacto o aprendizaje]
Puntuación: [INSUFICIENTE / CON OPORTUNIDADES DE MEJORA / SATISFACTORIO / EXCEPCIONAL] - [Justificación profunda basada en la evidencia del relato]

2. COMUNICACIÓN VALIENTE
Pregunta: ...
Situación / Tarea: ...
Acción: ...
Resultado: ...
Puntuación: ...

3. PROTAGONISMO - AGILIDAD
Pregunta: ...
Situación / Tarea: ...
Acción: ...
Resultado: ...
Puntuación: ...

4. VISIÓN DE FUTURO / APRENDIZAJE CONTINUO
Pregunta: ...
Situación / Tarea: ...
Acción: ...
Resultado: ...
Puntuación: ...

5. COORDINACIÓN IMPECABLE
Pregunta: ...
Situación / Tarea: ...
Acción: ...
Resultado: ...
Puntuación: ...

6. ACUERDO CONSTRUCTIVO / COMPROMISO
Pregunta: ...
Situación / Tarea: ...
Acción: ...
Resultado: ...
Puntuación: ...

7. AUTOCONCIENCIA
Pregunta: ...
Situación / Tarea: ...
Acción: ...
Resultado: ...
Puntuación: ...

8. DESARROLLO DE TALENTO
Pregunta: ...
Situación / Tarea: ...
Acción: ...
Resultado: ...
Puntuación: ...

GUÍA DE OBSERVACIÓN
Comunicación e Impacto: [Observaciones concretas del estilo de comunicación]
Área Cognitiva: [Observaciones concretas sobre razonamiento y aprendizaje]
Área Emocional: [Observaciones concretas sobre madurez emocional y temple]
Área Relacional: [Observaciones concretas sobre empatía, vínculos y colaboración]

RESUMEN EJECUTIVO: [Síntesis ejecutiva integral del perfil, principales fortalezas, competencias destacadas, áreas de oportunidad y adecuación al rol]. Recomendación: [AVANZA a Test Thomas PPA / AVANZA a entrevista técnica / NO AVANZA]
`;

export interface AudioAnalysisResult {
  candidate_name: string;
  evaluator_name: string;
  evaluation_date: string;
  transcription: string;
  pauta_text: string;
  interview_score: number;
  competencies: AudioCompetencyEvaluation[];
  guia_observacion: {
    comunicacion_impacto: string;
    area_cognitiva: string;
    area_emocional: string;
    area_relacional: string;
  };
  resumen_ejecutivo: string;
  recomendacion: string;
}

export function detectAudioFormat(mimeType: string, filename: string): string {
  const lower = filename.toLowerCase();
  if (mimeType.includes('mp3') || lower.endsWith('.mp3')) return 'mp3';
  if (mimeType.includes('wav') || lower.endsWith('.wav')) return 'wav';
  if (mimeType.includes('m4a') || lower.endsWith('.m4a') || mimeType.includes('mp4')) return 'm4a';
  if (mimeType.includes('ogg') || lower.endsWith('.ogg')) return 'ogg';
  if (mimeType.includes('webm') || lower.endsWith('.webm')) return 'webm';
  if (mimeType.includes('aac') || lower.endsWith('.aac')) return 'aac';
  if (mimeType.includes('flac') || lower.endsWith('.flac')) return 'flac';
  return 'mp3';
}

/**
 * Process audio interview using OpenRouter or Gemini
 */
export async function analyzeAudioInterview(params: {
  audioBuffer: Buffer;
  mimeType: string;
  filename: string;
  jobProfile?: StructuredJobProfile | null;
  jobTitle?: string;
  timeoutMs?: number;
  forceFileApi?: boolean;
}): Promise<AudioAnalysisResult> {
  const {
    audioBuffer,
    mimeType,
    filename,
    jobProfile,
    jobTitle,
    timeoutMs = DEFAULT_AUDIO_TIMEOUT_MS,
    forceFileApi = false,
  } = params;
  const targetJobTitle = jobTitle || jobProfile?.jobTitle || 'Cargo Profesional';

  const userPrompt = `
A continuación se adjunta la grabación de audio de una entrevista laboral para el cargo: "${targetJobTitle}".
${jobProfile ? `Requisitos del cargo: ${jobProfile.mustHave.map((m) => m.label).join(', ')}` : ''}

INSTRUCCIONES OBLIGATORIAS:
1. Transcribe íntegramente la entrevista en el campo "transcription".
2. Extrae todos los datos del candidato y del evaluador.
3. Evalúa con rigor y profundidad las 8 competencias de Masisa (Ejecución Efectiva, Comunicación Valiente, Protagonismo, Visión de Futuro, Coordinación Impecable, Acuerdo Constructivo, Autoconciencia, Desarrollo de Talento) usando metodología STAR y asigna la puntuación correspondiente (INSUFICIENTE, CON OPORTUNIDADES DE MEJORA, SATISFACTORIO, EXCEPCIONAL).
4. Asigna el puntaje numérico a cada competencia (Insuficiente: 25, Con Oportunidades: 50, Satisfactorio: 75, Excepcional: 100) y calcula el promedio ponderado en "interview_score" (0-100).
5. Completa la Guía de Observación y el Resumen Ejecutivo con recomendación final clara.
6. Construye en "pauta_text" el texto EXACTO y COMPLETO listo para copiar y pegar según la estructura indicada en las instrucciones del sistema, empezando con:
"Aquí tienes la pauta de [NOMBRE] lista para copiar y pegar - todo sacado de su audio:"

Responde ÚNICAMENTE en formato JSON con la siguiente estructura:
{
  "candidate_name": string,
  "evaluator_name": string,
  "evaluation_date": string,
  "transcription": string,
  "interview_score": number,
  "competencies": [
    {
      "numero": number,
      "nombre": string,
      "pregunta": string,
      "situacion_tarea": string,
      "accion": string,
      "resultado": string,
      "puntuacion": "INSUFICIENTE" | "CON OPORTUNIDADES DE MEJORA" | "SATISFACTORIO" | "EXCEPCIONAL",
      "justificacion": string,
      "score_num": number
    }
  ],
  "guia_observacion": {
    "comunicacion_impacto": string,
    "area_cognitiva": string,
    "area_emocional": string,
    "area_relacional": string
  },
  "resumen_ejecutivo": string,
  "recomendacion": string,
  "pauta_text": string
}
`;

  const useLargeFileApi = forceFileApi || shouldUseGoogleFileApi(audioBuffer.byteLength);
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);

  // If audio exceeds inline limit (>15-20MB) and GEMINI_API_KEY is available, prefer Google File API over base64 JSON
  if (isOpenRouterConfigured() && !(useLargeFileApi && hasGeminiKey)) {
    return withTimeout(
      (signal) =>
        analyzeAudioWithOpenRouter({
          audioBuffer,
          mimeType,
          filename,
          userPrompt,
          signal,
        }),
      timeoutMs,
      `análisis de audio "${filename}"`
    );
  }

  return withTimeout(
    (signal) =>
      analyzeAudioWithGemini({
        audioBuffer,
        mimeType,
        filename,
        userPrompt,
        useFileApi: useLargeFileApi,
        signal,
      }),
    timeoutMs,
    `análisis de audio "${filename}"`
  );
}

async function analyzeAudioWithOpenRouter(params: {
  audioBuffer: Buffer;
  mimeType: string;
  filename: string;
  userPrompt: string;
  signal?: AbortSignal;
}): Promise<AudioAnalysisResult> {
  const { audioBuffer, mimeType, filename, userPrompt, signal } = params;
  const audioFormat = detectAudioFormat(mimeType, filename);
  const base64Data = audioBuffer.toString('base64');
  const apiKey = process.env.OPENROUTER_API_KEY?.trim() || '';
  const modelName = resolveOpenRouterModel();

  return retryWithBackoff(async () => {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'http://localhost:3001',
        'X-Title': 'Analizador de CVs y Entrevistas',
      },
      body: JSON.stringify({
        model: modelName,
        messages: [
          { role: 'system', content: PAUTA_PROFESIONALES_SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              { type: 'text', text: userPrompt },
              {
                type: 'input_audio',
                input_audio: {
                  data: base64Data,
                  format: audioFormat,
                },
              },
            ],
          },
        ],
        temperature: 0.1,
        max_tokens: 32000,
        response_format: { type: 'json_object' },
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      throw new Error(`[OpenRouter Audio Error ${res.status}]: ${err}`);
    }

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content || '';
    if (!content) throw new Error('Respuesta vacía de OpenRouter para el análisis de audio.');

    return parseAudioAnalysisJson(content);
  });
}

async function analyzeAudioWithGemini(params: {
  audioBuffer: Buffer;
  mimeType: string;
  filename: string;
  userPrompt: string;
  useFileApi?: boolean;
  signal?: AbortSignal;
}): Promise<AudioAnalysisResult> {
  const { audioBuffer, mimeType, filename, userPrompt, useFileApi = false, signal } = params;
  const apiKey = process.env.GEMINI_API_KEY || '';
  if (!apiKey) {
    throw new Error('Ni OPENROUTER_API_KEY ni GEMINI_API_KEY están configuradas.');
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  const modelName = resolveGeminiModel(undefined, process.env.GEMINI_ANALYSIS_MODEL);
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.1,
      maxOutputTokens: 32000,
    },
    systemInstruction: PAUTA_PROFESIONALES_SYSTEM_PROMPT,
  });

  const resolvedMime =
    mimeType && mimeType.startsWith('audio/')
      ? mimeType
      : `audio/${detectAudioFormat(mimeType, filename)}`;

  if (useFileApi || shouldUseGoogleFileApi(audioBuffer.byteLength)) {
    const sizeMb = (audioBuffer.byteLength / (1024 * 1024)).toFixed(1);
    console.log(`[AudioFileAPI] Subiendo audio grande (${sizeMb} MB) vía Google File API: ${filename}`);
    const uploaded = await uploadAudioViaGoogleFileApi({
      audioBuffer,
      mimeType: resolvedMime,
      filename,
      apiKey,
    });

    try {
      return await retryWithBackoff(async () => {
        const parts = [
          {
            fileData: {
              mimeType: uploaded.mimeType,
              fileUri: uploaded.fileUri,
            },
          },
          { text: userPrompt },
        ];
        const result = await model.generateContent(parts, signal ? { signal } : undefined);
        const text = result.response.text();
        return parseAudioAnalysisJson(text);
      });
    } finally {
      await uploaded.cleanup();
    }
  }

  return retryWithBackoff(async () => {
    const parts = [
      {
        inlineData: {
          mimeType: resolvedMime,
          data: audioBuffer.toString('base64'),
        },
      },
      { text: userPrompt },
    ];

    const result = await model.generateContent(parts, signal ? { signal } : undefined);
    const text = result.response.text();
    return parseAudioAnalysisJson(text);
  });
}

function parseAudioAnalysisJson(rawJson: string): AudioAnalysisResult {
  const cleaned = cleanJsonString(rawJson);

  let parsed: any = null;
  try {
    parsed = parseJsonSafely(cleaned);
  } catch {
    parsed = null;
  }

  // Fallback to regex extraction ONLY if real structured fields exist in partial JSON output
  if (!parsed || typeof parsed !== 'object') {
    const candidateNameMatch = cleaned.match(/"candidate_name"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/);
    const evaluatorNameMatch = cleaned.match(/"evaluator_name"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/);
    const scoreMatch = cleaned.match(/"interview_score"\s*:\s*(\d+)/);
    const recomendacionMatch = cleaned.match(/"recomendacion"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/);
    const resumenMatch = cleaned.match(/"resumen_ejecutivo"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/);

    let pautaText = '';
    const pautaMatch = cleaned.match(/"pauta_text"\s*:\s*"([\s\S]*?)(?:",\s*"\w+"|"\}|$)/);
    if (pautaMatch) {
      pautaText = pautaMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
    } else if (cleaned.includes('Aquí tienes la pauta')) {
      const idx = cleaned.indexOf('Aquí tienes la pauta');
      pautaText = cleaned.substring(idx).replace(/\\n/g, '\n').replace(/\\"/g, '"');
    }

    const hasSubstantiveExtraction =
      pautaText.trim().length >= 40 && scoreMatch !== null;
    if (!hasSubstantiveExtraction) {
      throw new Error(
        `La IA retornó una respuesta de entrevista inválida o malformada (JSON inválido). Fragmento: ${cleaned.slice(0, 140)}`
      );
    }

    return {
      candidate_name: candidateNameMatch ? candidateNameMatch[1] : 'Candidato Entrevistado',
      evaluator_name: evaluatorNameMatch ? evaluatorNameMatch[1] : 'Evaluador',
      evaluation_date: new Date().toISOString().split('T')[0],
      transcription: 'Transcripción parcial recuperada.',
      pauta_text: pautaText,
      interview_score: Math.min(100, Math.max(0, parseInt(scoreMatch[1], 10))),
      competencies: [],
      guia_observacion: {
        comunicacion_impacto: '',
        area_cognitiva: '',
        area_emocional: '',
        area_relacional: '',
      },
      resumen_ejecutivo: resumenMatch ? resumenMatch[1] : '',
      recomendacion: recomendacionMatch ? recomendacionMatch[1] : 'REQUIERE REVISIÓN',
    };
  }

  const competencies = Array.isArray(parsed.competencies) ? parsed.competencies : [];
  const pautaText = typeof parsed.pauta_text === 'string' ? parsed.pauta_text : '';
  const resumenEjecutivo = typeof parsed.resumen_ejecutivo === 'string' ? parsed.resumen_ejecutivo : '';
  const hasMeaningfulContent =
    competencies.length > 0 ||
    pautaText.trim().length >= 20 ||
    resumenEjecutivo.trim().length >= 20 ||
    typeof parsed.interview_score === 'number';

  if (!hasMeaningfulContent) {
    throw new Error('La IA retornó un JSON sin competencias ni pauta de evaluación válida.');
  }

  // Validate and compute average score from competencies when present or missing
  let score = typeof parsed.interview_score === 'number' && Number.isFinite(parsed.interview_score)
    ? parsed.interview_score
    : 0;
  if ((!score || score <= 0) && competencies.length > 0) {
    const sum = competencies.reduce((acc: number, c: any) => acc + (Number(c.score_num) || 50), 0);
    score = Math.round(sum / competencies.length);
  }

  return {
    candidate_name: parsed.candidate_name || 'Candidato Entrevistado',
    evaluator_name: parsed.evaluator_name || 'Evaluador',
    evaluation_date: parsed.evaluation_date || new Date().toISOString().split('T')[0],
    transcription: parsed.transcription || 'No se pudo generar la transcripción.',
    pauta_text: pautaText,
    interview_score: Math.min(100, Math.max(0, score)),
    competencies,
    guia_observacion: parsed.guia_observacion || {
      comunicacion_impacto: '',
      area_cognitiva: '',
      area_emocional: '',
      area_relacional: '',
    },
    resumen_ejecutivo: resumenEjecutivo,
    recomendacion: parsed.recomendacion || '',
  };
}
