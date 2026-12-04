import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import {
  getJob,
  updateJob,
  deleteJob,
  listDocumentsByJob,
  listAudioInterviewsByJob,
  getLatestAnalysisRun,
  listAnalysesByJob,
  updateAnalysisRankings,
} from '@/lib/db';
import { computeCandidateScore } from '@/lib/analysis/scoring';
import { sortAndRankCandidates } from '@/lib/analysis/ranking';
import { deleteStoredFile } from '@/lib/storage/blob';
import { ScoringConfig } from '@/lib/db/types';

function validateScoringConfig(config: unknown): string | null {
  if (!config || typeof config !== 'object') {
    return 'Configuración de scoring inválida.';
  }
  const c = config as Partial<ScoringConfig>;
  if (!c.weights || typeof c.weights !== 'object') {
    return 'La configuración debe incluir pesos (weights).';
  }
  const weightValues = [
    c.weights.mustHaveCoverage,
    c.weights.relevantExperience,
    c.weights.careerStability ?? 0,
    c.weights.niceToHaveSkills,
    c.weights.relevantResponsibilities,
    c.weights.educationCertifications,
    c.weights.relevantProjects ?? 0,
  ];
  if (weightValues.some((v) => typeof v !== 'number' || !Number.isFinite(v) || v < 0)) {
    return 'Todos los pesos deben ser números finitos mayores o iguales a 0.';
  }
  const sum = weightValues.reduce((acc, v) => acc + v, 0);
  if (Math.abs(sum - 100) > 0.01) {
    return `La suma de ponderaciones debe ser exactamente 100% (recibido: ${sum}%).`;
  }
  if (
    c.topCandidatesCount !== undefined &&
    (typeof c.topCandidatesCount !== 'number' ||
      !Number.isInteger(c.topCandidatesCount) ||
      c.topCandidatesCount < 1 ||
      c.topCandidatesCount > 200)
  ) {
    return 'topCandidatesCount debe ser un entero entre 1 y 200.';
  }
  return null;
}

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

  const docs = await listDocumentsByJob(jobId);
  const run = await getLatestAnalysisRun(jobId);

  return NextResponse.json({
    job,
    totalDocuments: docs.length,
    completedDocuments: docs.filter((d) => d.status === 'completed' || d.status === 'needs_review').length,
    failedDocuments: docs.filter((d) => d.status === 'failed').length,
    runStatus: run?.status || 'draft',
  });
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId } = await context.params;
  try {
    const body = await req.json();
    if (body.scoring_config !== undefined) {
      const validationErr = validateScoringConfig(body.scoring_config);
      if (validationErr) {
        return NextResponse.json({ error: validationErr }, { status: 400 });
      }
    }

    const updated = await updateJob(jobId, body);
    if (!updated) {
      return NextResponse.json({ error: 'Proceso no encontrado' }, { status: 404 });
    }

    // If scoring_config changed and job has structured profile, dynamically re-calculate and re-rank
    if (body.scoring_config && updated.structured_profile) {
      const analyses = await listAnalysesByJob(jobId);
      if (analyses.length > 0) {
        const topLimit = updated.scoring_config.topCandidatesCount || 10;
        const recomputed = analyses.map((analysis) => {
          const comp = computeCandidateScore({
            candidateProfile: analysis.candidate_profile,
            evaluation: analysis.criterion_evaluation,
            jobProfile: updated.structured_profile!,
            scoringConfig: updated.scoring_config,
          });
          return {
            ...analysis,
            score: comp.score,
            must_have_coverage: comp.mustHaveCoverage,
            relevant_experience: comp.relevantExperienceYears,
            stability_score: comp.stabilityScore,
            stability_level: comp.stabilityLevel,
            stability_analysis: comp.stabilityAnalysis,
          };
        });

        const rankedList = sortAndRankCandidates(
          recomputed,
          updated.structured_profile!,
          topLimit,
          updated.scoring_config
        );
        await updateAnalysisRankings(
          rankedList.map((item) => ({
            id: item.candidate.id,
            rank: item.rank,
            reason_for_rank: item.reasonForRank,
            score: item.candidate.score,
            must_have_coverage: item.candidate.must_have_coverage,
            relevant_experience: item.candidate.relevant_experience,
            stability_score: item.candidate.stability_score,
            stability_level: item.candidate.stability_level,
            stability_analysis: item.candidate.stability_analysis,
          }))
        );
      }
    }

    return NextResponse.json({ job: updated });
  } catch (err: unknown) {
    console.error('Error updating job:', err);
    return NextResponse.json({ error: 'Error al actualizar proceso' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, context: RouteContext) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId } = await context.params;
  const [docs, interviews] = await Promise.all([
    listDocumentsByJob(jobId),
    listAudioInterviewsByJob(jobId),
  ]);

  const deleted = await deleteJob(jobId);
  if (!deleted) {
    return NextResponse.json({ error: 'Proceso no encontrado' }, { status: 404 });
  }

  // Best-effort cleanup of stored CV and audio files to prevent orphaned storage objects
  const pathsToDelete = [
    ...docs.map((d) => d.blob_path),
    ...interviews.map((i) => i.blob_path),
  ].filter(Boolean);
  await Promise.allSettled(pathsToDelete.map((p) => deleteStoredFile(p)));

  return NextResponse.json({ success: true });
}
