import {
  CandidateAnalysisRecord,
  CandidateInterviewGuide,
  InterviewGuideQuestion,
  StructuredJobProfile,
} from '../db/types';
import { analyzeCareerStability } from './experience';

export function resolveCriterionMeta(
  criterionId: string,
  jobProfile?: StructuredJobProfile | null
): { label: string; description: string; isMustHave: boolean } {
  if (jobProfile) {
    const must = jobProfile.mustHave?.find((m) => m.id === criterionId);
    if (must) {
      return { label: must.label, description: must.description, isMustHave: true };
    }
    const nice = jobProfile.niceToHave?.find((n) => n.id === criterionId);
    if (nice) {
      return { label: nice.label, description: nice.description, isMustHave: false };
    }
  }
  const readable = criterionId
    .replace(/^(must|nice)_/i, '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return {
    label: readable || criterionId,
    description: readable,
    isMustHave: criterionId.startsWith('must'),
  };
}

/**
 * Deterministic, instant STAR interview guide generator based on CV gaps, partial matches, and career stability.
 * Client-safe module (zero Node.js or AI SDK imports).
 */
export function buildDeterministicInterviewGuide(
  candidate: CandidateAnalysisRecord,
  jobProfile?: StructuredJobProfile | null,
  jobTitleOverride?: string
): CandidateInterviewGuide {
  const profile = candidate.candidate_profile;
  const evalResult = candidate.criterion_evaluation;
  const targetTitle = jobTitleOverride || jobProfile?.jobTitle || 'el cargo';
  const recentCompany = profile?.experience?.[0]?.company || 'tu experiencia reciente';
  const questions: InterviewGuideQuestion[] = [];
  const usedTargets = new Set<string>();

  const addQuestion = (q: Omit<InterviewGuideQuestion, 'id'>) => {
    const normKey = q.targetGap.toLowerCase().trim();
    if (usedTargets.has(normKey) || questions.length >= 7) return;
    usedTargets.add(normKey);
    questions.push({
      ...q,
      id: `q_${questions.length + 1}`,
    });
  };

  // 1. Critical Must-Have criteria not evidenced or contradicted
  for (const crit of evalResult?.criteria || []) {
    if (crit.status === 'CONTRADICTED' || crit.status === 'NOT_EVIDENCED') {
      const meta = resolveCriterionMeta(crit.criterionId, jobProfile);
      if (meta.isMustHave) {
        addQuestion({
          category: 'brecha_critica',
          targetGap: `Requisito obligatorio sin evidencia clara: ${meta.label}`,
          question: `En tu CV no detallaste proyectos concretos con "${meta.label}". ¿Podrías describir una situación real (Situación, Tarea, Acción y Resultado) donde hayas aplicado ${meta.label} o una tecnología/metodología equivalente para resolver un problema crítico?`,
          whatToLookFor: `Verificar si posee experiencia práctica omitida en el CV o solo conocimiento teórico superficial. Indagar curva de adopción para ${targetTitle}.`,
        });
      }
    }
  }

  // 2. Explicit gaps reported in evaluation
  for (const gap of evalResult?.gaps || []) {
    if (questions.length >= 4) break;
    const cleanGap = gap.trim();
    if (!cleanGap) continue;
    addQuestion({
      category: 'brecha_critica',
      targetGap: cleanGap,
      question: `Respecto a "${cleanGap}", cuéntanos un desafío concreto en ${recentCompany} donde tuviste que suplir o abordar este ámbito: ¿qué acciones tomaste directamente y cuál fue el resultado medible?`,
      whatToLookFor:
        'Evidencia conductual concreta en primera persona ("yo ejecuté" vs "el equipo hizo"), métricas de impacto y honestidad técnica frente a la brecha.',
    });
  }

  // 3. Partial or related matches that need depth validation
  for (const crit of evalResult?.criteria || []) {
    if (questions.length >= 5) break;
    if (crit.status === 'PARTIAL_MATCH' || crit.status === 'RELATED_MATCH') {
      const meta = resolveCriterionMeta(crit.criterionId, jobProfile);
      addQuestion({
        category: 'validacion_parcial',
        targetGap: `Evidencia parcial en ${meta.label}`,
        question: `Vemos experiencia parcial o relacionada en "${meta.label}". ¿Cuál ha sido el caso más complejo que resolviste directamente en esta materia, qué limitaciones encontraste y cómo aseguraste la calidad del entregable?`,
        whatToLookFor: `Profundidad real de dominio autónomo en ${meta.label} (${meta.description}) frente a dependencia de terceros.`,
      });
    }
  }

  // 4. Not-evidenced secondary items
  for (const missing of evalResult?.notEvidenced || []) {
    if (questions.length >= 5) break;
    const cleanMissing = missing.trim();
    if (!cleanMissing) continue;
    addQuestion({
      category: 'validacion_parcial',
      targetGap: `No evidenciado en CV: ${cleanMissing}`,
      question: `Para el rol de ${targetTitle} valoramos "${cleanMissing}". Aunque no aparece explícito en tu currículum, ¿has tenido exposición práctica a esto o cómo abordarías tus primeros 60 días para dominarlo?`,
      whatToLookFor:
        'Capacidad de aprendizaje ágil, transferencia de habilidades previas y ejemplos de rápida adaptación.',
    });
  }

  // 5. Career stability / short tenures check
  const stability =
    candidate.stability_analysis ||
    analyzeCareerStability(profile?.experience || [], profile?.totalExperienceYears);

  if (stability.shortTenureCount > 0 || stability.level === 'Saltos Frecuentes') {
    const shortRole = stability.tenureBreakdown?.find((t) => t.isShortStint);
    const roleContext = shortRole
      ? `tu paso de ${shortRole.months} meses por ${shortRole.company} (${shortRole.role})`
      : `algunos cambios laborales en periodos menores a un año`;

    addQuestion({
      category: 'estabilidad_trayectoria',
      targetGap: `Rotación / Permanencia (${stability.shortTenureCount} salida(s) < 12 meses)`,
      question: `Notamos ${roleContext}. ¿Qué motivó esa transición en ese momento y qué condiciones de proyecto, liderazgo y cultura buscas hoy para proyectarte a largo plazo en ${targetTitle}?`,
      whatToLookFor:
        'Coherencia motivacional, autocrítica madura sin culpar exclusivamente a terceros, y alineación real con las condiciones del cargo.',
    });
  }

  // 6. Always ensure at least one high-bar STAR behavioral question anchored on core responsibilities
  const mainStrength = evalResult?.strengths?.[0] || profile?.currentRole || 'ejecución técnica';
  addQuestion({
    category: 'competencia_conductual',
    targetGap: `Validación profunda de impacto real (${mainStrength})`,
    question: `Tomando como base tu fortaleza en "${mainStrength}", relátanos el proyecto de mayor presión o ambigüedad que lideraste o ejecutaste en ${recentCompany}: ¿qué decisión difícil debiste tomar, cómo alineaste a los involucrados y qué cambiarías hoy?`,
    whatToLookFor:
      'Estructura STAR completa, protagonismo real, manejo de desacuerdos, orientación a resultados y autoconciencia.',
  });

  const gapsTotal = (evalResult?.gaps?.length || 0) + (evalResult?.notEvidenced?.length || 0);
  const introSummary =
    gapsTotal > 0
      ? `Guía focalizada en despejar ${gapsTotal} brecha(s) o criterios sin evidencia documental detectados en el CV de ${profile?.fullName || 'el candidato'} para ${targetTitle}.`
      : `El CV presenta alta cobertura documental; esta guía profundiza en el nivel real de autonomía, resolución de problemas complejos y proyección para ${targetTitle}.`;

  return {
    generatedAt: new Date().toISOString(),
    mode: 'deterministic',
    introSummary,
    questions,
  };
}

export function formatInterviewGuideAsText(
  candidateName: string,
  jobTitle: string,
  guide: CandidateInterviewGuide
): string {
  const categoryLabels: Record<InterviewGuideQuestion['category'], string> = {
    brecha_critica: 'BRECHA CRÍTICA',
    validacion_parcial: 'VALIDACIÓN TÉCNICA PARCIAL',
    estabilidad_trayectoria: 'ESTABILIDAD Y MOTIVACIÓN',
    competencia_conductual: 'COMPETENCIA CONDUCTUAL (STAR)',
  };

  const lines = [
    `GUÍA DE ENTREVISTA ESTRUCTURADA — ${candidateName.toUpperCase()}`,
    `Cargo: ${jobTitle}`,
    `Foco Estratégico: ${guide.introSummary}`,
    `------------------------------------------------------------`,
    '',
  ];

  guide.questions.forEach((q, idx) => {
    lines.push(`${idx + 1}. [${categoryLabels[q.category]}] Foco: ${q.targetGap}`);
    lines.push(`   Pregunta: ${q.question}`);
    lines.push(`   Qué observar (STAR): ${q.whatToLookFor}`);
    lines.push('');
  });

  return lines.join('\n').trim();
}
