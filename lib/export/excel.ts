import ExcelJS from 'exceljs';
import { CandidateAnalysisRecord, DocumentRecord, JobRecord } from '../db/types';
import { classifyOrientation, compareSalary, effectiveApplicantSalary } from '../preselection/evaluation';
import { normalizeLinkedInProfileUrl } from '../preselection/import';
import { ORIENTATION_LABELS, SALARY_COMPATIBILITY_LABELS, type Applicant, type SalaryBand } from '../preselection/types';

interface CandidateExportItem {
  analysis: CandidateAnalysisRecord;
  document?: DocumentRecord;
  applicant?: Applicant;
}

interface GenerateExcelParams {
  job: JobRecord;
  candidates: CandidateExportItem[];
  topCount?: number;
  budget?: SalaryBand | null;
}

/**
 * Helper to split full name into first and last names if not already separated
 */
function resolveNames(fullName: string, firstName?: string, lastName?: string): { first: string; last: string } {
  if (firstName && lastName) {
    return { first: firstName.trim(), last: lastName.trim() };
  }
  const clean = (fullName || '').trim();
  if (!clean) return { first: 'Candidato', last: 'S/A' };
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return { first: parts[0], last: '' };
  if (parts.length === 2) return { first: parts[0], last: parts[1] };
  if (parts.length === 3) return { first: parts[0], last: `${parts[1]} ${parts[2]}` };
  return { first: `${parts[0]} ${parts[1]}`, last: parts.slice(2).join(' ') };
}

/**
 * Categorizes experience type strictly from documented roles in the CV
 */
function determineExperienceType(analysis: CandidateAnalysisRecord): string {
  const profile = analysis.candidate_profile;
  const roles = (profile.experience || []).map((e) => e.role || '').filter(Boolean);
  const tech = (profile.experience || []).flatMap((e) => e.technologies || []).filter(Boolean);
  const allText = `${roles.join(' ')} ${profile.currentRole || ''} ${tech.join(' ')}`.toLowerCase();

  const isCommercial =
    allText.includes('vent') ||
    allText.includes('comercial') ||
    allText.includes('consultiv') ||
    allText.includes('kam') ||
    allText.includes('account') ||
    allText.includes('negocio') ||
    allText.includes('cliente');

  const isOperative =
    allText.includes('operac') ||
    allText.includes('planta') ||
    allText.includes('mantenim') ||
    allText.includes('producc') ||
    allText.includes('faena') ||
    allText.includes('industrial') ||
    allText.includes('proces');

  const roleSummary = roles.length > 0 ? roles.slice(0, 2).join(' / ') : profile.currentRole || 'Especialidad';

  if (isCommercial && isOperative) {
    return `Mixta (Comercial + Operativa): trayectoria combinada en roles técnicos y gestión comercial (${roleSummary}).`;
  }
  if (isCommercial) {
    return `Comercial / Venta Consultiva: experiencia centrada en desarrollo de negocios y venta especializada (${roleSummary}).`;
  }
  if (isOperative) {
    return `Técnica / Operativa: experiencia directa en operaciones, líneas productivas e ingeniería (${roleSummary}).`;
  }
  return `Especialidad Técnica Profesional: desempeño enfocado en ${roleSummary}.`;
}

/**
 * Analyzes career stability from documented job tenures
 */
function determineStability(analysis: CandidateAnalysisRecord): string {
  if (analysis.stability_analysis) {
    const s = analysis.stability_analysis;
    const jumpsNote = s.shortTenureCount > 0 ? ` (${s.shortTenureCount} cambio(s) menor(es) a 1 año)` : '';
    return `${s.level} (${s.score}/100): ${s.summary}${jumpsNote}`;
  }

  if (analysis.stability_level) {
    return `${analysis.stability_level} (${analysis.stability_score ?? 0}/100): Permanencia laboral evaluada.`;
  }

  const experiences = analysis.candidate_profile.experience || [];
  if (experiences.length === 0) {
    return 'Información insuficiente para evaluar permanencia laboral.';
  }

  // Count documented roles
  const count = experiences.length;
  const totalYears = analysis.candidate_profile.totalExperienceYears || analysis.relevant_experience || 0;

  if (totalYears > 0 && count > 0) {
    const avgYearsPerRole = totalYears / count;
    if (avgYearsPerRole >= 3.5) {
      return `Estable: trayectoria consolidada de larga data con alta permanencia promedio (~${avgYearsPerRole.toFixed(1)} años por puesto).`;
    }
    if (avgYearsPerRole >= 1.8) {
      return `Estable / Progresiva: transiciones laborales continuas y planificadas dentro de su sector (~${avgYearsPerRole.toFixed(1)} años por puesto).`;
    }
    return `Dinámica / Saltos: evolución profesional con rotaciones periódicas (~${avgYearsPerRole.toFixed(1)} años por puesto).`;
  }

  return 'Información insuficiente para evaluar permanencia laboral.';
}

