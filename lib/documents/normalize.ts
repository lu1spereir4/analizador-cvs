import { extractTextFromDocx } from './docx';

export interface PreparedDocument {
  mimeType: string;
  type: 'inline_multimodal' | 'text';
  text?: string;
  inlineData?: {
    data: string; // base64
    mimeType: string;
  };
  needsReview: boolean;
  notes?: string;
}

/**
 * Prepares a document buffer for Gemini analysis based on MIME type and file format
 */
export async function prepareDocumentForGemini(
  buffer: Buffer,
  mimeType: string,
  filename: string
): Promise<PreparedDocument> {
  const lowerFilename = filename.toLowerCase();

  // 1. PDF Documents -> Multimodal Gemini (preserves complex layout, Canva, multi-column, tables, scans)
  if (mimeType === 'application/pdf' || lowerFilename.endsWith('.pdf')) {
    return {
      type: 'inline_multimodal',
      mimeType: 'application/pdf',
      inlineData: {
        data: buffer.toString('base64'),
        mimeType: 'application/pdf',
      },
      needsReview: buffer.length === 0,
      notes: buffer.length === 0 ? 'Archivo PDF vacío' : undefined,
    };
  }

  // 2. Images -> Multimodal Gemini
  if (
    mimeType.startsWith('image/') ||
    lowerFilename.endsWith('.jpg') ||
    lowerFilename.endsWith('.jpeg') ||
    lowerFilename.endsWith('.png') ||
    lowerFilename.endsWith('.webp')
  ) {
    let resolvedMime = mimeType;
    if (!resolvedMime || resolvedMime === 'application/octet-stream') {
      if (lowerFilename.endsWith('.png')) resolvedMime = 'image/png';
      else if (lowerFilename.endsWith('.webp')) resolvedMime = 'image/webp';
      else resolvedMime = 'image/jpeg';
    }
    return {
      type: 'inline_multimodal',
      mimeType: resolvedMime,
      inlineData: {
        data: buffer.toString('base64'),
        mimeType: resolvedMime,
      },
      needsReview: buffer.length === 0,
      notes: buffer.length === 0 ? 'Imagen vacía' : undefined,
    };
  }

  // 3. Word DOCX -> Structured text extraction
  if (
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lowerFilename.endsWith('.docx')
  ) {
    const docxResult = await extractTextFromDocx(buffer);
    return {
      type: 'text',
      mimeType: 'text/plain',
      text: docxResult.text,
      needsReview: docxResult.needsReview,
      notes: docxResult.notes,
    };
  }

  // 4. Plain text or RTF
  if (
    mimeType === 'text/plain' ||
    mimeType === 'text/rtf' ||
    mimeType === 'application/rtf' ||
    lowerFilename.endsWith('.txt') ||
    lowerFilename.endsWith('.rtf')
  ) {
    const rawText = buffer.toString('utf-8');
    // Basic RTF tag stripping if RTF
    const cleanedText = lowerFilename.endsWith('.rtf')
      ? rawText.replace(/\\[a-z0-9]+(-?[0-9]+)? ?|[{}\\]/gi, ' ').replace(/\s+/g, ' ').trim()
      : rawText.trim();

    return {
      type: 'text',
      mimeType: 'text/plain',
      text: cleanedText,
      needsReview: cleanedText.length < 30,
      notes: cleanedText.length < 30 ? 'Archivo de texto con contenido muy escaso' : undefined,
    };
  }

  // 5. Fallback for legacy DOC or other binary formats
  if (lowerFilename.endsWith('.doc')) {
    // Attempt best-effort plain text extraction or flag
    const rawText = buffer.toString('latin1').replace(/[^\x20-\x7E\t\n\r]/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      type: 'text',
      mimeType: 'text/plain',
      text: rawText,
      needsReview: true,
      notes: 'Formato .DOC legado procesado en modo best-effort. Se recomienda verificar.',
    };
  }

  // Unknown format
  return {
    type: 'text',
    mimeType: 'text/plain',
    text: buffer.toString('utf-8'),
    needsReview: true,
    notes: `Formato no reconocido (${mimeType}). Se extrajo texto en crudo.`,
  };
}
