import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import {
  getJob,
  listAnalysesByJob,
  listDocumentsByJob,
  listAudioInterviewsByJob,
  getJobPreselection,
} from '@/lib/db';
import { buildBidirectionalAudioLinks } from '@/lib/analysis/audioMatching';
import { classifyOrientation, resolveSalary } from '@/lib/preselection/evaluation';

interface RouteContext {
  params: Promise<{ jobId: string }>;
}

export async function GET(req: NextRequest, context: RouteContext) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId } = await context.params;
  const job = await getJob(jobId);
  if (!job) {
    return NextResponse.json({ error: 'Proceso no encontrado' }, { status: 404 });
  }

  const [analyses, documents, interviews, preselection] = await Promise.all([
    listAnalysesByJob(jobId),
    listDocumentsByJob(jobId),
    listAudioInterviewsByJob(jobId),
    getJobPreselection(jobId),
  ]);
  const docMap = new Map(documents.map((d) => [d.id, d]));
  const applicantsByDocument = new Map(preselection?.data.applicants.flatMap((applicant) =>
    applicant.documentId ? [[applicant.documentId, applicant] as const] : []) ?? []);

  const { candidateToAudioMap, audioToCandidateMap } = buildBidirectionalAudioLinks({
    analyses,
    interviews,
    docMap,
  });

  const url = new URL(req.url);
  const limitParam = url.searchParams.get('limit');
  const parsedLimit = limitParam ? parseInt(limitParam, 10) : NaN;
  const topCount =
    Number.isFinite(parsedLimit) && parsedLimit >= 1
      ? parsedLimit
      : job.scoring_config?.topCandidatesCount || 10;

  const enrichedCandidates = analyses.map((analysis) => {
    const doc = docMap.get(analysis.document_id);
    const isTop = analysis.rank !== null && analysis.rank <= topCount;
    const linkedAudioInterview = candidateToAudioMap.get(analysis.id) || null;
    const combinedScore = linkedAudioInterview?.combinedScore ?? null;
    const applicant = applicantsByDocument.get(analysis.document_id);

    return {
      ...analysis,
      isTop,
      isTop12: isTop, // backwards compatibility
      linkedAudioInterview,
      combinedScore,
      preselection: preselection && applicant ? {
        profileUrl: applicant.linkedinUrl,
        salary: resolveSalary({ ...applicant.salary, ...applicant.salaryOverride }, preselection.data.settings.salaryDefaults),
        orientation: classifyOrientation(applicant).orientation,
      } : null,
      document: doc
        ? {
            id: doc.id,
            original_filename: doc.original_filename,
            normalized_filename: doc.normalized_filename,
            blob_path: doc.blob_path,
            mime_type: doc.mime_type,
            file_size: doc.file_size,
            status: doc.status,
            error: doc.error,
          }
        : null,
    };
  });

  const topCandidates = enrichedCandidates.filter((c) => c.isTop);

  const availableAudioInterviews = interviews.map((i) => ({
    id: i.id,
    original_filename: i.original_filename,
    candidate_name: i.candidate_name || null,
    status: i.status,
    interview_score: i.interview_score ?? null,
    recomendacion: i.recomendacion || null,
    linkedCandidateId: audioToCandidateMap.get(i.id)?.id || null,
  }));

  return NextResponse.json({
    jobTitle: job.title,
    structuredProfile: job.structured_profile,
    scoringConfig: job.scoring_config,
    totalRanked: enrichedCandidates.length,
    topCount,
    candidates: enrichedCandidates,
    topCandidates,
    top12: topCandidates, // backwards compatibility
    availableAudioInterviews,
  });
}
