import { z } from 'zod';

export const MatchStatusSchema = z.enum([
  'VERIFIED_MATCH',
  'PARTIAL_MATCH',
  'RELATED_MATCH',
  'NOT_EVIDENCED',
  'CONTRADICTED',
]);

export const CriterionDefinitionSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string(),
  category: z.enum([
    'must_have',
    'nice_to_have',
    'experience',
    'education',
    'language',
    'other',
  ]),
  weight: z.number().optional(),
});

export const StructuredJobProfileSchema = z.object({
  jobTitle: z.string(),
  mustHave: z.array(CriterionDefinitionSchema),
  niceToHave: z.array(CriterionDefinitionSchema),
  experienceRequirements: z.object({
    minYears: z.number().default(0),
    description: z.string(),
  }),
  educationRequirements: z.array(z.string()).default([]),
  languageRequirements: z
    .array(
      z.object({
        language: z.string(),
        minLevel: z.string(),
      })
    )
    .default([]),
  responsibilities: z.array(z.string()).default([]),
  contextualRequirements: z.array(z.string()).default([]),
});

const nullableStringDefault = z
  .string()
  .nullish()
  .transform((v) => v ?? '');

const nullableOptionalString = z
  .string()
  .nullish()
  .transform((v) => (v === null || v === undefined || v.trim() === '' ? undefined : v));

const nullableOptionalNumber = z
  .number()
  .nullish()
  .transform((v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined));

export const CandidateProfileSchema = z.object({
  fullName: nullableStringDefault,
  firstName: nullableStringDefault,
  lastName: nullableStringDefault,
  email: z.string().nullable().default(null),
  phone: z.string().nullable().default(null),
  location: z.string().nullable().default(null),
  currentRole: z.string().nullable().default(null),
  estimatedSeniority: z.string().nullable().default(null),
  totalExperienceYears: z.number().nullable().default(null),
  relevantExperienceYears: z.number().nullable().default(null),
  education: z
    .array(
      z.object({
        institution: nullableStringDefault,
        degree: nullableStringDefault,
        field: nullableOptionalString,
        startYear: nullableOptionalNumber,
        endYear: nullableOptionalNumber,
      })
    )
    .default([]),
  experience: z
    .array(
      z.object({
        company: nullableStringDefault,
        role: nullableStringDefault,
        startDate: nullableOptionalString,
        endDate: nullableOptionalString,
        isCurrent: z
          .boolean()
          .nullish()
          .transform((v) => (typeof v === 'boolean' ? v : undefined)),
        description: nullableOptionalString,
        technologies: z
          .array(z.string())
          .nullish()
          .transform((v) => v ?? []),
      })
    )
    .default([]),
  technicalSkills: z.array(z.string()).default([]),
  certifications: z.array(z.string()).default([]),
  languages: z
    .array(
      z.object({
        language: nullableStringDefault,
        level: nullableStringDefault,
      })
    )
    .default([]),
  projects: z
    .array(
      z.union([
        z.object({
          name: nullableStringDefault,
          description: nullableStringDefault,
        }),
        z.string().transform((s) => ({ name: s, description: '' })),
      ])
    )
    .default([]),
});

export const CriterionEvaluationItemSchema = z.object({
  criterionId: z.string(),
  status: MatchStatusSchema,
  confidence: z.number().min(0).max(1).default(0.8),
  evidence: z.array(z.string()).default([]),
  notes: z.string().default(''),
});

export const CandidateEvaluationSchema = z.object({
  criteria: z.array(CriterionEvaluationItemSchema),
  strengths: z.array(z.string()).default([]),
  gaps: z.array(z.string()).default([]),
  notEvidenced: z.array(z.string()).default([]),
});

export const CandidateDocumentMetaSchema = z.object({
  extractionConfidence: z.number().min(0).max(1).default(0.9),
  needsManualReview: z.boolean().default(false),
  notes: z.string().optional(),
});

export const CandidateAnalysisResponseSchema = z.object({
  candidate: CandidateProfileSchema,
  evaluation: CandidateEvaluationSchema,
  document: CandidateDocumentMetaSchema,
});

export type CandidateAnalysisResponse = z.infer<typeof CandidateAnalysisResponseSchema>;
