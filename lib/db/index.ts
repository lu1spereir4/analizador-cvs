import { Pool, type PoolClient } from 'pg';
import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  JobRecord,
  DocumentRecord,
  CandidateAnalysisRecord,
  AnalysisRunRecord,
  AudioInterviewRecord,
  JobStatus,
  DocumentStatus,
  StructuredJobProfile,
  ScoringConfig,
  CandidateInterviewGuide,
} from './types';
import { databaseConnectionOptions } from './connection';
import { readInitialSchema } from './schema';
import { DEFAULT_SCORING_CONFIG } from '../analysis/scoringConfig';
import type { PreselectionData } from '../preselection/types';

export interface VersionedJobPreselection {
  version: number;
  data: PreselectionData;
}

// In-memory / file fallback store for local development without Postgres
interface MemoryDb {
  jobs: Map<string, JobRecord>;
  documents: Map<string, DocumentRecord>;
  candidateAnalyses: Map<string, CandidateAnalysisRecord>;
  analysisRuns: Map<string, AnalysisRunRecord>;
  audioInterviews: Map<string, AudioInterviewRecord>;
  jobPreselections: Map<string, VersionedJobPreselection>;
}

declare global {
  // eslint-disable-next-line no-var
  var __memoryDb: MemoryDb | undefined;
  // eslint-disable-next-line no-var
  var __pgPool: Pool | undefined;
  // eslint-disable-next-line no-var
  var __pgDisabled: boolean | undefined;
}

const DATA_DIR = path.join(process.cwd(), '.data');
const production = process.env.NODE_ENV === 'production';
const DB_FILE_PATH =
  process.env.NODE_ENV === 'test'
    ? path.join(DATA_DIR, 'test-db.json')
    : path.join(DATA_DIR, 'db.json');

function loadMemoryDb(): MemoryDb {
  try {
    if (fs.existsSync(DB_FILE_PATH)) {
      const raw = fs.readFileSync(DB_FILE_PATH, 'utf-8');
      const data = JSON.parse(raw);
      return {
        jobs: new Map(Object.entries(data.jobs || {})),
        documents: new Map(Object.entries(data.documents || {})),
        candidateAnalyses: new Map(Object.entries(data.candidateAnalyses || {})),
        analysisRuns: new Map(Object.entries(data.analysisRuns || {})),
        audioInterviews: new Map(Object.entries(data.audioInterviews || {})),
        jobPreselections: new Map(Object.entries(data.jobPreselections || {})),
      };
    }
  } catch (err) {
    console.warn('[Database] No se pudo leer la base local en disco, iniciando limpia:', err);
  }
  return {
    jobs: new Map(),
    documents: new Map(),
    candidateAnalyses: new Map(),
    analysisRuns: new Map(),
    audioInterviews: new Map(),
    jobPreselections: new Map(),
  };
}

const memoryDb: MemoryDb = global.__memoryDb || loadMemoryDb();
memoryDb.jobPreselections ??= new Map();
if (process.env.NODE_ENV !== 'production') {
  global.__memoryDb = memoryDb;
}

function syncFromDisk(): void {
  try {
    if (fs.existsSync(DB_FILE_PATH)) {
      const raw = fs.readFileSync(DB_FILE_PATH, 'utf-8');
      const data = JSON.parse(raw);
      if (data.jobs) {
        for (const [k, v] of Object.entries(data.jobs)) {
          memoryDb.jobs.set(k, v as JobRecord);
        }
      }
      if (data.documents) {
        for (const [k, v] of Object.entries(data.documents)) {
          memoryDb.documents.set(k, v as DocumentRecord);
        }
      }
      if (data.candidateAnalyses) {
        for (const [k, v] of Object.entries(data.candidateAnalyses)) {
          memoryDb.candidateAnalyses.set(k, v as CandidateAnalysisRecord);
        }
      }
      if (data.analysisRuns) {
        for (const [k, v] of Object.entries(data.analysisRuns)) {
          memoryDb.analysisRuns.set(k, v as AnalysisRunRecord);
        }
      }
      if (data.audioInterviews) {
        for (const [k, v] of Object.entries(data.audioInterviews)) {
          memoryDb.audioInterviews.set(k, v as AudioInterviewRecord);
        }
      }
      if (data.jobPreselections) {
        memoryDb.jobPreselections = new Map(Object.entries(data.jobPreselections));
      }
    }
  } catch {
    // Ignore error
  }
}

