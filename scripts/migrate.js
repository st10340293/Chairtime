import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const SCHEMA = fileURLToPath(new URL('../db/schema.sql', import.meta.url));

const MIGRATIONS = fileURLToPath(new URL('../db/migrations/', import.meta.url));

export async function applySchema(pool) {
  await pool.query(await readFile(SCHEMA, 'utf8'));
}

/** Empty database: full schema. Existing database: idempotent upgrade files, in order. */
export async function migrate(pool) {
  const { rows } = await pool.query("select to_regclass('public.owners') as t");
  if (!rows[0].t) {
    await applySchema(pool);
    return 'Schema applied.';
  }
  const files = (await readdir(MIGRATIONS)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await pool.query(await readFile(MIGRATIONS + f, 'utf8'));
  return `Database upgraded (${files.length} migration file${files.length === 1 ? '' : 's'} checked).`;
}

// Run directly: node --env-file=.env scripts/migrate.js
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { DATABASE_URL } = process.env;
  if (!DATABASE_URL) {
    console.error('DATABASE_URL is required.');
    process.exit(1);
  }
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  try {
    console.log(await migrate(pool));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
