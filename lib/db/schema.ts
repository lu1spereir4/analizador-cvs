import { readFileSync } from 'node:fs';
import path from 'node:path';

export function readInitialSchema(): string {
  return readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20261204030845_initial_application_schema.sql'),
    'utf8',
  );
}
