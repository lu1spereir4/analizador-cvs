import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import { listJobs, createJob, listDocumentsByJob, getLatestAnalysisRun } from '@/lib/db';

export async function GET(req: NextRequest) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  try {
    const jobs = await listJobs();
    const enrichedJobs = await Promise.all(
      jobs.map(async (job) => {
        const docs = await listDocumentsByJob(job.id);
        const run = await getLatestAnalysisRun(job.id);
        return {
          ...job,
          totalDocuments: docs.length,
          completedDocuments: docs.filter((d) => d.status === 'completed' || d.status === 'needs_review').length,
          failedDocuments: docs.filter((d) => d.status === 'failed').length,
          runStatus: run?.status || 'draft',
        };
      })
    );

    return NextResponse.json({ jobs: enrichedJobs });
  } catch (err: unknown) {
    console.error('Error fetching jobs:', err);
    return NextResponse.json({ error: 'Error al listar procesos' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { title, raw_description } = body;

    if (!title || !raw_description) {
      return NextResponse.json(
        { error: 'Título y descripción del cargo son obligatorios' },
        { status: 400 }
      );
    }

    const job = await createJob({
      title,
      raw_description,
    });

    return NextResponse.json({ job }, { status: 201 });
  } catch (err: unknown) {
    console.error('Error creating job:', err);
    return NextResponse.json({ error: 'Error al crear proceso' }, { status: 500 });
  }
}
