import { describe, it, expect } from 'vitest';
import {
  CandidateAnalysisResponseSchema,
  StructuredJobProfileSchema,
} from '../lib/ai/schemas';

describe('AI Zod Schemas Validation', () => {
  it('validates a complete compliant candidate analysis JSON', () => {
    const validData = {
      candidate: {
        fullName: 'Camila Rojas',
        firstName: 'Camila',
        lastName: 'Rojas',
        email: 'camila@example.com',
        phone: '+56912345678',
        location: 'Santiago',
        currentRole: 'Senior Data Engineer',
        estimatedSeniority: 'Senior',
        totalExperienceYears: 6.5,
        relevantExperienceYears: 6.0,
        education: [{ institution: 'Universidad', degree: 'Ingeniería Civil' }],
        experience: [{ company: 'Tech Inc', role: 'Data Engineer', technologies: ['Python', 'SQL'] }],
        technicalSkills: ['Python', 'SQL', 'AWS'],
        certifications: ['AWS Certified'],
        languages: [{ language: 'Inglés', level: 'B2' }],
        projects: [{ name: 'ETL Pipeline', description: 'Pipeline streaming' }],
      },
      evaluation: {
        criteria: [
          {
            criterionId: 'must_python',
            status: 'VERIFIED_MATCH',
            confidence: 0.95,
            evidence: ['6 años en Python'],
            notes: 'Sólida experiencia',
          },
        ],
        strengths: ['Python avanzado', 'AWS'],
        gaps: [],
        notEvidenced: [],
      },
      document: {
        extractionConfidence: 0.95,
        needsManualReview: false,
      },
    };

    const parsed = CandidateAnalysisResponseSchema.safeParse(validData);
    expect(parsed.success).toBe(true);
  });

  it('rejects invalid match status values', () => {
    const invalidData = {
      candidate: { fullName: 'Test' },
      evaluation: {
        criteria: [
          {
            criterionId: 'must_python',
            status: 'SUPER_EXCELLENT_MATCH', // Invalid enum value
            confidence: 1.0,
            evidence: [],
            notes: '',
          },
        ],
        strengths: [],
        gaps: [],
        notEvidenced: [],
      },
      document: { extractionConfidence: 0.8, needsManualReview: false },
    };

    const parsed = CandidateAnalysisResponseSchema.safeParse(invalidData);
    expect(parsed.success).toBe(false);
  });

  it('populates default empty arrays when optional arrays are omitted', () => {
    const minimalData = {
      candidate: {
        fullName: 'Test Candidate',
      },
      evaluation: {
        criteria: [],
      },
      document: {
        extractionConfidence: 0.9,
      },
    };

    const parsed = CandidateAnalysisResponseSchema.parse(minimalData);
    expect(parsed.candidate.education).toEqual([]);
    expect(parsed.candidate.technicalSkills).toEqual([]);
    expect(parsed.evaluation.strengths).toEqual([]);
    expect(parsed.document.needsManualReview).toBe(false);
  });

  it('normalizes snake_case LLM job profile output to valid StructuredJobProfile', async () => {
    const { normalizeJobProfile } = await import('../lib/ai/gemini');
    const snakeCaseOutput = {
      job_title: 'Desarrollador Fullstack',
      must_have: [
        {
          id: 'must_react',
          label: 'React.js',
          description: '3 años de experiencia en React',
        },
      ],
      nice_to_have: [],
      experience_requirements: {
        min_years: 3,
        focus_area: 'Desarrollo web',
      },
      education_requirements: null,
      language_requirements: [
        {
          language: 'Inglés',
          level: 'Intermedio',
        },
      ],
      main_responsibilities: ['Desarrollar apps web'],
      contextual_requirements: ['Software SaaS'],
    };

    const normalized = normalizeJobProfile(snakeCaseOutput);
    const parsed = StructuredJobProfileSchema.parse(normalized);
    expect(parsed.jobTitle).toBe('Desarrollador Fullstack');
    expect(parsed.mustHave[0].category).toBe('must_have');
    expect(parsed.experienceRequirements.minYears).toBe(3);
    expect(parsed.experienceRequirements.description).toBe('Desarrollo web');
    expect(parsed.languageRequirements[0].minLevel).toBe('Intermedio');
    expect(parsed.responsibilities[0]).toBe('Desarrollar apps web');
  });

  it('normalizes flat candidate analysis LLM output into valid CandidateAnalysisResponse', async () => {
    const { normalizeCandidateAnalysisResponse } = await import('../lib/ai/gemini');
    const flatOutput = {
      candidateName: 'Juan Perez',
      jobTitle: 'Frontend Dev',
      criteria: [
        {
          criterionId: 'must_react',
          status: 'VERIFIED_MATCH',
          confidence: 1.0,
          evidence: ['4 años en React'],
          notes: 'Cumple el requisito',
        },
      ],
      strengths: ['Experiencia en React'],
      gaps: [],
      notEvidenced: [],
    };

    const normalized = normalizeCandidateAnalysisResponse(flatOutput);
    const parsed = CandidateAnalysisResponseSchema.parse(normalized);
    expect(parsed.candidate.fullName).toBe('Juan Perez');
    expect(parsed.evaluation.criteria[0].status).toBe('VERIFIED_MATCH');
    expect(parsed.evaluation.strengths[0]).toBe('Experiencia en React');
    expect(parsed.document.extractionConfidence).toBe(0.9);
  });

  describe('parseJsonSafely', () => {
    it('parses valid JSON with or without markdown fences', async () => {
      const { parseJsonSafely } = await import('../lib/ai/helpers');
      expect(parseJsonSafely('{"jobTitle": "Dev"}')).toEqual({ jobTitle: 'Dev' });
      expect(parseJsonSafely('```json\n{"jobTitle": "Dev"}\n```')).toEqual({ jobTitle: 'Dev' });
    });

    it('fixes trailing commas in objects and arrays', async () => {
      const { parseJsonSafely } = await import('../lib/ai/helpers');
      const input = '{"jobTitle": "Dev", "skills": ["Python", "SQL",], }';
      expect(parseJsonSafely(input)).toEqual({ jobTitle: 'Dev', skills: ['Python', 'SQL'] });
    });

    it('auto-repairs truncated JSON with unclosed braces and quotes', async () => {
      const { parseJsonSafely } = await import('../lib/ai/helpers');
      // Truncated mid-string or mid-object
      const input = '{"jobTitle": "Dev", "mustHave": [{"label": "Python"';
      const result = parseJsonSafely(input);
      expect(result.jobTitle).toBe('Dev');
      expect(result.mustHave[0].label).toBe('Python');
    });

    it('throws descriptive error on empty or whitespace response', async () => {
      const { parseJsonSafely } = await import('../lib/ai/helpers');
      expect(() => parseJsonSafely('')).toThrow('La respuesta recibida de la IA está vacía.');
      expect(() => parseJsonSafely('   ')).toThrow('La respuesta recibida de la IA está vacía.');
    });
  });
});

