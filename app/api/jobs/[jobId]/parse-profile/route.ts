import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import { getJob, updateJob } from '@/lib/db';
import { parseJobDescription } from '@/lib/ai/gemini';

interface RouteContext {
  params: Promise<{ jobId: string }>;
}

export async function POST(req: NextRequest, context: RouteContext) {
  const authed = await checkRequestAuth(req);
  if (!authed) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const { jobId } = await context.params;
  const job = await getJob(jobId);
  if (!job) {
    return NextResponse.json({ error: 'Proceso no encontrado' }, { status: 404 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const rawText = body.raw_description || job.raw_description;

    if (!rawText || rawText.trim().length < 10) {
      return NextResponse.json(
        { error: 'La descripción de la vacante es demasiado breve para estructurar requisitos.' },
        { status: 400 }
      );
    }

    const structuredProfile = await parseJobDescription(rawText);

    // Save to job
    const updatedJob = await updateJob(jobId, {
      structured_profile: structuredProfile,
      raw_description: rawText,
    });

    return NextResponse.json({
      profile: structuredProfile,
      job: updatedJob,
    });
  } catch (err: unknown) {
    console.error('Error structuring job profile with Gemini:', err);
    return NextResponse.json(
      {
        error: `Error al estructurar perfil con IA: ${(err as Error).message || 'Compruebe GEMINI_API_KEY'}`,
      },
      { status: 500 }
    );
  }
}
