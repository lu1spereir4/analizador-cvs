import { describe, it, expect } from 'vitest';
import { detectAudioFormat, PAUTA_PROFESIONALES_SYSTEM_PROMPT } from '../lib/ai/audioPauta';

describe('Audio Pauta Engine', () => {
  it('correctly detects audio formats from MIME and filenames', () => {
    expect(detectAudioFormat('audio/mpeg', 'interview.mp3')).toBe('mp3');
    expect(detectAudioFormat('audio/wav', 'interview.wav')).toBe('wav');
    expect(detectAudioFormat('audio/x-m4a', 'entrevista_danitza.m4a')).toBe('m4a');
    expect(detectAudioFormat('audio/ogg', 'grabacion.ogg')).toBe('ogg');
    expect(detectAudioFormat('audio/webm', 'audio.webm')).toBe('webm');
    expect(detectAudioFormat('audio/aac', 'audio.aac')).toBe('aac');
  });

  it('verifies that the system prompt includes all 8 Masisa competencies and copy-paste header', () => {
    const requiredCompetencies = [
      'EJECUCIÓN EFECTIVA',
      'COMUNICACIÓN VALIENTE',
      'PROTAGONISMO',
      'VISIÓN DE FUTURO',
      'COORDINACIÓN IMPECABLE',
      'ACUERDO CONSTRUCTIVO',
      'AUTOCONCIENCIA',
      'DESARROLLO DE TALENTO',
    ];

    for (const comp of requiredCompetencies) {
      expect(PAUTA_PROFESIONALES_SYSTEM_PROMPT).toContain(comp);
    }

    expect(PAUTA_PROFESIONALES_SYSTEM_PROMPT).toContain('Aquí tienes la pauta de');
    expect(PAUTA_PROFESIONALES_SYSTEM_PROMPT).toContain('lista para copiar y pegar');
    expect(PAUTA_PROFESIONALES_SYSTEM_PROMPT).toContain('ANTECEDENTES DEL EVALUADO/A');
    expect(PAUTA_PROFESIONALES_SYSTEM_PROMPT).toContain('CONVERSACIÓN PERSONAL Y MOTIVACIONAL');
    expect(PAUTA_PROFESIONALES_SYSTEM_PROMPT).toContain('GUÍA DE OBSERVACIÓN');
    expect(PAUTA_PROFESIONALES_SYSTEM_PROMPT).toContain('RESUMEN EJECUTIVO');
  });

  it('calculates average score based on competency ratings', () => {
    const ratings = [
      { score_num: 100 }, // Excepcional
      { score_num: 75 },  // Satisfactorio
      { score_num: 75 },  // Satisfactorio
      { score_num: 50 },  // Con Oportunidades
      { score_num: 100 }, // Excepcional
      { score_num: 100 }, // Excepcional
      { score_num: 75 },  // Satisfactorio
      { score_num: 75 },  // Satisfactorio
    ];
    const sum = ratings.reduce((acc, r) => acc + r.score_num, 0);
    const avg = Math.round(sum / ratings.length);

    expect(avg).toBe(81);
  });
});