function persistMemoryDb(strict = false): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const data = {
      jobs: Object.fromEntries(memoryDb.jobs.entries()),
      documents: Object.fromEntries(memoryDb.documents.entries()),
      candidateAnalyses: Object.fromEntries(memoryDb.candidateAnalyses.entries()),
      analysisRuns: Object.fromEntries(memoryDb.analysisRuns.entries()),
      audioInterviews: Object.fromEntries(memoryDb.audioInterviews.entries()),
      jobPreselections: Object.fromEntries(memoryDb.jobPreselections.entries()),
    };
    const serialized = JSON.stringify(data, null, 2);
    const tmpPath = `${DB_FILE_PATH}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, serialized, { encoding: 'utf-8', mode: 0o600 });
    fs.renameSync(tmpPath, DB_FILE_PATH);
  } catch (err) {
    if (strict) throw err;
    console.error('[Database] Error al persistir base local en disco:', err);
  }
}

function getPgPool(): Pool | null {
  if (!production && global.__pgDisabled) {
    return null;
  }
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    if (production) throw new Error('DATABASE_URL is required in production');
    return null;
  }
  if (!global.__pgPool) {
    const pool = new Pool(databaseConnectionOptions(connectionString));
    pool.on('error', (err) => {
      console.warn('[Database Pool Error]:', err.message);
    });
    global.__pgPool = pool;
  }
  return global.__pgPool;
}

let dbInitialized = false;

export async function initDb(): Promise<boolean> {
  if (production) return checkDatabaseReady();
  const pool = getPgPool();
  if (!pool) {
    return false;
  }
  if (dbInitialized) return true;
  try {
    await pool.query(readInitialSchema());
    dbInitialized = true;
    return true;
  } catch (err: unknown) {
    const errorObj = err as { code?: string; message?: string };
    const isConnError =
      errorObj.code === 'ECONNREFUSED' ||
      errorObj.code === 'ENOTFOUND' ||
      errorObj.code === 'ETIMEDOUT' ||
      errorObj.code === '28P01' ||
      errorObj.message?.includes('ECONNREFUSED') ||
      errorObj.message?.includes('connect');

    if (isConnError) {
      console.warn(
        `⚠️ [Database] No se pudo conectar a PostgreSQL (${errorObj.code || errorObj.message}). ` +
        `Cambiando automáticamente a almacenamiento local persistente (.data/db.json) para desarrollo.`
      );
      global.__pgDisabled = true;
      if (global.__pgPool) {
        try {
          await global.__pgPool.end();
        } catch {}
        global.__pgPool = undefined;
      }
      return false;
    }
    console.error('Failed to initialize PostgreSQL tables:', err);
    throw err;
  }
}

async function getActivePool(): Promise<Pool | null> {
  const pool = getPgPool();
  if (!pool || production || dbInitialized) return pool;
  const ready = await initDb();
  if (!ready) return null;
  return getPgPool();
}

export async function checkDatabaseReady(): Promise<boolean> {
  const pool = await getActivePool();
  if (!pool) return false;
  await pool.query(`
    SELECT id FROM public.jobs LIMIT 0;
    SELECT id FROM public.documents LIMIT 0;
    SELECT stability_analysis FROM public.candidate_analyses LIMIT 0;
    SELECT id, document_ids FROM public.analysis_runs LIMIT 0;
    SELECT candidate_analysis_id, match_method FROM public.audio_interviews LIMIT 0;
    SELECT version FROM public.job_preselections LIMIT 0;
  `);
  return true;
}

function toFiniteNumber(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function toNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : null;
}

function normalizeDocumentRow(row: any): DocumentRecord {
  return {
    ...row,
    file_size: toFiniteNumber(row.file_size, 0),
    retry_count: toFiniteNumber(row.retry_count, 0),
  };
}

function normalizeCandidateAnalysisRow(row: any): CandidateAnalysisRecord {
  const candidateProfile =
    typeof row.candidate_profile === 'string'
      ? JSON.parse(row.candidate_profile)
      : row.candidate_profile;
  const criterionEvaluation =
    typeof row.criterion_evaluation === 'string'
      ? JSON.parse(row.criterion_evaluation)
      : row.criterion_evaluation;
  const stabilityAnalysis =
    typeof row.stability_analysis === 'string'
      ? JSON.parse(row.stability_analysis)
      : row.stability_analysis ?? undefined;

  return {
    ...row,
    candidate_profile: candidateProfile,
    criterion_evaluation: criterionEvaluation,
    score: toFiniteNumber(row.score, 0),
    must_have_coverage: toFiniteNumber(row.must_have_coverage, 0),
    relevant_experience: toFiniteNumber(row.relevant_experience, 0),
    stability_score: toNullableNumber(row.stability_score) ?? undefined,
    stability_level: row.stability_level ?? undefined,
    stability_analysis: stabilityAnalysis,
    rank: toNullableNumber(row.rank),
    interview_guide: row.interview_guide || criterionEvaluation?.interviewGuide || null,
  };
}

function normalizeAnalysisRunRow(row: any): AnalysisRunRecord {
  return {
    ...row,
    total_documents: toFiniteNumber(row.total_documents, 0),
    processed_documents: toFiniteNumber(row.processed_documents, 0),
    failed_documents: toFiniteNumber(row.failed_documents, 0),
  };
}

function normalizeAudioInterviewRow(row: any): AudioInterviewRecord {
  return {
    ...row,
    file_size: toFiniteNumber(row.file_size, 0),
    duration_seconds: toNullableNumber(row.duration_seconds),
    interview_score: toNullableNumber(row.interview_score),
    rank: toNullableNumber(row.rank),
    competencies:
      typeof row.competencies === 'string' ? JSON.parse(row.competencies) : row.competencies,
    guia_observacion:
      typeof row.guia_observacion === 'string'
        ? JSON.parse(row.guia_observacion)
        : row.guia_observacion,
  };
}


// -------------------------------------------------------------
// JOBS REPOSITORY
// -------------------------------------------------------------
export async function listJobs(): Promise<JobRecord[]> {
  const pool = await getActivePool();
  if (pool) {
    const res = await pool.query<JobRecord>(
      'SELECT * FROM jobs ORDER BY created_at DESC'
    );
    return res.rows;
  }
  syncFromDisk();
  return Array.from(memoryDb.jobs.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

export async function getJob(id: string): Promise<JobRecord | null> {
  const pool = await getActivePool();
  if (pool) {
    const res = await pool.query<JobRecord>('SELECT * FROM jobs WHERE id = $1', [id]);
    return res.rows[0] || null;
  }
  let job = memoryDb.jobs.get(id);
  if (!job) {
    syncFromDisk();
    job = memoryDb.jobs.get(id);
  }
  return job || null;
}

export async function createJob(params: {
  title: string;
  raw_description: string;
  structured_profile?: StructuredJobProfile | null;
  scoring_config?: ScoringConfig;
}): Promise<JobRecord> {
  const pool = await getActivePool();
  const id = randomUUID();
  const now = new Date().toISOString();
  const scoring = params.scoring_config || DEFAULT_SCORING_CONFIG;
  const structuredProfile = params.structured_profile || null;

  if (pool) {
    const res = await pool.query<JobRecord>(
      `INSERT INTO jobs (id, title, raw_description, structured_profile, scoring_config, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [id, params.title, params.raw_description, JSON.stringify(structuredProfile), JSON.stringify(scoring), now, now]
    );
    return res.rows[0];
  }

  const record: JobRecord = {
    id,
    title: params.title,
    raw_description: params.raw_description,
    structured_profile: structuredProfile,
    scoring_config: scoring,
    created_at: now,
    updated_at: now,
  };
  memoryDb.jobs.set(id, record);
  persistMemoryDb();
  return record;
}

