const { Pool } = require('pg');
const { databaseConnectionOptions } = require('../lib/db/connection.ts');
const { readInitialSchema } = require('../lib/db/schema.ts');

async function main() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('Configura DATABASE_URL para inicializar PostgreSQL.');
  }

  const pool = new Pool(databaseConnectionOptions(connectionString));
  try {
    await pool.query(readInitialSchema());
    console.log('Tablas de la aplicación inicializadas.');
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Error al inicializar PostgreSQL:', error.code ?? error.message);
  process.exitCode = 1;
});