/**
 * Evaluates salary expectation without hallucination
 */
function exportedSalary(applicant?: Applicant, budget?: SalaryBand | null): { amount: number | string; assessment: string } {
  if (!applicant) return { amount: 'No informada', assessment: 'Renta pendiente de confirmar con el postulante.' };
  const salary = effectiveApplicantSalary(applicant);
  const context = [salary.currency, salary.basis === 'net' ? 'líquida' : salary.basis === 'gross' ? 'bruta' : null,
    salary.period === 'monthly' ? 'mensual' : salary.period === 'annual' ? 'anual' : null].filter(Boolean).join(' ');
  const source = applicant.salaryOverride ? 'Confirmada en la preselección' : 'Informada en LinkedIn Recruiter';
  const amount = salary.minimum === null || salary.maximum === null
    ? salary.raw || 'No informada'
    : salary.minimum === salary.maximum ? salary.maximum
    : `${salary.minimum.toLocaleString('es-CL')} - ${salary.maximum.toLocaleString('es-CL')}`;
  return { amount, assessment: `${source}. ${context}. ${SALARY_COMPATIBILITY_LABELS[compareSalary(salary, budget ?? null)]}.` };
}

/**
 * Builds factual "Por qué fue Aceptado" grounded only in CV evidence
 */
function determineWhyAccepted(analysis: CandidateAnalysisRecord): string {
  const evalResult = analysis.criterion_evaluation;
  const isDiscarded =
    analysis.score === 0 &&
    (evalResult?.gaps || []).some(
      (g) => g.toLowerCase().includes('jefatura') || g.toLowerCase().includes('gerencia')
    );

  if (isDiscarded) {
    return 'No aceptado: Perfil con rol de jefatura/gerencia/supervisión directiva, incompatible con las funciones operativas de un rol analítico ejecutor.';
  }

  const baseReason = analysis.reason_for_rank || 'Revisión pendiente de las evidencias y requisitos del cargo.';

  const verifiedMustHaves = (evalResult?.criteria || [])
    .filter((c) => c.status === 'VERIFIED_MATCH' && c.evidence && c.evidence.length > 0)
    .map((c) => `• ${c.evidence[0]}`)
    .slice(0, 3);

  if (verifiedMustHaves.length > 0) {
    return `${baseReason}\n\nEvidencias extraídas directamente del CV:\n${verifiedMustHaves.join('\n')}`;
  }

  return baseReason;
}

/**
 * Builds the executive comments field
 */
function determineComments(analysis: CandidateAnalysisRecord, isTop: boolean): string {
  const profile = analysis.candidate_profile;
  const evalResult = analysis.criterion_evaluation;

  const isDiscarded =
    analysis.score === 0 &&
    (evalResult?.gaps || []).some(
      (g) => g.toLowerCase().includes('jefatura') || g.toLowerCase().includes('gerencia')
    );

  if (isDiscarded) {
    return `Descartado. ${profile.currentRole || 'Postulante'} con trayectoria de jefatura/gestión directiva no aplicable a rol analítico ejecutor.`;
  }

  const statusPrefix = isTop ? 'En el Top del ranking.' : 'Evaluado.';
  const strengths = (evalResult?.strengths || []).slice(0, 3).join(', ');
  const expYears = Math.round(analysis.relevant_experience);

  return `${statusPrefix} ${profile.currentRole || 'Profesional'} con ${expYears} años de experiencia relevante y cobertura de requisitos obligatorios del ${analysis.must_have_coverage}%. Fortalezas verificadas: ${strengths || 'Sin fortalezas registradas'}.`;
}

/**
 * Generates an Excel (.xlsx) file matching the exact 22-column structure of
 * Vendedor_Madera_5_Candidatos_Aceptados_Analisis.xlsx
 */