export async function updateJob(
  id: string,
  updates: Partial<Omit<JobRecord, 'id' | 'created_at'>>
): Promise<JobRecord | null> {
  const pool = await getActivePool();
  const now = new Date().toISOString();

  if (pool) {
    const sets: string[] = [];
    const values: unknown[] = [id, now];
    let idx = 3;

    if (updates.title !== undefined) {
      sets.push(`title = $${idx++}`);
      values.push(updates.title);
    }
    if (updates.raw_description !== undefined) {
      sets.push(`raw_description = $${idx++}`);
      values.push(updates.raw_description);
    }
    if (updates.structured_profile !== undefined) {
      sets.push(`structured_profile = $${idx++}`);
      values.push(JSON.stringify(updates.structured_profile));
    }
    if (updates.scoring_config !== undefined) {
      sets.push(`scoring_config = $${idx++}`);
      values.push(JSON.stringify(updates.scoring_config));
    }

    if (sets.length === 0) return getJob(id);

    sets.push('updated_at = $2');
    const query = `UPDATE jobs SET ${sets.join(', ')} WHERE id = $1 RETURNING *`;
    const res = await pool.query<JobRecord>(query, values);
    return res.rows[0] || null;
  }

  const existing = memoryDb.jobs.get(id);
  if (!existing) return null;
  const updated: JobRecord = {
    ...existing,
    ...updates,
    updated_at: now,
  };
  memoryDb.jobs.set(id, updated);
  persistMemoryDb();
  return updated;
}

