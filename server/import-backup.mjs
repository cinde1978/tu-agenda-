/**
 * Importa una copia JSON local a PostgreSQL sin sobrescribir registros existentes.
 * Uso: node server/import-backup.mjs /ruta/respaldo.json
 * Simulación (por defecto): no escribe.
 * Importación real: node server/import-backup.mjs /ruta/respaldo.json --apply
 */
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const filePath = process.argv[2];
const apply = process.argv.includes('--apply');
if (!filePath) throw new Error('Indicá la ruta del archivo JSON de respaldo.');
if (!process.env.DATABASE_URL || !process.env.BUSINESS_ID) {
  throw new Error('Faltan DATABASE_URL o BUSINESS_ID. No se importó nada.');
}

const raw = JSON.parse(await readFile(filePath, 'utf8'));
if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
  throw new Error('El respaldo debe ser un objeto JSON.');
}
if (raw.schema && !['TuAgendaLista_Config', 'TuAgendaLista_Backup'].includes(raw.schema)) {
  throw new Error('El formato del respaldo no coincide con Tu Agenda Lista.');
}
if (!raw.business || typeof raw.business !== 'object' || Array.isArray(raw.business)) {
  throw new Error('El respaldo no contiene la configuración del negocio. Se canceló sin importar.');
}

const businessId = process.env.BUSINESS_ID;
if (raw.businessId && raw.businessId !== businessId) throw new Error('El respaldo pertenece a otro negocio. No se importó nada.');
const collections = [
  'clients', 'services', 'staff', 'appointments', 'appointmentSeries',
  'treatmentRecords', 'cashMovements', 'giftCards', 'resources',
  'professionalClients', 'professionalStaff', 'professionalAppointments', 'publicInfo',
];
const entries = [];
for (const name of collections) {
  const values = raw[name];
  if (!Array.isArray(values)) throw new Error(`Falta la sección ${name} o no es una lista. Se canceló para evitar una migración incompleta.`);
  for (const item of values) {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        typeof item.id !== 'string' || !item.id || item.id.includes('/')) {
      throw new Error(`Hay un registro sin ID válido en ${name}. Se canceló sin importar.`);
    }
    entries.push({ collection: name, id: item.id, data: { ...item, id: item.id } });
  }
}
if (raw.business && typeof raw.business === 'object' && !Array.isArray(raw.business)) {
  entries.push({
    collection: 'businesses',
    id: businessId,
    data: { ...raw.business, id: businessId, ownerId: raw.business.ownerId || '' },
  });
}

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'disable' ? false : { rejectUnauthorized: true },
  max: 1,
  connectionTimeoutMillis: 5000,
});

try {
  const counts = Object.fromEntries(collections.map(name => [name, 0]));
  counts.businesses = 0;
  for (const entry of entries) counts[entry.collection]++;
  console.log(apply ? 'MODO IMPORTACIÓN' : 'SIMULACIÓN — no se modifica la base');
  for (const [name, count] of Object.entries(counts)) console.log(`${name}: ${count}`);
  console.log(`Total de registros detectados: ${entries.length}`);
  if (!apply) {
    console.log('Para ejecutar, revisá el resumen y repetí agregando --apply.');
    process.exitCode = 0;
  } else {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Serializa la importación con las escrituras normales de la API y mantiene
      // el orden del cursor de auditoría para los dispositivos conectados.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [businessId]);
      let inserted = 0;
      let existing = 0;
      for (const entry of entries) {
        const result = await client.query(
          `INSERT INTO agenda_records
             (business_id, collection_name, record_id, data, revision, updated_at)
           VALUES ($1,$2,$3,$4::jsonb,1,NOW())
           ON CONFLICT (business_id, collection_name, record_id) DO NOTHING
           RETURNING record_id`,
          [businessId, entry.collection, entry.id, JSON.stringify(entry.data)]
        );
        if (result.rowCount) {
          inserted++;
          await client.query(
            `INSERT INTO agenda_audit
               (business_id, collection_name, record_id, action, actor_uid, actor_email)
             VALUES ($1,$2,$3,'create','backup-import','migration')`,
            [businessId, entry.collection, entry.id]
          );
        } else existing++;
      }
      await client.query('COMMIT');
      console.log(`Importación terminada: ${inserted} nuevos con auditoría; ${existing} ya existían y se conservaron sin cambios.`);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
} finally {
  await pool.end();
}
