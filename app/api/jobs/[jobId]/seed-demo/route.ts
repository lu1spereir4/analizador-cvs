import { NextRequest, NextResponse } from 'next/server';
import { checkRequestAuth } from '@/lib/auth/session';
import {
  getJob,
  updateJob,
  createDocument,
  findDocumentBySha,
  listDocumentsByJob,
  upsertCandidateAnalysis,
  listAnalysesByJob,
  updateAnalysisRankings,
  createAnalysisRun,
  updateAnalysisRun,
} from '@/lib/db';
import { saveFileBuffer } from '@/lib/storage/blob';
import { normalizeCandidateFilename } from '@/lib/export/filename';
import { sortAndRankCandidates } from '@/lib/analysis/ranking';
import { analyzeCareerStability } from '@/lib/analysis/experience';
import { PROMPT_VERSION, SCORING_VERSION } from '@/lib/analysis/workflow';
import { StructuredJobProfile } from '@/lib/db/types';

interface RouteContext {
  params: Promise<{ jobId: string }>;
}

const DEMO_JOB_PROFILE: StructuredJobProfile = {
  jobTitle: 'Data Engineer Senior',
  mustHave: [
    { id: 'must_python', label: 'Python Avanzado', description: 'Mínimo 4 años desarrollando soluciones de datos con Python', category: 'must_have' },
    { id: 'must_sql', label: 'SQL y Modelado de Datos', description: 'Modelado relacional, optimización de queries complejas', category: 'must_have' },
    { id: 'must_etl', label: 'Desarrollo de Pipelines ETL/ELT', description: 'Diseño e implementación de pipelines batch y streaming', category: 'must_have' },
    { id: 'must_aws', label: 'Nube AWS', description: 'Experiencia con S3, Glue, Athena, Redshift o EMR', category: 'must_have' },
  ],
  niceToHave: [
    { id: 'nice_spark', label: 'Apache Spark / PySpark', description: 'Procesamiento distribuido masivo de datos', category: 'nice_to_have' },
    { id: 'nice_airflow', label: 'Apache Airflow', description: 'Orquestación de workflows y DAGs', category: 'nice_to_have' },
    { id: 'nice_databricks', label: 'Databricks / Delta Lake', description: 'Plataforma de Lakehouse unificada', category: 'nice_to_have' },
  ],
  experienceRequirements: {
    minYears: 4,
    description: 'Mínimo 4 años de experiencia demostrable en ingeniería de datos',
  },
  educationRequirements: ['Ingeniería Informática, Ciencias de la Computación o afín'],
  languageRequirements: [{ language: 'Inglés', minLevel: 'Intermedio B2' }],
  responsibilities: [
    'Construcción y optimización de pipelines de datos masivos',
    'Modelado y diseño del Data Warehouse y Data Lake',
    'Garantizar calidad, gobernanza y disponibilidad de datos',
  ],
  contextualRequirements: ['Experiencia trabajando en metodologías ágiles y entornos cloud'],
};