export async function deleteJob(id: string): Promise<boolean> {
  const pool = await getActivePool();
  if (pool) {
    const res = await pool.query('DELETE FROM jobs WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }
  // Delete cascading in memory
  const existed = memoryDb.jobs.delete(id);
  memoryDb.jobPreselections.delete(id);
  for (const [docId, doc] of memoryDb.documents.entries()) {
    if (doc.job_id === id) memoryDb.documents.delete(docId);
  }
  for (const [anaId, ana] of memoryDb.candidateAnalyses.entries()) {
    if (ana.job_id === id) memoryDb.candidateAnalyses.delete(anaId);
  }
  for (const [runId, run] of memoryDb.analysisRuns.entries()) {
    if (run.job_id === id) memoryDb.analysisRuns.delete(runId);
  }
  for (const [audId, aud] of memoryDb.audioInterviews.entries()) {
    if (aud.job_id === id) memoryDb.audioInterviews.delete(audId);
  }
  persistMemoryDb();
  return existed;
}

// -------------------------------------------------------------
// PRESELECTION REPOSITORY
// -------------------------------------------------------------
export async function getJobPreselection(jobId: string): Promise<VersionedJobPreselection | null> {
  const pool = await getActivePool();
  if (pool) {
    const res = await pool.query<VersionedJobPreselection>(
      'SELECT version, data FROM public.job_preselections WHERE job_id = $1',
      [jobId],
    );
    return res.rows[0] ?? null;
  }

  syncFromDisk();
  const state = memoryDb.jobPreselections.get(jobId);
  return state ? structuredClone(state) : null;
}

export async function saveJobPreselection(
  jobId: string,
  expectedVersion: number,
  data: PreselectionData,
): Promise<VersionedJobPreselection | null> {
  const pool = await getActivePool();
  if (pool) {
    if (expectedVersion === 0) {
      return withLockedJob(pool, jobId, async (client) => {
        const res = await client.query<VersionedJobPreselection>(
          `INSERT INTO public.job_preselections (job_id, data) VALUES ($1, $2)
           ON CONFLICT (job_id) DO NOTHING RETURNING version, data`,
          [jobId, JSON.stringify(data)],
        );
        return res.rows[0] ?? null;
      });
    }

    const res = await pool.query<VersionedJobPreselection>(
      `UPDATE public.job_preselections
       SET version = version + 1, data = $3, updated_at = now()
       WHERE job_id = $1 AND version = $2 RETURNING version, data`,
      [jobId, expectedVersion, JSON.stringify(data)],
    );
    return res.rows[0] ?? null;
  }

  syncFromDisk();
  const current = memoryDb.jobPreselections.get(jobId);
  if (!memoryDb.jobs.has(jobId) || (current?.version ?? 0) !== expectedVersion) return null;

  const state = { version: expectedVersion + 1, data };
  commitLocalPreselection(jobId, state);
  return structuredClone(state);
}

async function withLockedJob<T>(
  pool: Pool,
  jobId: string,
  operation: (client: PoolClient) => Promise<T>,
): Promise<T | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize document registration and attachment with the job's cascade deletion.
    const job = await client.query(
      'SELECT id FROM public.jobs WHERE id = $1 FOR NO KEY UPDATE',
      [jobId],
    );
    const result = job.rows.length ? await operation(client) : null;
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

function commitLocalPreselection(
  jobId: string,
  state: VersionedJobPreselection,
  newDocument?: DocumentRecord,
): void {
  const previous = memoryDb.jobPreselections.get(jobId);
  memoryDb.jobPreselections.set(jobId, structuredClone(state));
  if (newDocument) memoryDb.documents.set(newDocument.id, newDocument);

  try {
    persistMemoryDb(true);
  } catch (error) {
    if (previous) memoryDb.jobPreselections.set(jobId, previous);
    else memoryDb.jobPreselections.delete(jobId);
    if (newDocument) memoryDb.documents.delete(newDocument.id);
    throw error;
  }
}

// -------------------------------------------------------------
// DOCUMENTS REPOSITORY
// -------------------------------------------------------------
export interface CreateDocumentInput {
  job_id: string;
  original_filename: string;
  normalized_filename?: string | null;
  blob_path: string;
  mime_type: string;
  file_size: number;
  sha256: string;
  status?: DocumentStatus;
}

function buildDocument(params: CreateDocumentInput): DocumentRecord {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    job_id: params.job_id,
    original_filename: params.original_filename,
    normalized_filename: params.normalized_filename || null,
    blob_path: params.blob_path,
    mime_type: params.mime_type,
    file_size: params.file_size,
    sha256: params.sha256,
    status: params.status ?? 'uploaded',
    error: null,
    retry_count: 0,
    created_at: now,
    updated_at: now,
  };
}

async function insertDocument(client: Pool | PoolClient, record: DocumentRecord): Promise<DocumentRecord> {
  const res = await client.query<DocumentRecord>(
    `INSERT INTO public.documents (
      id, job_id, original_filename, normalized_filename, blob_path,
      mime_type, file_size, sha256, status, error, retry_count,
      created_at, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL, 0, $10, $11)
    RETURNING *`,
    [
      record.id, record.job_id, record.original_filename, record.normalized_filename, record.blob_path,
      record.mime_type, record.file_size, record.sha256, record.status, record.created_at, record.updated_at,
    ],
  );
  return normalizeDocumentRow(res.rows[0]);
}

export async function createDocument(params: CreateDocumentInput): Promise<DocumentRecord> {
  const pool = await getActivePool();
  const record = buildDocument(params);
  if (pool) return insertDocument(pool, record);

  memoryDb.documents.set(record.id, record);
  persistMemoryDb();
  return record;
}

export async function registerJobDocument(
  input: Omit<CreateDocumentInput, 'status'>,
): Promise<{ document: DocumentRecord; isDuplicate: boolean } | null> {
  const pool = await getActivePool();
  const sha256 = input.sha256.toLowerCase();
  if (pool) {
    return withLockedJob(pool, input.job_id, async (client) => {
      const existing = await client.query(
        'SELECT id FROM public.documents WHERE job_id = $1 AND lower(sha256) = $2 LIMIT 1',
        [input.job_id, sha256],
      );
      const isDuplicate = existing.rows.length > 0;
      const record = buildDocument({ ...input, sha256, status: isDuplicate ? 'duplicate' : 'uploaded' });
      return { document: await insertDocument(client, record), isDuplicate };
    });
  }

  syncFromDisk();
  if (!memoryDb.jobs.has(input.job_id)) return null;
  const isDuplicate = Array.from(memoryDb.documents.values()).some(
    (doc) => doc.job_id === input.job_id && doc.sha256.toLowerCase() === sha256,
  );
  const record = buildDocument({ ...input, sha256, status: isDuplicate ? 'duplicate' : 'uploaded' });
  memoryDb.documents.set(record.id, record);
  persistMemoryDb();
  return { document: record, isDuplicate };
}

export type PreselectionDocumentInput =
  | Omit<CreateDocumentInput, 'job_id' | 'status'>
  | { documentId: string };

export type AttachPreselectionResult =
  | { status: 'attached'; document: DocumentRecord; state: VersionedJobPreselection; createdDocument: boolean }
  | { status: 'job_not_found' | 'applicant_not_found' | 'not_selected' | 'already_linked' | 'document_not_found' | 'document_linked' };

export async function attachPreselectionDocument(
  jobId: string,
  applicantId: string,
  input: PreselectionDocumentInput,
): Promise<AttachPreselectionResult> {
  const pool = await getActivePool();
  if (pool) {
    const result = await withLockedJob(pool, jobId, async (client): Promise<AttachPreselectionResult> => {
      const current = await client.query<VersionedJobPreselection>(
        'SELECT version, data FROM public.job_preselections WHERE job_id = $1 FOR UPDATE',
        [jobId],
      );
      const state = current.rows[0];
      const applicant = state?.data.applicants.find(({ id }) => id === applicantId);
      if (!applicant) return { status: 'applicant_not_found' };
      if (!state.data.selectedIds.includes(applicantId)) return { status: 'not_selected' };

      const selectableId = 'documentId' in input ? input.documentId : null;
      const inputHash = 'sha256' in input ? input.sha256.toLowerCase() : null;
      const matching = await client.query<DocumentRecord>(
        `SELECT * FROM public.documents WHERE job_id = $1 AND (
           lower(sha256) = COALESCE($2, (
             SELECT lower(sha256) FROM public.documents WHERE job_id = $1 AND id = $3
           )) OR id = $4
         ) ORDER BY created_at, id`,
        [jobId, inputHash, selectableId, applicant.documentId],
      );
      const attachment = planPreselectionAttachment(
        jobId, state, applicantId, applicant.documentId, input, matching.rows.map(normalizeDocumentRow),
      );
      if (attachment.status !== 'attached' || attachment.state.version === state.version) return attachment;

      const document = attachment.createdDocument
        ? await insertDocument(client, attachment.document)
        : attachment.document;
      await client.query(
        `UPDATE public.job_preselections SET version = $2, data = $3, updated_at = now() WHERE job_id = $1`,
        [jobId, attachment.state.version, JSON.stringify(attachment.state.data)],
      );
      return { ...attachment, document };
    });
    return result ?? { status: 'job_not_found' };
  }

  syncFromDisk();
  if (!memoryDb.jobs.has(jobId)) return { status: 'job_not_found' };
  const state = memoryDb.jobPreselections.get(jobId);
  const applicant = state?.data.applicants.find(({ id }) => id === applicantId);
  if (!state || !applicant) return { status: 'applicant_not_found' };
  if (!state.data.selectedIds.includes(applicantId)) return { status: 'not_selected' };

  const matching = Array.from(memoryDb.documents.values()).filter((doc) => doc.job_id === jobId);
  const attachment = planPreselectionAttachment(jobId, state, applicantId, applicant.documentId, input, matching);
  if (attachment.status === 'attached' && attachment.state.version !== state.version) {
    commitLocalPreselection(jobId, attachment.state, attachment.createdDocument ? attachment.document : undefined);
  }
  return structuredClone(attachment);
}

function planPreselectionAttachment(
  jobId: string,
  state: VersionedJobPreselection,
  applicantId: string,
  currentDocumentId: string | null,
  input: PreselectionDocumentInput,
  documents: DocumentRecord[],
): AttachPreselectionResult {
  const existingSelection = 'documentId' in input;
  const currentDocument = documents.find(({ id }) => id === currentDocumentId);
  if (currentDocumentId) {
    const isRetry = currentDocument && (existingSelection
      ? currentDocument.id === input.documentId
      : currentDocument.sha256.toLowerCase() === input.sha256.toLowerCase());
    return isRetry
      ? { status: 'attached', document: currentDocument, state, createdDocument: false }
      : { status: 'already_linked' };
  }

  const existing = existingSelection
    ? documents.find(({ id, status }) => id === input.documentId && status !== 'duplicate')
    : documents.find((doc) => doc.sha256.toLowerCase() === input.sha256.toLowerCase() && doc.status !== 'duplicate');
  const document = existing ?? (existingSelection
    ? null
    : buildDocument({ ...input, job_id: jobId, sha256: input.sha256.toLowerCase() }));
  if (!document) return { status: 'document_not_found' };

  const sha256 = document.sha256.toLowerCase();
  const sameFileIds = new Set(documents.filter((doc) => doc.sha256.toLowerCase() === sha256).map(({ id }) => id));
  if (state.data.applicants.some(({ documentId }) => documentId && sameFileIds.has(documentId))) {
    return { status: 'document_linked' };
  }

  return {
    status: 'attached',
    document,
    createdDocument: !existing,
    state: {
      version: state.version + 1,
      data: {
        ...state.data,
        applicants: state.data.applicants.map((applicant) => applicant.id === applicantId
          ? { ...applicant, documentId: document.id }
          : applicant),
      },
    },
  };
}

export async function findDocumentBySha(
  jobId: string,
  sha256: string
): Promise<DocumentRecord | null> {
  const pool = await getActivePool();
  if (pool) {
    const res = await pool.query<DocumentRecord>(
      'SELECT * FROM documents WHERE job_id = $1 AND sha256 = $2 LIMIT 1',
      [jobId, sha256]
    );
    return res.rows[0] ? normalizeDocumentRow(res.rows[0]) : null;
  }
  for (const doc of memoryDb.documents.values()) {
    if (doc.job_id === jobId && doc.sha256 === sha256) {
      return doc;
    }
  }
  return null;
}

export async function listDocumentsByJob(jobId: string): Promise<DocumentRecord[]> {
  const pool = await getActivePool();
  if (pool) {
    const res = await pool.query<DocumentRecord>(
      'SELECT * FROM documents WHERE job_id = $1 ORDER BY created_at ASC',
      [jobId]
    );
    return res.rows.map(normalizeDocumentRow);
  }
  return Array.from(memoryDb.documents.values())
    .filter((d) => d.job_id === jobId)
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
}

export async function getDocument(id: string): Promise<DocumentRecord | null> {
  const pool = await getActivePool();
  if (pool) {
    const res = await pool.query<DocumentRecord>(
      'SELECT * FROM documents WHERE id = $1',
      [id]
    );
    return res.rows[0] ? normalizeDocumentRow(res.rows[0]) : null;
  }
  return memoryDb.documents.get(id) || null;
}

export async function updateDocument(
  id: string,
  updates: Partial<Omit<DocumentRecord, 'id' | 'job_id' | 'created_at'>>
): Promise<DocumentRecord | null> {
  const pool = await getActivePool();
  const now = new Date().toISOString();

  if (pool) {
    const sets: string[] = [];
    const values: unknown[] = [id, now];
    let idx = 3;

    if (updates.status !== undefined) {
      sets.push(`status = $${idx++}`);
      values.push(updates.status);
    }
    if (updates.error !== undefined) {
      sets.push(`error = $${idx++}`);
      values.push(updates.error);
    }
    if (updates.retry_count !== undefined) {
      sets.push(`retry_count = $${idx++}`);
      values.push(updates.retry_count);
    }
    if (updates.normalized_filename !== undefined) {
      sets.push(`normalized_filename = $${idx++}`);
      values.push(updates.normalized_filename);
    }

    if (sets.length === 0) return getDocument(id);

    sets.push('updated_at = $2');
    const query = `UPDATE documents SET ${sets.join(', ')} WHERE id = $1 RETURNING *`;
    const res = await pool.query<DocumentRecord>(query, values);
    return res.rows[0] ? normalizeDocumentRow(res.rows[0]) : null;
  }

  const existing = memoryDb.documents.get(id);
  if (!existing) return null;
  const updated: DocumentRecord = {
    ...existing,
    ...updates,
    updated_at: now,
  };
  memoryDb.documents.set(id, updated);
  persistMemoryDb();
  return updated;
}

// -------------------------------------------------------------
// CANDIDATE ANALYSES REPOSITORY
// -------------------------------------------------------------
export async function upsertCandidateAnalysis(params: {
  document_id: string;
  job_id: string;
  candidate_profile: CandidateAnalysisRecord['candidate_profile'];
  criterion_evaluation: CandidateAnalysisRecord['criterion_evaluation'];
  score: number;
  must_have_coverage: number;
  relevant_experience: number;
  stability_score?: number;
  stability_level?: string;
  stability_analysis?: CandidateAnalysisRecord['stability_analysis'];
  rank?: number | null;
  reason_for_rank?: string | null;
  model_used: string;
  prompt_version: string;
  scoring_version: string;
}): Promise<CandidateAnalysisRecord> {
  const pool = await getActivePool();
  const id = randomUUID();
  const now = new Date().toISOString();

  if (pool) {
    const res = await pool.query<CandidateAnalysisRecord>(
      `INSERT INTO candidate_analyses (
        id, document_id, job_id, candidate_profile, criterion_evaluation,
        score, must_have_coverage, relevant_experience,
        stability_score, stability_level, stability_analysis,
        rank, reason_for_rank,
        model_used, prompt_version, scoring_version, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
      ON CONFLICT (document_id, job_id, prompt_version)
      DO UPDATE SET
        candidate_profile = EXCLUDED.candidate_profile,
        criterion_evaluation = EXCLUDED.criterion_evaluation,
        score = EXCLUDED.score,
        must_have_coverage = EXCLUDED.must_have_coverage,
        relevant_experience = EXCLUDED.relevant_experience,
        stability_score = COALESCE(EXCLUDED.stability_score, candidate_analyses.stability_score),
        stability_level = COALESCE(EXCLUDED.stability_level, candidate_analyses.stability_level),
        stability_analysis = COALESCE(EXCLUDED.stability_analysis, candidate_analyses.stability_analysis),
        rank = COALESCE(EXCLUDED.rank, candidate_analyses.rank),
        reason_for_rank = COALESCE(EXCLUDED.reason_for_rank, candidate_analyses.reason_for_rank),
        model_used = EXCLUDED.model_used,
        scoring_version = EXCLUDED.scoring_version,
        updated_at = EXCLUDED.updated_at
      RETURNING *`,
      [
        id,
        params.document_id,
        params.job_id,
        JSON.stringify(params.candidate_profile),
        JSON.stringify(params.criterion_evaluation),
        params.score,
        params.must_have_coverage,
        params.relevant_experience,
        params.stability_score ?? null,
        params.stability_level ?? null,
        params.stability_analysis ? JSON.stringify(params.stability_analysis) : null,
        params.rank ?? null,
        params.reason_for_rank ?? null,
        params.model_used,
        params.prompt_version,
        params.scoring_version,
        now,
        now,
      ]
    );
    return normalizeCandidateAnalysisRow(res.rows[0]);
  }

  // Memory fallback
  for (const existing of memoryDb.candidateAnalyses.values()) {
    if (
      existing.document_id === params.document_id &&
      existing.job_id === params.job_id &&
      existing.prompt_version === params.prompt_version
    ) {
      const updated: CandidateAnalysisRecord = {
        ...existing,
        candidate_profile: params.candidate_profile,
        criterion_evaluation: params.criterion_evaluation,
        score: params.score,
        must_have_coverage: params.must_have_coverage,
        relevant_experience: params.relevant_experience,
        stability_score: params.stability_score ?? existing.stability_score,
        stability_level: params.stability_level ?? existing.stability_level,
        stability_analysis: params.stability_analysis ?? existing.stability_analysis,
        rank: params.rank ?? existing.rank,
        reason_for_rank: params.reason_for_rank ?? existing.reason_for_rank,
        model_used: params.model_used,
        scoring_version: params.scoring_version,
        updated_at: now,
      };
      memoryDb.candidateAnalyses.set(existing.id, updated);
      persistMemoryDb();
      return updated;
    }
  }

  const record: CandidateAnalysisRecord = {
    id,
    document_id: params.document_id,
    job_id: params.job_id,
    candidate_profile: params.candidate_profile,
    criterion_evaluation: params.criterion_evaluation,
    score: params.score,
    must_have_coverage: params.must_have_coverage,
    relevant_experience: params.relevant_experience,
    stability_score: params.stability_score,
    stability_level: params.stability_level,
    stability_analysis: params.stability_analysis,
    rank: params.rank ?? null,
    reason_for_rank: params.reason_for_rank ?? null,
    model_used: params.model_used,
    prompt_version: params.prompt_version,
    scoring_version: params.scoring_version,
    created_at: now,
    updated_at: now,
  };
  memoryDb.candidateAnalyses.set(id, record);
  persistMemoryDb();
  return record;
}

export async function findAnalysis(
  documentId: string,
  jobId: string,
  promptVersion: string
): Promise<CandidateAnalysisRecord | null> {
  const pool = await getActivePool();
  if (pool) {
    const res = await pool.query<CandidateAnalysisRecord>(
      'SELECT * FROM candidate_analyses WHERE document_id = $1 AND job_id = $2 AND prompt_version = $3 LIMIT 1',
      [documentId, jobId, promptVersion]
    );
    return res.rows[0] ? normalizeCandidateAnalysisRow(res.rows[0]) : null;
  }

  for (const item of memoryDb.candidateAnalyses.values()) {
    if (
      item.document_id === documentId &&
      item.job_id === jobId &&
      item.prompt_version === promptVersion
    ) {
      return item;
    }
  }
  return null;
}

export async function getCandidateAnalysis(id: string): Promise<CandidateAnalysisRecord | null> {
  const pool = await getActivePool();
  if (pool) {
    const res = await pool.query<CandidateAnalysisRecord>(
      'SELECT * FROM candidate_analyses WHERE id = $1 LIMIT 1',
      [id]
    );
    const row = res.rows[0];
    if (!row) return null;
    return normalizeCandidateAnalysisRow(row);
  }
  const item = memoryDb.candidateAnalyses.get(id);
  if (!item) return null;
  return {
    ...item,
    interview_guide: item.interview_guide || item.criterion_evaluation?.interviewGuide || null,
  };
}

export async function saveCandidateInterviewGuide(
  analysisId: string,
  guide: CandidateInterviewGuide
): Promise<CandidateAnalysisRecord | null> {
  const existing = await getCandidateAnalysis(analysisId);
  if (!existing) return null;

  const updatedEvaluation = {
    ...existing.criterion_evaluation,
    interviewGuide: guide,
  };

  const pool = await getActivePool();
  if (pool) {
    const res = await pool.query<CandidateAnalysisRecord>(
      'UPDATE candidate_analyses SET criterion_evaluation = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
      [JSON.stringify(updatedEvaluation), analysisId]
    );
    const row = res.rows[0];
    return row ? { ...normalizeCandidateAnalysisRow(row), interview_guide: guide } : null;
  }

  const memItem = memoryDb.candidateAnalyses.get(analysisId);
  if (!memItem) return null;
  const updated: CandidateAnalysisRecord = {
    ...memItem,
    criterion_evaluation: updatedEvaluation,
    interview_guide: guide,
    updated_at: new Date().toISOString(),
  };
  memoryDb.candidateAnalyses.set(analysisId, updated);
  persistMemoryDb();
  return updated;
}

export async function listAnalysesByJob(jobId: string): Promise<CandidateAnalysisRecord[]> {
  const pool = await getActivePool();
  if (pool) {
    const res = await pool.query<CandidateAnalysisRecord>(
      'SELECT * FROM candidate_analyses WHERE job_id = $1 ORDER BY rank ASC NULLS LAST, score DESC',
      [jobId]
    );
    return res.rows.map(normalizeCandidateAnalysisRow);
  }
  return Array.from(memoryDb.candidateAnalyses.values())
    .filter((a) => a.job_id === jobId)
    .map((a) => ({
      ...a,
      score: toFiniteNumber(a.score, 0),
      must_have_coverage: toFiniteNumber(a.must_have_coverage, 0),
      relevant_experience: toFiniteNumber(a.relevant_experience, 0),
      interview_guide: a.interview_guide || a.criterion_evaluation?.interviewGuide || null,
    }))
    .sort((a, b) => {
      const aHasRank = a.rank !== null && a.rank !== undefined;
      const bHasRank = b.rank !== null && b.rank !== undefined;
      if (aHasRank && bHasRank) return (a.rank as number) - (b.rank as number);
      if (aHasRank !== bHasRank) return aHasRank ? -1 : 1;
      return b.score - a.score;
    });
}

export async function updateAnalysisRankings(
  updates: Array<{
    id: string;
    rank: number;
    reason_for_rank: string;
    score?: number;
    must_have_coverage?: number;
    relevant_experience?: number;
    stability_score?: number;
    stability_level?: string;
    stability_analysis?: CandidateAnalysisRecord['stability_analysis'];
  }>
): Promise<void> {
  const pool = await getActivePool();
  if (pool) {
    for (const item of updates) {
      if (item.score !== undefined) {
        await pool.query(
          `UPDATE candidate_analyses SET
            rank = $1,
            reason_for_rank = $2,
            score = $3,
            must_have_coverage = $4,
            relevant_experience = $5,
            stability_score = COALESCE($6, stability_score),
            stability_level = COALESCE($7, stability_level),
            stability_analysis = COALESCE($8, stability_analysis),
            updated_at = NOW()
          WHERE id = $9`,
          [
            item.rank,
            item.reason_for_rank,
            item.score,
            item.must_have_coverage ?? 0,
            item.relevant_experience ?? 0,
            item.stability_score ?? null,
            item.stability_level ?? null,
            item.stability_analysis ? JSON.stringify(item.stability_analysis) : null,
            item.id,
          ]
        );
      } else {
        await pool.query(
          'UPDATE candidate_analyses SET rank = $1, reason_for_rank = $2, updated_at = NOW() WHERE id = $3',
          [item.rank, item.reason_for_rank, item.id]
        );
      }
    }
    return;
  }

  for (const item of updates) {
    const existing = memoryDb.candidateAnalyses.get(item.id);
    if (existing) {
      existing.rank = item.rank;
      existing.reason_for_rank = item.reason_for_rank;
      if (item.score !== undefined) {
        existing.score = item.score;
        if (item.must_have_coverage !== undefined) existing.must_have_coverage = item.must_have_coverage;
        if (item.relevant_experience !== undefined) existing.relevant_experience = item.relevant_experience;
        if (item.stability_score !== undefined) existing.stability_score = item.stability_score;
        if (item.stability_level !== undefined) existing.stability_level = item.stability_level;
        if (item.stability_analysis !== undefined) existing.stability_analysis = item.stability_analysis;
      }
      existing.updated_at = new Date().toISOString();
    }
  }
  persistMemoryDb();
}

// -------------------------------------------------------------
// ANALYSIS RUNS REPOSITORY
// -------------------------------------------------------------
export async function createAnalysisRun(
  jobId: string,
  totalDocuments: number,
  documentIds?: readonly string[],
): Promise<AnalysisRunRecord> {
  const pool = await getActivePool();
  const id = randomUUID();
  const now = new Date().toISOString();
  const scope = documentIds === undefined ? null : [...documentIds];

  if (pool) {
    const res = await pool.query<AnalysisRunRecord>(
      `INSERT INTO analysis_runs (
        id, job_id, status, total_documents, processed_documents, failed_documents, started_at, document_ids
      ) VALUES ($1, $2, 'processing', $3, 0, 0, $4, $5)
      RETURNING *`,
      [id, jobId, totalDocuments, now, scope]
    );
    return normalizeAnalysisRunRow(res.rows[0]);
  }

  const record: AnalysisRunRecord = {
    id,
    job_id: jobId,
    status: 'processing',
    total_documents: totalDocuments,
    document_ids: scope,
    processed_documents: 0,
    failed_documents: 0,
    started_at: now,
    completed_at: null,
    error: null,
  };
  memoryDb.analysisRuns.set(id, record);
  persistMemoryDb();
  return record;
}

export async function updateAnalysisRun(
  id: string,
  updates: Partial<Omit<AnalysisRunRecord, 'id' | 'job_id' | 'started_at' | 'document_ids'>>
): Promise<AnalysisRunRecord | null> {
  const pool = await getActivePool();

  if (pool) {
    const sets: string[] = [];
    const values: unknown[] = [id];
    let idx = 2;

    if (updates.status !== undefined) {
      sets.push(`status = $${idx++}`);
      values.push(updates.status);
    }
    if (updates.processed_documents !== undefined) {
      sets.push(`processed_documents = $${idx++}`);
      values.push(updates.processed_documents);
    }
    if (updates.failed_documents !== undefined) {
      sets.push(`failed_documents = $${idx++}`);
      values.push(updates.failed_documents);
    }
    if (updates.completed_at !== undefined) {
      sets.push(`completed_at = $${idx++}`);
      values.push(updates.completed_at);
    }
    if (updates.error !== undefined) {
      sets.push(`error = $${idx++}`);
      values.push(updates.error);
    }

    if (sets.length === 0) {
      const res = await pool.query<AnalysisRunRecord>(
        'SELECT * FROM analysis_runs WHERE id = $1',
        [id]
      );
      return res.rows[0] ? normalizeAnalysisRunRow(res.rows[0]) : null;
    }

    const query = `UPDATE analysis_runs SET ${sets.join(', ')} WHERE id = $1 RETURNING *`;
    const res = await pool.query<AnalysisRunRecord>(query, values);
    return res.rows[0] ? normalizeAnalysisRunRow(res.rows[0]) : null;
  }

  const existing = memoryDb.analysisRuns.get(id);
  if (!existing) return null;
  const updated: AnalysisRunRecord = {
    ...existing,
    ...updates,
  };
  memoryDb.analysisRuns.set(id, updated);
  persistMemoryDb();
  return updated;
}

export async function getLatestAnalysisRun(jobId: string): Promise<AnalysisRunRecord | null> {
  const pool = await getActivePool();
  if (pool) {
    const res = await pool.query<AnalysisRunRecord>(
      'SELECT * FROM analysis_runs WHERE job_id = $1 ORDER BY started_at DESC LIMIT 1',
      [jobId]
    );
    return res.rows[0] ? normalizeAnalysisRunRow(res.rows[0]) : null;
  }

  const runs = Array.from(memoryDb.analysisRuns.values())
    .filter((r) => r.job_id === jobId)
    .sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime());
  return runs[0] || null;
}

