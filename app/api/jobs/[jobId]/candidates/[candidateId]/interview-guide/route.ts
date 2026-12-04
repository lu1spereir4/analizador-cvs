import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import {
  getJob,
  getCandidateAnalysis,
  saveCandidateInterviewGuide,
} from '@/lib/db';
import {
  buildDeterministicInterviewGuide,
  generateCandidateInterviewGuide,
} from '@/lib/ai/interviewGuide';

interface RouteContext {
  params: Promise<{ jobId: string; candidateId: string }>;
}

export async function GET(req: NextRequest, context: RouteContext) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId, candidateId } = await context.params;
  const [job, candidate] = await Promise.all([
    getJob(jobId),
    getCandidateAnalysis(candidateId),
  ]);

  if (!job || !candidate || candidate.job_id !== jobId) {
    return NextResponse.json({ error: 'Candidato o proceso no encontrado' }, { status: 404 });
  }

  const existing = candidate.interview_guide || candidate.criterion_evaluation?.interviewGuide;
  if (existing && existing.questions?.length > 0) {
    return NextResponse.json({ guide: existing });
  }

  const deterministic = buildDeterministicInterviewGuide(
    candidate,
    job.structured_profile,
    job.title
  );
  return NextResponse.json({ guide: deterministic });
}

export async function POST(req: NextRequest, context: RouteContext) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId, candidateId } = await context.params;
  const [job, candidate] = await Promise.all([
    getJob(jobId),
    getCandidateAnalysis(candidateId),
  ]);

  if (!job || !candidate || candidate.job_id !== jobId) {
    return NextResponse.json({ error: 'Candidato o proceso no encontrado' }, { status: 404 });
  }

  let preferAI = true;
  try {
    const body = await req.json();
    if (body?.preferAI === false) preferAI = false;
  } catch {
    // Default preferAI = true
  }

  const guide = await generateCandidateInterviewGuide({
    candidate,
    jobProfile: job.structured_profile,
    jobTitle: job.title,
    preferAI,
  });

  await saveCandidateInterviewGuide(candidateId, guide);

  return NextResponse.json({ success: true, guide });
}
