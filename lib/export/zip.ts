import archiver from 'archiver';
import { PassThrough } from 'stream';
import { CandidateAnalysisRecord, DocumentRecord, JobRecord } from '../db/types';
import { getFileBuffer } from '../storage/blob';
import { generateRankingCsv } from './csv';
import { generateCandidatesExcel } from './excel';

export async function createTop12ZipArchive(params: {
  job: JobRecord;
  topCandidates: Array<{
    analysis: CandidateAnalysisRecord;
    document: DocumentRecord;
  }>;
  allRankedCandidates: Array<{
    analysis: CandidateAnalysisRecord;
    document?: DocumentRecord;
  }>;
}): Promise<Buffer> {
  const { job, topCandidates, allRankedCandidates } = params;

  return new Promise(async (resolve, reject) => {
    const archive = archiver('zip', { zlib: { level: 6 } });
    const passthrough = new PassThrough();
    const chunks: Buffer[] = [];

    passthrough.on('data', (chunk) => chunks.push(chunk));
    passthrough.on('end', () => resolve(Buffer.concat(chunks)));
    passthrough.on('error', (err) => reject(err));

    archive.on('error', (err) => reject(err));
    archive.pipe(passthrough);

    // 1. Add Top 12 renamed candidate CVs
    for (const item of topCandidates) {
      const rankNum = String(item.analysis.rank || 0).padStart(2, '0');
      const normalizedName = item.document.normalized_filename || item.document.original_filename;
      const zipFileName = `${rankNum}_${normalizedName}`;

      try {
        const fileBuffer = await getFileBuffer(item.document.blob_path);
        archive.append(fileBuffer, { name: zipFileName });
      } catch (err) {
        console.warn(`Failed to include file ${item.document.original_filename} in zip:`, err);
        // Include placeholder text if reading file buffer fails
        archive.append(
          `Archivo original ${item.document.original_filename} no pudo ser recuperado del almacenamiento.`,
          { name: `${zipFileName}.txt` }
        );
      }
    }

    // 2. Add Ranking.csv
    const csvContent = generateRankingCsv(allRankedCandidates);
    archive.append(csvContent, { name: 'Ranking.csv' });

    // 3. Add Ranking.json
    const mappedTop = topCandidates.map((c) => ({
      rank: c.analysis.rank,
      name: c.analysis.candidate_profile.fullName,
      score: c.analysis.score,
      mustHaveCoverage: c.analysis.must_have_coverage,
      relevantExperienceYears: c.analysis.relevant_experience,
      reasonForRank: c.analysis.reason_for_rank,
      strengths: c.analysis.criterion_evaluation.strengths,
      gaps: c.analysis.criterion_evaluation.gaps,
      originalFilename: c.document.original_filename,
      normalizedFilename: c.document.normalized_filename,
    }));

    const jsonSummary = {
      jobTitle: job.title,
      exportedAt: new Date().toISOString(),
      totalRanked: allRankedCandidates.length,
      topCount: topCandidates.length,
      topCandidates: mappedTop,
      top12: mappedTop, // backwards compatibility
    };
    archive.append(JSON.stringify(jsonSummary, null, 2), { name: 'Ranking.json' });

    // 4. Add Analisis_Candidatos.xlsx
    try {
      const excelBuffer = await generateCandidatesExcel({
        job,
        candidates: allRankedCandidates,
        topCount: topCandidates.length,
      });
      archive.append(excelBuffer, { name: 'Analisis_Candidatos.xlsx' });
    } catch (excelErr) {
      console.warn('Failed to append Excel to zip:', excelErr);
    }

    await archive.finalize();
  });
}