// ==========================================
// AUDIO INTERVIEWS CRUD
// ==========================================

export async function createAudioInterview(
  data: Omit<AudioInterviewRecord, 'id' | 'created_at' | 'updated_at'>
): Promise<AudioInterviewRecord> {
  const id = randomUUID();
  const now = new Date().toISOString();
  const record: AudioInterviewRecord = {
    ...data,
    id,
    created_at: now,
    updated_at: now,
  };

  const pool = await getActivePool();
  if (pool) {
    await pool.query(
        `INSERT INTO audio_interviews (
          id, job_id, original_filename, blob_path, mime_type, file_size, duration_seconds,
          status, error, candidate_name, evaluator_name, evaluation_date, transcription,
          pauta_text, interview_score, competencies, guia_observacion, resumen_ejecutivo, recomendacion, rank,
          candidate_analysis_id, match_method,
          created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24
        )`,
        [
          record.id,
          record.job_id,
          record.original_filename,
          record.blob_path,
          record.mime_type,
          record.file_size,
          record.duration_seconds ?? null,
          record.status,
          record.error || null,
          record.candidate_name || null,
          record.evaluator_name || null,
          record.evaluation_date || null,
          record.transcription || null,
          record.pauta_text || null,
          record.interview_score ?? null,
          JSON.stringify(record.competencies || []),
          JSON.stringify(record.guia_observacion || null),
          record.resumen_ejecutivo || null,
          record.recomendacion || null,
          record.rank ?? null,
          record.candidate_analysis_id ?? null,
          record.match_method ?? null,
          record.created_at,
          record.updated_at,
        ]
    );
    return record;
  }

  memoryDb.audioInterviews.set(id, record);
  persistMemoryDb();
  return record;
}

