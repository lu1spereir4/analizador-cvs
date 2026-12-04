import path from 'path';

export interface NormalizedNameResult {
  filename: string;
  needsNameReview: boolean;
}

/**
 * Removes accents, diacritics, and special characters from a string
 */
export function removeDiacritics(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '');
}

const TITLE_PREFIX_REGEX = /^(lic|ing|dr|dra|sr|sra|prof|mr|ms|mrs)\.?$/i;
const SURNAME_PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'san', 'santa', 'van', 'von', 'da', 'do', 'dos']);

function capitalizeToken(raw: string): string {
  const clean = removeDiacritics(raw);
  if (!clean) return '';
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

function extractPrimaryFirstName(firstName: string): string {
  const words = firstName
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0 && !TITLE_PREFIX_REGEX.test(w));
  return words.length > 0 ? capitalizeToken(words[0]) : '';
}

function extractPrimarySurname(lastName: string): string {
  const words = lastName
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0 && !TITLE_PREFIX_REGEX.test(w));
  if (words.length === 0) return '';
  const firstNorm = removeDiacritics(words[0]).toLowerCase();
  if (SURNAME_PARTICLES.has(firstNorm) && words.length >= 2) {
    // Handle Spanish compound surnames like "San Martín", "De la Fuente"
    const secondNorm = removeDiacritics(words[1]).toLowerCase();
    if (SURNAME_PARTICLES.has(secondNorm) && words.length >= 3) {
      return `${capitalizeToken(words[0])}${capitalizeToken(words[1])}${capitalizeToken(words[2])}`;
    }
    return `${capitalizeToken(words[0])}${capitalizeToken(words[1])}`;
  }
  return capitalizeToken(words[0]);
}

/**
 * Normalizes candidate full name into PrimerNombrePrimerApellidoCV.ext
 * Handles collisions on base name (e.g. LuisPereiraCV, LuisPereiraCV_2) and fallback to Candidato001CV.ext
 */
export function normalizeCandidateFilename(
  fullName: string | null | undefined,
  originalFilename: string,
  candidateIndex: number,
  existingNamesSet: Set<string>,
  firstName?: string,
  lastName?: string
): NormalizedNameResult {
  const ext = path.extname(originalFilename).toLowerCase() || '.pdf';
  let baseName = '';
  let needsNameReview = false;

  const trimmed = fullName ? fullName.trim() : '';

  if (!trimmed || trimmed.toLowerCase() === 'desconocido' || trimmed.toLowerCase() === 'unknown' || trimmed.length < 3) {
    baseName = `Candidato${String(candidateIndex).padStart(3, '0')}CV`;
    needsNameReview = true;
  } else {
    // If firstName and lastName are explicitly provided, take primary first name + primary surname
    const capF = firstName ? extractPrimaryFirstName(firstName) : '';
    const capL = lastName ? extractPrimarySurname(lastName) : '';

    if (capF && capL) {
      baseName = `${capF}${capL}CV`;
    } else {
      // Split into words, filter common titles/fillers
      const words = trimmed
        .split(/\s+/)
        .map((w) => w.trim())
        .filter((w) => !TITLE_PREFIX_REGEX.test(w) && w.length > 0);

      if (words.length === 0) {
        baseName = `Candidato${String(candidateIndex).padStart(3, '0')}CV`;
        needsNameReview = true;
      } else if (words.length === 1) {
        const clean = capitalizeToken(words[0]);
        baseName = `${clean}CV`;
      } else if (words.length === 2 || words.length === 3) {
        // [FirstName, LastName] or [FirstName, FirstSurname, SecondSurname] -> e.g. Camila Rojas Varas
        baseName = `${capitalizeToken(words[0])}${capitalizeToken(words[1])}CV`;
      } else {
        // 4+ words: [FirstName, MiddleName(s), FirstSurname, SecondSurname] -> use penultimate word as FirstSurname
        baseName = `${capitalizeToken(words[0])}${capitalizeToken(words[words.length - 2])}CV`;
      }
    }
  }

  // Guard against names containing only punctuation/symbols where removeDiacritics leaves empty base
  if (!baseName || baseName === 'CV') {
    baseName = `Candidato${String(candidateIndex).padStart(3, '0')}CV`;
    needsNameReview = true;
  }

  // Collision handling on the base candidate name
  let candidateKey = baseName.toLowerCase();
  let finalBaseName = baseName;
  let collisionCounter = 2;

  while (existingNamesSet.has(candidateKey)) {
    finalBaseName = `${baseName}_${collisionCounter}`;
    candidateKey = finalBaseName.toLowerCase();
    collisionCounter++;
  }

  existingNamesSet.add(candidateKey);
  const finalFilename = `${finalBaseName}${ext}`;

  return {
    filename: finalFilename,
    needsNameReview,
  };
}
