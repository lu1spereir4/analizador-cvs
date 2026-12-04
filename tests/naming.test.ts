import { describe, it, expect } from 'vitest';
import { normalizeCandidateFilename, removeDiacritics } from '../lib/export/filename';

describe('Candidate Filename Normalization', () => {
  it('removes accents and diacritics', () => {
    expect(removeDiacritics('María González')).toBe('MariaGonzalez');
    expect(removeDiacritics('Álvaro Ñuño')).toBe('AlvaroNuno');
    expect(removeDiacritics('José-Luis Pizarro!')).toBe('JoseLuisPizarro');
  });

  it('formats candidate into PrimerNombrePrimerApellidoCV.ext', () => {
    const existingNames = new Set<string>();
    const res = normalizeCandidateFilename('Camila Andrea Rojas Varas', 'cv_canva_v2.pdf', 1, existingNames);
    expect(res.filename).toBe('CamilaRojasCV.pdf');
    expect(res.needsNameReview).toBe(false);
  });

  it('handles name collisions appending _2, _3', () => {
    const existingNames = new Set<string>();
    const res1 = normalizeCandidateFilename('Luis Pereira', 'cv1.pdf', 1, existingNames);
    const res2 = normalizeCandidateFilename('Luis Pereira', 'cv2.pdf', 2, existingNames);
    const res3 = normalizeCandidateFilename('Luis Pereira', 'cv3.docx', 3, existingNames);

    expect(res1.filename).toBe('LuisPereiraCV.pdf');
    expect(res2.filename).toBe('LuisPereiraCV_2.pdf');
    expect(res3.filename).toBe('LuisPereiraCV_3.docx');
  });

  it('falls back to Candidato001CV.ext when name is empty or unknown', () => {
    const existingNames = new Set<string>();
    const resEmpty = normalizeCandidateFilename('', 'document.pdf', 1, existingNames);
    expect(resEmpty.filename).toBe('Candidato001CV.pdf');
    expect(resEmpty.needsNameReview).toBe(true);

    const resUnknown = normalizeCandidateFilename('Unknown', 'resume.pdf', 42, existingNames);
    expect(resUnknown.filename).toBe('Candidato042CV.pdf');
    expect(resUnknown.needsNameReview).toBe(true);
  });
});
