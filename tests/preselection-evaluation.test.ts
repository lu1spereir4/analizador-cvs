import { describe, expect, it } from 'vitest';
import { classifyOrientation, compareSalary, evaluateApplicant, resolveSalary, suggestTopIds } from '../lib/preselection/evaluation';
import { DEFAULT_SALARY_CONTEXT, type Applicant, type PreselectionSettings, type Salary } from '../lib/preselection/types';
import { DEFAULT_SCORING_CONFIG } from '../lib/analysis/scoringConfig';
import type { JobRecord } from '../lib/db/types';

const salary: Salary = { raw: '1500000', minimum: 1_500_000, maximum: 1_500_000, basis: 'net', currency: null, period: null };
const settings: PreselectionSettings = {
  budget: { ...DEFAULT_SALARY_CONTEXT, minimum: null, maximum: 1_600_000 },
  salaryDefaults: DEFAULT_SALARY_CONTEXT,
  topCount: 30,
};

const job: JobRecord = {
  id: 'synthetic-job', title: 'Analista comercial', raw_description: '', created_at: '', updated_at: '',
  scoring_config: DEFAULT_SCORING_CONFIG,
  structured_profile: {
    jobTitle: 'Analista comercial',
    mustHave: [{ id: 'gestion', label: 'Gestión comercial', description: '', category: 'must_have' }],
    niceToHave: [{ id: 'excel', label: 'Excel avanzado', description: '', category: 'nice_to_have' }],
    experienceRequirements: { minYears: 2, description: '' },
    languageRequirements: [], educationRequirements: [], responsibilities: [], contextualRequirements: [],
  },
};

const applicant: Applicant = {
  id: 'synthetic-applicant', sourceKey: 'synthetic', sourceRow: 2, name: 'Persona Ejemplo',
  headline: null, currentRole: 'Analista de Control de Gestión', company: 'Excel avanzado SpA',
  currentRoleStart: null, degree: null, institution: null, appliedAt: null, linkedinUrl: null,
  salary, answers: [], documentId: null, evidence: [],
};

describe('Preselección de postulaciones', () => {
  it('admite únicamente rentas conocidas en CLP líquidos mensuales con el rango completo hasta el tope', () => {
    const data = resolveSalary(salary);
    expect(data).toMatchObject(DEFAULT_SALARY_CONTEXT);
    expect(compareSalary(data, settings.budget)).toBe('compatible');
    expect(compareSalary({ ...data, maximum: 1_600_000 }, settings.budget)).toBe('compatible');
    expect(compareSalary({ ...data, maximum: 1_650_000 }, settings.budget)).toBe('overlaps');
    expect(compareSalary({ ...data, minimum: 1_650_000, maximum: 1_650_000 }, settings.budget)).toBe('above');
    expect(compareSalary({ ...data, minimum: 18_000_000, maximum: 19_500_000, period: 'annual' }, settings.budget)).toBe('unknown');
    expect(compareSalary({ ...data, basis: 'gross' }, settings.budget)).toBe('unknown');
    expect(compareSalary({ ...data, currency: 'USD' }, settings.budget)).toBe('unknown');
    expect(compareSalary({ ...data, minimum: null }, settings.budget)).toBe('unknown');
    expect(compareSalary(data, null)).toBe('unknown');
  });

  it('actualiza el Top sugerido al editar el tope y respeta el orden de ajuste', () => {
    const source = [
      { id: '2', rank: 2, eligibleForTop: true, effectiveSalary: resolveSalary(salary) },
      { id: '1', rank: 1, eligibleForTop: false, effectiveSalary: resolveSalary({ ...salary, maximum: 1_700_000 }) },
      { id: '3', rank: 3, eligibleForTop: false, effectiveSalary: resolveSalary({ ...salary, period: 'annual' }) },
    ];
    expect(suggestTopIds(source, 1)).toEqual(['2']);
    const draft = { ...DEFAULT_SALARY_CONTEXT, minimum: null, maximum: 1_800_000 };
    expect(suggestTopIds(source, 1, draft)).toEqual(['1']);
    expect(suggestTopIds(source, 3, draft)).toEqual(['1', '2']);
    expect(suggestTopIds(source, 3, null)).toEqual([]);
  });

  it('distingue control de gestión, coordinación y dirección sin atribuir al asistente el cargo de otro', () => {
    expect(classifyOrientation(applicant).orientation).toBe('technical');
    expect(classifyOrientation({ currentRole: 'Project Manager', headline: null }).orientation).toBe('management');
    expect(classifyOrientation({ currentRole: 'Gerente de Finanzas', headline: null }).orientation).toBe('executive');
    expect(classifyOrientation({ currentRole: 'Ingeniera', headline: 'Coordinadora de proyectos' }).orientation).toBe('mixed');
    expect(classifyOrientation({ currentRole: 'Asistente del Gerente de Finanzas', headline: null }).orientation).toBe('unknown');
  });

  it('toma una respuesta afirmativa como señal y rechaza negaciones o el nombre de la empresa como evidencia', () => {
    const answer = { question: '¿Tienes experiencia en gestión comercial?', answer: 'Sí' };
    const positive = evaluateApplicant({ ...applicant, answers: [answer] }, job, settings);
    expect(positive.criteriaMatched).toBe(1);
    expect(positive.findings[0].criterionId).toBe('gestion');
    expect(positive.verify).toContain('Excel avanzado');
    const negative = evaluateApplicant({ ...applicant, answers: [{ ...answer, answer: 'No tengo experiencia en gestión comercial' }] }, job, settings);
    expect(negative.criteriaMatched).toBe(0);
    expect(negative.effectiveSalary.raw).toBe(salary.raw);
  });
});
