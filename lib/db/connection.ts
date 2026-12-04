import type { PoolConfig } from 'pg';

export function databaseConnectionOptions(connectionString: string): PoolConfig {
  const url = new URL(connectionString);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const production = process.env.NODE_ENV === 'production';
  const ca = process.env.DATABASE_SSL_CA;

  if (production && !local) {
    for (const name of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'ssl', 'uselibpqcompat']) {
      url.searchParams.delete(name);
    }
  }

  return {
    connectionString: url.toString(),
    ssl: local ? false : { rejectUnauthorized: production, ...(ca && { ca }) },
    max: 5,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 15_000,
  };
}