const DEMO_CANDIDATES = [
  {
    fullName: 'Camila Rojas Varas',
    rawName: 'CV_Camila_Rojas_SeniorDE_CanvaDesign.pdf',
    currentRole: 'Lead Data Engineer',
    expYears: 6.5,
    email: 'camila.rojas@example.com',
    skills: ['Python', 'SQL', 'AWS', 'PySpark', 'Airflow', 'Databricks', 'Docker'],
    score: 95.8,
    mustCoverage: 100,
    strengths: ['Python avanzado verificado (6+ años)', 'AWS comprobado con Glue y Redshift', 'Dominio de Spark y Airflow'],
    gaps: [],
    notEvidenced: ['Databricks'],
  },
  {
    fullName: 'Daniel Soto Morales',
    rawName: 'Daniel_Soto_CV_2025_ATS_Format.docx',
    currentRole: 'Senior Data Engineer',
    expYears: 5.2,
    email: 'daniel.soto@example.com',
    skills: ['Python', 'SQL', 'AWS', 'Airflow', 'PostgreSQL', 'Kafka'],
    score: 93.4,
    mustCoverage: 100,
    strengths: ['SQL experto y modelado de datos', 'ETL pipelines en producción', 'AWS arquitecturas robustas'],
    gaps: [],
    notEvidenced: ['Apache Spark no evidenciado en CV'],
  },
  {
    fullName: 'María González Silva',
    rawName: 'Curriculum_MariaGonzalez_Multicolumn.pdf',
    currentRole: 'Senior Data Platform Engineer',
    expYears: 7.0,
    email: 'maria.gonzalez@example.com',
    skills: ['Python', 'SQL', 'AWS', 'GCP', 'ETL', 'Snowflake', 'dbt'],
    score: 91.5,
    mustCoverage: 100,
    strengths: ['Amplia trayectoria en ingeniería de datos', 'AWS y pipelines batch/streaming', 'Python y SQL verificados'],
    gaps: [],
    notEvidenced: ['Airflow'],
  },
  {
    fullName: 'Andrés Valenzuela Castro',
    rawName: 'Andres_Valenzuela_DE_Resume.pdf',
    currentRole: 'Data Engineer II',
    expYears: 4.8,
    email: 'andres.v@example.com',
    skills: ['Python', 'SQL', 'AWS', 'Spark', 'Linux'],
    score: 88.2,
    mustCoverage: 100,
    strengths: ['Cumplimiento total de must-haves', 'Experiencia sólida en Python y SQL', '4.8 años relevantes'],
    gaps: ['Airflow no evidenciado'],
    notEvidenced: ['Databricks'],
  },
  {
    fullName: 'Valentina Muñoz Peñaloza',
    rawName: 'Valentina_Munoz_CV_Visual_Canva.pdf',
    currentRole: 'Data Engineer',
    expYears: 4.2,
    email: 'valentina.munoz@example.com',
    skills: ['Python', 'SQL', 'AWS', 'Airflow', 'Tableau'],
    score: 86.7,
    mustCoverage: 100,
    strengths: ['Must-haves verificados al 100%', 'Airflow comprobado', 'AWS S3 y Redshift'],
    gaps: [],
    notEvidenced: ['Spark no mencionado'],
  },
  {
    fullName: 'Felipe Araya Contreras',
    rawName: 'Felipe_Araya_CV_Final_v3.pdf',
    currentRole: 'Cloud Data Specialist',
    expYears: 4.5,
    email: 'felipe.araya@example.com',
    skills: ['Python', 'SQL', 'AWS', 'Docker', 'Kubernetes'],
    score: 85.0,
    mustCoverage: 100,
    strengths: ['AWS verificado con certificación Solutions Architect', 'Python y SQL sólidos'],
    gaps: ['Spark y Airflow no evidenciados'],
    notEvidenced: ['Databricks'],
  },
  {
    fullName: 'Javiera Morales Riquelme',
    rawName: 'Javiera_Morales_DataEngineer.pdf',
    currentRole: 'Data Engineer',
    expYears: 4.0,
    email: 'javiera.m@example.com',
    skills: ['Python', 'SQL', 'AWS', 'BigQuery', 'GCP'],
    score: 83.5,
    mustCoverage: 95,
    strengths: ['Python y SQL comprobados', 'Experiencia en ETL moderna'],
    gaps: ['AWS con experiencia parcial'],
    notEvidenced: ['Spark'],
  },
  {
    fullName: 'Sebastián Herrera Díaz',
    rawName: 'CV_Sebastian_Herrera_2025.docx',
    currentRole: 'Backend & Data Engineer',
    expYears: 5.0,
    email: 'sebastian.h@example.com',
    skills: ['Python', 'PostgreSQL', 'AWS', 'FastAPI'],
    score: 81.2,
    mustCoverage: 90,
    strengths: ['Python avanzado', 'SQL y bases de datos relacionales'],
    gaps: ['Pipelines ETL a gran escala con evidencia parcial'],
    notEvidenced: ['Spark', 'Airflow'],
  },
  {
    fullName: 'Catalina Espinoza López',
    rawName: 'CatalinaEspinoza_Resume_Scan.pdf',
    currentRole: 'Data Analyst / Junior DE',
    expYears: 3.8,
    email: 'catalina.e@example.com',
    skills: ['Python', 'SQL', 'AWS', 'Power BI'],
    score: 78.4,
    mustCoverage: 85,
    strengths: ['SQL muy fuerte', 'Python intermedio a avanzado'],
    gaps: ['Experiencia relevante ligeramente inferior al requerimiento de 4 años (3.8 años)'],
    notEvidenced: ['Spark', 'Databricks'],
  },
  {
    fullName: 'Gonzalo Pizarro Fuentes',
    rawName: 'Pizarro_Gonzalo_CV.pdf',
    currentRole: 'Software Engineer - Data',
    expYears: 4.1,
    email: 'gonzalo.p@example.com',
    skills: ['Java', 'Python', 'SQL', 'AWS'],
    score: 77.0,
    mustCoverage: 85,
    strengths: ['Conocimientos sólidos de backend y cloud', 'AWS'],
    gaps: ['Experiencia en ETL especializada no totalmente evidenciada'],
    notEvidenced: ['Airflow', 'Spark'],
  },
  {
    fullName: 'Paula Navarro Toro',
    rawName: 'PaulaNavarro_DataEngineer_CV.pdf',
    currentRole: 'Data Engineer',
    expYears: 3.5,
    email: 'paula.n@example.com',
    skills: ['Python', 'SQL', 'Azure', 'Databricks'],
    score: 74.8,
    mustCoverage: 75,
    strengths: ['Databricks verificado', 'Python y SQL'],
    gaps: ['AWS no evidenciado (usa Azure como nube principal - RELATED_MATCH)'],
    notEvidenced: ['AWS'],
  },
  {
    fullName: 'Cristóbal Miranda Vega',
    rawName: 'CV_Cristobal_Miranda.pdf',
    currentRole: 'BI Developer & ETL',
    expYears: 4.5,
    email: 'cristobal.m@example.com',
    skills: ['SQL', 'Python', 'SSIS', 'Azure'],
    score: 72.1,
    mustCoverage: 70,
    strengths: ['SQL experto y modelado dimensional'],
    gaps: ['AWS no evidenciado', 'Python con nivel básico a intermedio'],
    notEvidenced: ['AWS', 'Spark'],
  },
  {
    fullName: 'Loreto Castillo Vera',
    rawName: 'LoretoCastillo_Curriculum.pdf',
    currentRole: 'Junior Data Engineer',
    expYears: 2.2,
    email: 'loreto.c@example.com',
    skills: ['Python', 'SQL', 'GCP'],
    score: 64.0,
    mustCoverage: 60,
    strengths: ['Bases sólidas en Python y SQL'],
    gaps: ['Brecha de experiencia: 2.2 años vs 4 años requeridos', 'AWS no evidenciado'],
    notEvidenced: ['AWS', 'Spark', 'Airflow'],
  },
  {
    fullName: 'Rodrigo Flores Alarcón',
    rawName: 'RodrigoFlores_CV_Draft.pdf',
    currentRole: 'Database Administrator',
    expYears: 6.0,
    email: 'rodrigo.f@example.com',
    skills: ['SQL', 'Oracle', 'Linux'],
    score: 59.5,
    mustCoverage: 50,
    strengths: ['SQL de base de datos relacional experto'],
    gaps: ['Python no evidenciado en CV', 'AWS no evidenciado'],
    notEvidenced: ['Python', 'AWS', 'ETL distribuida'],
  },
  {
    fullName: 'Matías San Martín Parra',
    rawName: 'Matias_San_Martin_CV.pdf',
    currentRole: 'Frontend Developer',
    expYears: 3.0,
    email: 'matias.sm@example.com',
    skills: ['JavaScript', 'React', 'Node.js'],
    score: 35.0,
    mustCoverage: 20,
    strengths: ['Experiencia en desarrollo de software'],
    gaps: ['Perfil desalineado del cargo de Data Engineer', 'Sin evidencia de SQL, ETL o AWS'],
    notEvidenced: ['Python', 'SQL', 'AWS', 'ETL'],
  },
];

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

  // Ensure job has profile
  const profile = job.structured_profile || DEMO_JOB_PROFILE;
  if (!job.structured_profile) {
    await updateJob(jobId, { structured_profile: DEMO_JOB_PROFILE });
  }

  const existingNames = new Set<string>();

  for (let i = 0; i < DEMO_CANDIDATES.length; i++) {
    const demo = DEMO_CANDIDATES[i];

    const sha256 = `demo-sha256-${demo.fullName.replace(/\s+/g, '-').toLowerCase()}`;
    let doc = await findDocumentBySha(jobId, sha256);

    if (!doc) {
      // Create synthetic sample file buffer
      const sampleContent = `CURRICULUM VITAE - ${demo.fullName}\nCargo: ${demo.currentRole}\nAños Exp: ${demo.expYears}\nSkills: ${demo.skills.join(', ')}\nEmail: ${demo.email}`;
      const buffer = Buffer.from(sampleContent, 'utf-8');
      const storageResult = await saveFileBuffer(demo.rawName, buffer, 'application/pdf');
      const norm = normalizeCandidateFilename(demo.fullName, demo.rawName, i + 1, existingNames);

      doc = await createDocument({
        job_id: jobId,
        original_filename: demo.rawName,
        normalized_filename: norm.filename,
        blob_path: storageResult.path,
        mime_type: demo.rawName.endsWith('.docx')
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'application/pdf',
        file_size: buffer.length,
        sha256,
        status: 'completed',
      });
    } else if (doc.normalized_filename) {
      const base = doc.normalized_filename.replace(/\.[^.]+$/, '').toLowerCase();
      if (base) existingNames.add(base);
    }

    const criteriaEvals = profile.mustHave.map((m) => {
      const isVerified = demo.skills.some((s) => m.label.toLowerCase().includes(s.toLowerCase()));
      return {
        criterionId: m.id,
        status: (isVerified ? 'VERIFIED_MATCH' : demo.mustCoverage > 70 ? 'PARTIAL_MATCH' : 'NOT_EVIDENCED') as any,
        confidence: isVerified ? 0.95 : 0.4,
        evidence: isVerified ? [`Experiencia comprobada en ${m.label} en rol de ${demo.currentRole}`] : [],
        notes: isVerified ? `Cumple con ${m.label}` : `${m.label} no evidenciado con suficiente detalle`,
      };
    });

    const candidateProfile = {
      fullName: demo.fullName,
      firstName: demo.fullName.split(' ')[0],
      lastName: demo.fullName.split(' ')[1] || '',
      email: demo.email,
      phone: '+56 9 8765 4321',
      location: 'Santiago, Chile',
      currentRole: demo.currentRole,
      estimatedSeniority: demo.expYears >= 5 ? 'Senior' : demo.expYears >= 3 ? 'Semi Senior' : 'Junior',
      totalExperienceYears: demo.expYears + 1.0,
      relevantExperienceYears: demo.expYears,
      education: [{ institution: 'Universidad de Chile', degree: 'Ingeniería Civil Informática' }],
      experience: [{ company: 'Empresa Tecnológica', role: demo.currentRole, technologies: demo.skills }],
      technicalSkills: demo.skills,
      certifications: ['AWS Certified Solutions Architect'],
      languages: [{ language: 'Inglés', level: 'Intermedio B2' }],
      projects: [{ name: 'Data Pipeline Modernization', description: 'Migración a Lakehouse' }],
    };

    const stabilityAnalysis = analyzeCareerStability(candidateProfile.experience, candidateProfile.totalExperienceYears);

    await upsertCandidateAnalysis({
      document_id: doc.id,
      job_id: jobId,
      candidate_profile: candidateProfile,
      criterion_evaluation: {
        criteria: criteriaEvals,
        strengths: demo.strengths,
        gaps: demo.gaps,
        notEvidenced: demo.notEvidenced,
      },
      score: demo.score,
      must_have_coverage: demo.mustCoverage,
      relevant_experience: demo.expYears,
      stability_score: stabilityAnalysis.score,
      stability_level: stabilityAnalysis.level,
      stability_analysis: stabilityAnalysis,
      model_used: 'demo-mode',
      prompt_version: PROMPT_VERSION,
      scoring_version: SCORING_VERSION,
    });
  }

  // Sort and rank all seeded candidates
  const allAnalyses = await listAnalysesByJob(jobId);
  const topLimit = job.scoring_config?.topCandidatesCount || 10;
  const ranked = sortAndRankCandidates(allAnalyses, profile, topLimit, job.scoring_config);
  await updateAnalysisRankings(
    ranked.map((item) => ({
      id: item.candidate.id,
      rank: item.rank,
      reason_for_rank: item.reasonForRank,
    }))
  );

  // Record completed analysis run so dashboard status reflects 'Completado'
  const allDocs = await listDocumentsByJob(jobId);
  const nonDupCount = allDocs.filter((d) => d.status !== 'duplicate').length;
  const completedCount = allDocs.filter(
    (d) => d.status === 'completed' || d.status === 'needs_review'
  ).length;
  const failedCount = allDocs.filter((d) => d.status === 'failed').length;
  const run = await createAnalysisRun(jobId, nonDupCount);
  await updateAnalysisRun(run.id, {
    status: failedCount > 0 ? 'partial_failure' : 'completed',
    processed_documents: completedCount,
    failed_documents: failedCount,
    completed_at: new Date().toISOString(),
  });

  return NextResponse.json({
    success: true,
    message: `Se han cargado y rankeado ${DEMO_CANDIDATES.length} candidatos de prueba realistas.`,
    seededCount: DEMO_CANDIDATES.length,
  });
}
