import { createHash } from 'node:crypto';
import type { StructuredJobProfile } from '@/lib/db/types';

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => [key, canonicalize(item)]));
  }
  return value;
}

// Criterion IDs are stable when the recruiter edits their descriptions. Include the
// complete prompt context so an old evaluation cannot silently satisfy a new role.
export function analysisContextKey(profile: StructuredJobProfile, ignoreManagersForAnalystRoles = true): string {
  return createHash('sha256').update(JSON.stringify(canonicalize({ profile, ignoreManagersForAnalystRoles }))).digest('hex');
}
