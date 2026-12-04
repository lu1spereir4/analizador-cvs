import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { saveJobPreselection } from '@/lib/db';
import { MAX_RECRUITER_REPORT_BYTES, parseRecruiterApplications, RecruiterImportError } from '@/lib/preselection/import';
import {
  asPreselectionView, conflictMessage, json, loadAuthorizedJob, loadPreselection, problem,
  revisionSchema, settingsSchema, type JobContext,
} from '@/lib/preselection/server';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, context: JobContext) {
  const job = await loadAuthorizedJob(req, context);
  if (job instanceof NextResponse) return job;
  if (Number(req.headers.get('content-length')) > MAX_RECRUITER_REPORT_BYTES + 32_768) {
    return problem('El reporte supera los 4 MB.', 413);
  }
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File) || !/\.xlsx$/i.test(file.name) || file.size === 0) {
    return problem('Selecciona un reporte de LinkedIn Recruiter en formato .xlsx.', 400);
  }
  if (file.size > MAX_RECRUITER_REPORT_BYTES) return problem('El reporte supera los 4 MB.', 413);

  try {
    const { applicants, ...source } = await parseRecruiterApplications(Buffer.from(await file.arrayBuffer()));
    const current = await loadPreselection(job);
    const previousSource = current.data.source?.sourceJobId;
    if (source.sourceJobId && previousSource && source.sourceJobId !== previousSource) {
      return problem('El reporte corresponde a otro empleo de LinkedIn. Impórtalo en su propia vacante.', 409);
    }
    if (form?.get('preview') === 'true') {
      return json({ report: {
        ...source,
        applicantCount: applicants.length,
        salaryCount: applicants.filter(({ salary }) => salary.minimum !== null && salary.maximum !== null).length,
        profileCount: applicants.filter(({ linkedinUrl }) => Boolean(linkedinUrl)).length,
      } });
    }

    const versionField = form?.get('version');
    const version = revisionSchema.safeParse(typeof versionField === 'string' && /^\d+$/.test(versionField)
      ? Number(versionField) : null);
    if (!version.success) return problem('Falta la versión de la preselección.', 400);
    if (current.version !== version.data) return problem(conflictMessage, 409);

    let settings = current.data.settings;
    const settingsField = form?.get('settings');
    if (typeof settingsField === 'string') {
      const parsedSettings = settingsSchema.safeParse(JSON.parse(settingsField));
      if (!parsedSettings.success) return problem('Revisa los datos de renta de la importación.', 400);
      settings = parsedSettings.data;
    }
    if (current.data.selectedIds.length > settings.topCount) {
      return problem('Reduce la selección al tamaño del Top o aumenta su límite.', 400);
    }

    const merged = new Map(current.data.applicants.map((applicant) => [applicant.sourceKey, applicant]));
    for (const applicant of applicants) {
      const existing = merged.get(applicant.sourceKey);
      merged.set(applicant.sourceKey, {
        ...applicant,
        linkedinUrl: applicant.linkedinUrl ?? existing?.linkedinUrl ?? null,
        id: existing?.id ?? randomUUID(),
        documentId: existing?.documentId ?? null,
        salaryOverride: existing?.salaryOverride ?? null,
        evidence: existing?.evidence ?? [],
      });
    }

    const saved = await saveJobPreselection(job.id, version.data, {
      ...current.data,
      source: { ...source, sourceJobId: source.sourceJobId ?? previousSource ?? null, importedAt: new Date().toISOString() },
      settings,
      applicants: [...merged.values()],
    });
    return saved ? json(await asPreselectionView(job, saved)) : problem(conflictMessage, 409);
  } catch (error) {
    if (error instanceof RecruiterImportError) return problem(error.message, 400);
    if (error instanceof SyntaxError) return problem('Los datos de importación tienen un formato inválido.', 400);
    console.error('[Preselection] Import failed', error instanceof Error ? error.name : 'unknown');
    return problem('No se pudo importar el reporte.', 500);
  }
}
