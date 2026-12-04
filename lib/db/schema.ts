import { readFileSync } from 'node:fs';
import path from 'node:path';

export function readInitialSchema(): string {
  const migrationDirectory = path.join(process.cwd(), 'supabase/migrations');
  return [
    '20261204030845_initial_application_schema.sql',
    '20261204040548_job_preselections.sql',
    '20261204041240_analysis_run_document_ids.sql',
  ].map((file) => readFileSync(path.join(migrationDirectory, file), 'utf8')).join('\n');
}
