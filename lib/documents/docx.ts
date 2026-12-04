import mammoth from 'mammoth';

export interface DocxExtractionResult {
  text: string;
  wordCount: number;
  needsReview: boolean;
  notes?: string;
}

/**
 * Extracts plain text from a Word DOCX file buffer using mammoth
 */
export async function extractTextFromDocx(buffer: Buffer): Promise<DocxExtractionResult> {
  try {
    const result = await mammoth.extractRawText({ buffer });
    const text = result.value ? result.value.trim() : '';
    const wordCount = text.split(/\s+/).filter(Boolean).length;

    // If word count is suspiciously low (< 20 words), mark for review
    const needsReview = wordCount < 20;

    return {
      text,
      wordCount,
      needsReview,
      notes: needsReview
        ? 'Contenido extraído del DOCX es muy breve o está vacío. Requiere revisión manual.'
        : undefined,
    };
  } catch (err: unknown) {
    console.error('Error extracting text from DOCX:', err);
    return {
      text: '',
      wordCount: 0,
      needsReview: true,
      notes: `Error al procesar archivo DOCX: ${(err as Error).message}`,
    };
  }
}