export async function getAudioInterview(id: string): Promise<AudioInterviewRecord | null> {
  const pool = await getActivePool();
  if (pool) {
    const res = await pool.query('SELECT * FROM audio_interviews WHERE id = $1', [id]);
    return res.rows[0] ? normalizeAudioInterviewRow(res.rows[0]) : null;
  }

  return memoryDb.audioInterviews.get(id) || null;
}

export async function listAudioInterviewsByJob(jobId: string): Promise<AudioInterviewRecord[]> {
  const pool = await getActivePool();
  if (pool) {
    const res = await pool.query(
      'SELECT * FROM audio_interviews WHERE job_id = $1 ORDER BY COALESCE(interview_score, -1) DESC, created_at ASC',
      [jobId]
    );
    return res.rows.map(normalizeAudioInterviewRow);
  }

  const items = Array.from(memoryDb.audioInterviews.values()).filter((a) => a.job_id === jobId);
  return items.sort((a, b) => {
    const scoreA = a.interview_score ?? -1;
    const scoreB = b.interview_score ?? -1;
    if (scoreB !== scoreA) return scoreB - scoreA;
    return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
  });
}

export async function updateAudioInterview(
  id: string,
  updates: Partial<AudioInterviewRecord>,
): Promise<AudioInterviewRecord | null> {
  const pool = await getActivePool();
  const now = new Date().toISOString();
  const analysisMatch = updates.status === 'completed' && updates.match_method === 'auto';
  if (pool) {
    const columns = [
      'status', 'error', 'candidate_name', 'evaluator_name', 'evaluation_date', 'transcription',
      'pauta_text', 'interview_score', 'competencies', 'guia_observacion', 'resumen_ejecutivo',
      'recomendacion', 'rank', 'candidate_analysis_id', 'match_method',
    ] as const;
    const values: unknown[] = [id, now];
    const sets = ['updated_at = $2'];
    for (const column of columns) {
      const value = updates[column];
      if (value === undefined) continue;
      values.push(column === 'competencies' || column === 'guia_observacion' ? JSON.stringify(value) : value);
      const parameter = `$${values.length}`;
      if (analysisMatch && (column === 'candidate_analysis_id' || column === 'match_method')) {
        sets.push(`${column} = CASE WHEN match_method = 'manual' THEN ${column} ELSE ${parameter} END`);
      } else {
        sets.push(`${column} = ${parameter}`);
      }
    }
    const res = await pool.query(
      `UPDATE audio_interviews SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
      values,
    );
    return res.rows[0] ? normalizeAudioInterviewRow(res.rows[0]) : null;
  }

  const existing = memoryDb.audioInterviews.get(id);
  if (!existing) return null;
  const updated = { ...existing, ...updates, updated_at: now };
  if (analysisMatch && existing.match_method === 'manual') {
    updated.match_method = existing.match_method;
    updated.candidate_analysis_id = existing.candidate_analysis_id;
  }
  memoryDb.audioInterviews.set(id, updated);
  persistMemoryDb();
  return updated;
}

export async function deleteAudioInterview(id: string): Promise<boolean> {
  const pool = await getActivePool();
  if (pool) {
    const res = await pool.query('DELETE FROM audio_interviews WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }

  const existed = memoryDb.audioInterviews.delete(id);
  persistMemoryDb();
  return existed;
}

