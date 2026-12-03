import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

if (!process.env.DATABASE_URL) {
  throw new Error('Falta DATABASE_URL. No se ejecutó ninguna migración.');
}

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'disable' ? false : { rejectUnauthorized: true },
  max: 1,
  connectionTimeoutMillis: 5000,
});

try {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await pool.query(schema);
  console.log('Esquema PostgreSQL verificado/creado correctamente.');
} catch (error) {
  console.error('No se pudo inicializar el esquema:', error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