export async function generateCandidatesExcel(params: GenerateExcelParams): Promise<Buffer> {
  const { candidates, topCount = 10, budget } = params;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Analizador de CVs & Ranking IA';
  workbook.created = new Date();

  const worksheet = workbook.addWorksheet('Hoja 1', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  // Exact 22 Column definitions matching Vendedor_Madera_5_Candidatos_Aceptados_Analisis.xlsx
  worksheet.columns = [
    { header: 'Ranking Cony', key: 'rankingCony', width: 14 },
    { header: 'Ranking RRHH', key: 'rankingRrhh', width: 14 },
    { header: 'Nombre', key: 'nombre', width: 18 },
    { header: 'Apellidos', key: 'apellidos', width: 22 },
    { header: 'Dirección de email', key: 'email', width: 30 },
    { header: 'Teléfono', key: 'telefono', width: 18 },
    { header: 'Ubicación general', key: 'ubicacion', width: 24 },
    { header: 'Titular', key: 'titular', width: 45 },
    { header: 'Cargo actual', key: 'cargoActual', width: 30 },
    { header: 'Empresa actual', key: 'empresaActual', width: 26 },
    { header: 'Fecha de inicio en el puesto actual', key: 'fechaInicio', width: 24 },
    { header: 'Titulación', key: 'titulacion', width: 26 },
    { header: 'Institución educativa', key: 'institucion', width: 30 },
    { header: 'URL del perfil', key: 'urlPerfil', width: 36 },
    { header: 'Fecha de la solicitud', key: 'fechaSolicitud', width: 20 },
    { header: 'Comentarios', key: 'comentarios', width: 50 },
    { header: 'Renta', key: 'renta', width: 16 },
    { header: 'Años Experiencia', key: 'aniosExperiencia', width: 18 },
    { header: 'Tipo de Experiencia (Comercial / Operativa)', key: 'tipoExperiencia', width: 44 },
    { header: 'Evaluación de Renta / Sueldo', key: 'evaluacionRenta', width: 40 },
    { header: 'Estabilidad Laboral / Saltos', key: 'estabilidad', width: 38 },
    { header: 'Por qué fue Aceptado (Análisis Detallado)', key: 'porQueAceptado', width: 60 },
  ];

  // Header Row Styling (Row 1)
  const headerRow = worksheet.getRow(1);
  headerRow.height = 28;
  headerRow.eachCell((cell) => {
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF1E293B' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFF1F5F9' },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF94A3B8' } },
      left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    };
  });

  // Populate Data Rows
  candidates.forEach((item) => {
    const analysis = item.analysis;
    const applicant = item.applicant;
    const profile = analysis.candidate_profile as any;
    const { first, last } = resolveNames(profile.fullName, profile.firstName, profile.lastName);

    const isTop = analysis.rank !== null && analysis.rank <= topCount;

    // Current job details
    const currentExp = profile.experience && profile.experience.length > 0 ? profile.experience[0] : null;
    const cargoActual = profile.currentRole || currentExp?.role || 'N/A';
    const empresaActual = currentExp?.company || 'N/A';
    const fechaInicio = currentExp?.startDate || 'N/A';

    // Education details
    const primaryEdu = profile.education && profile.education.length > 0 ? profile.education[0] : null;
    const titulacion = primaryEdu?.degree ? `${primaryEdu.degree}${primaryEdu.field ? ' en ' + primaryEdu.field : ''}` : 'N/A';
    const institucion = primaryEdu?.institution || 'N/A';

    // Profile URL
    const urlPerfil = normalizeLinkedInProfileUrl(applicant?.linkedinUrl ||
      (typeof profile.linkedinUrl === 'string' ? profile.linkedinUrl : null));
    const salary = exportedSalary(applicant, budget);

    // Date
    const fechaSolicitud = applicant?.appliedAt || 'No informada';

    // Headline / Titular
    const titular = profile.headline || profile.currentRole || cargoActual || `${profile.fullName} - Profesional`;

    // Experience years
    const aniosExp = Math.round(analysis.relevant_experience || profile.totalExperienceYears || 0);

    const row = worksheet.addRow({
      rankingCony: '',
      rankingRrhh: analysis.rank ?? '',
      nombre: first,
      apellidos: last,
      email: profile.email || 'N/A',
      telefono: profile.phone || 'N/A',
      ubicacion: profile.location || 'No informada',
      titular: titular,
      cargoActual: cargoActual,
      empresaActual: empresaActual,
      fechaInicio: fechaInicio,
      titulacion: titulacion,
      institucion: institucion,
      urlPerfil: urlPerfil ? { text: 'Abrir LinkedIn', hyperlink: urlPerfil } : 'No informado',
      fechaSolicitud: fechaSolicitud,
      comentarios: determineComments(analysis, isTop),
      renta: salary.amount,
      aniosExperiencia: aniosExp,
      tipoExperiencia: applicant ? ORIENTATION_LABELS[classifyOrientation(applicant).orientation] : determineExperienceType(analysis),
      evaluacionRenta: salary.assessment,
      estabilidad: determineStability(analysis),
      porQueAceptado: determineWhyAccepted(analysis),
    });

    row.height = 42;
    row.eachCell((cell, colNumber) => {
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF334155' } };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFF1F5F9' } },
        right: { style: 'thin', color: { argb: 'FFF1F5F9' } },
      };

      // Alignment rules per column
      if (colNumber === 2 || colNumber === 11 || colNumber === 15 || colNumber === 18) {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      } else if (colNumber === 16 || colNumber === 19 || colNumber === 20 || colNumber === 21 || colNumber === 22) {
        cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
      } else {
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      }

      // Highlight Top Rank cell
      if (colNumber === 2 && isTop) {
        cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF1E1B4B' } };
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFE0E7FF' }, // Indigo-100
        };
      }
    });
  });

  // Enable Excel Auto-Filter on Row 1
  worksheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: 22 },
  };

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
