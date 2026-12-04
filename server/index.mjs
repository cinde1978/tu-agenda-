import 'dotenv/config';
import express from 'express';
import pg from 'pg';
import { initializeApp, applicationDefault, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const { Pool } = pg;
const required = ['DATABASE_URL', 'FIREBASE_PROJECT_ID', 'BUSINESS_ID', 'SOHAM_ALLOWED_EMAILS'];
for (const key of required) {
  if (!process.env[key]) throw new Error(`Falta configurar ${key}; API detenida por seguridad.`);
}

const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON
  ? JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)
  : null;
initializeApp({
  credential: serviceAccount ? cert(serviceAccount) : applicationDefault(),
  projectId: process.env.FIREBASE_PROJECT_ID,
});

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'disable' ? false : { rejectUnauthorized: true },
  max: Number(process.env.PG_POOL_MAX || 10),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

const BUSINESS_ID = process.env.BUSINESS_ID;
const ALLOWED_EMAILS = new Set(
  process.env.SOHAM_ALLOWED_EMAILS.split(',').map(v => v.trim().toLowerCase()).filter(Boolean)
);
const COLLECTIONS = new Set([
  'clients', 'services', 'staff', 'appointments', 'appointmentSeries',
  'treatmentRecords', 'cashMovements', 'giftCards', 'resources',
  'professionalClients', 'professionalStaff', 'professionalAppointments',
  'publicInfo', 'businesses'
]);

const PROFESSIONAL_EMAIL = 'soham.profesionales@gmail.com';
const ADMIN_EMAILS = new Set(['lineadesconocida317@gmail.com', 'rosariosoham@gmail.com']);
const PROFESSIONAL_READ_COLLECTIONS = new Set([
  'professionalClients', 'professionalStaff', 'professionalAppointments',
  'treatmentRecords', 'publicInfo',
]);

function isProfessional(req) {
  return req.actor?.email === PROFESSIONAL_EMAIL;
}

function isAdministrator(req) {
  return ADMIN_EMAILS.has(req.actor?.email);
}

function canReadCollection(req, collection) {
  if (isAdministrator(req)) return true;
  return isProfessional(req) && PROFESSIONAL_READ_COLLECTIONS.has(collection);
}

function requireAdministrator(req, res, next) {
  if (!isAdministrator(req)) return res.status(403).json({ error: 'Esta operación requiere una cuenta administradora.' });
  next();
}

function canWriteCollection(req, collection, action) {
  if (isAdministrator(req)) return true;
  return isProfessional(req) && collection === 'treatmentRecords' && action === 'upsert';
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '5mb' }));

async function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const match = header.match(/^Bearer (.+)$/i);
    if (!match) return res.status(401).json({ error: 'Sesión requerida.' });
    const decoded = await getAuth().verifyIdToken(match[1], true);
    const email = String(decoded.email || '').toLowerCase();
    if (!decoded.email_verified || !ALLOWED_EMAILS.has(email) || (!ADMIN_EMAILS.has(email) && email !== PROFESSIONAL_EMAIL)) {
      return res.status(403).json({ error: 'Usuario sin autorización para esta agenda.' });
    }
    req.actor = { uid: decoded.uid, email };
    next();
  } catch {
    return res.status(401).json({ error: 'La sesión venció o no es válida. Volvé a ingresar.' });
  }
}

function validCollection(value) {
  return typeof value === 'string' && COLLECTIONS.has(value);
}
function validId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 180 && !value.includes('/');
}
function validTarget(collection, id) {
  return validCollection(collection) && validId(id) && (collection !== 'businesses' || id === BUSINESS_ID);
}
function validRecordBusiness(data) {
  return !data.businessId || data.businessId === BUSINESS_ID;
}
function validRecordIdentity(collection, id, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (collection === 'businesses') return id === BUSINESS_ID && data.id === BUSINESS_ID;
  // El perfil se almacena en la clave fija "profile", pero su payload conserva
  // el ID del negocio para que la cuenta profesional pueda identificarlo.
  if (collection === 'publicInfo' && id === 'profile') {
    return (data.id === BUSINESS_ID || data.id === 'profile') && validRecordBusiness(data);
  }
  if (data.id !== undefined && data.id !== id) return false;
  return validRecordBusiness(data);
}

app.get('/api/v1/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, service: 'tu-agenda-lista-api' });
  } catch {
    res.status(503).json({ ok: false, error: 'Base de datos no disponible.' });
  }
});

app.use('/api/v1', authenticate);

// Carga inicial en una sola consulta para evitar una ráfaga de 14 peticiones desde cada dispositivo.
app.get('/api/v1/snapshot', async (_req, res) => {
  const client = await pool.connect();
  try {
    // El contenido y el cursor se leen en la misma fotografía de la base.
    // Así, la sincronización incremental puede continuar sin perder escrituras
    // realizadas mientras se descargaba la carga inicial.
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const result = await client.query(
      'SELECT collection_name, record_id, data, revision, updated_at FROM agenda_records WHERE business_id=$1 ORDER BY collection_name, record_id',
      [BUSINESS_ID]
    );
    const audit = await client.query(
      'SELECT COALESCE(MAX(id), 0) AS cursor FROM agenda_audit WHERE business_id=$1',
      [BUSINESS_ID]
    );
    const names = [...COLLECTIONS].filter(name => name !== 'businesses');
    const snapshot = Object.fromEntries(names.map(name => [name, []]));
    snapshot.businesses = [];
    // Metadatos paralelos: nunca se mezclan con los datos visibles del negocio.
    snapshot.revisions = Object.fromEntries(names.map(name => [name, {}]));
    snapshot.revisions.businesses = {};
    for (const row of result.rows) {
      snapshot.revisions[row.collection_name][row.record_id] = Number(row.revision);
      const item = { ...row.data, id: row.record_id };
      if (row.collection_name === 'businesses') snapshot.businesses.push(item);
      else if (Array.isArray(snapshot[row.collection_name])) snapshot[row.collection_name].push(item);
    }
    if (isProfessional(_req)) {
      // La cuenta profesional nunca recibe el documento privado del negocio,
      // caja, tarjetas, clientes administrativos ni turnos completos.
      const publicProfile = snapshot.publicInfo.find(item => item.id === 'profile')
        || snapshot.publicInfo[0]
        || null;
      snapshot.businesses = [];
      snapshot.business = publicProfile ? { ...publicProfile, id: BUSINESS_ID } : null;
      for (const name of ['clients', 'services', 'staff', 'appointments', 'appointmentSeries', 'cashMovements', 'giftCards', 'resources']) {
        snapshot[name] = [];
        snapshot.revisions[name] = {};
      }
      for (const name of ['businesses', 'clients', 'services', 'staff', 'appointments', 'appointmentSeries', 'cashMovements', 'giftCards', 'resources']) {
        snapshot.revisions[name] = {};
      }
    } else {
      snapshot.business = snapshot.businesses.find(item => item.id === BUSINESS_ID) || null;
    }
    snapshot.cursor = Number(audit.rows[0].cursor);
    if (!snapshot.business) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Falta la configuración principal; no se cargó una agenda incompleta.' });
    }
    await client.query('COMMIT');
    res.setHeader('Cache-Control', 'no-store');
    res.json(snapshot);
  } catch {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'No se pudo cargar la agenda completa.' });
  } finally {
    client.release();
  }
});

// Copia completa descargable por las cuentas autorizadas; no depende del proveedor.
app.get('/api/v1/backup', requireAdministrator, async (_req, res) => {
  try {
    const result = await pool.query(
      'SELECT collection_name, record_id, data FROM agenda_records WHERE business_id=$1 ORDER BY collection_name, record_id',
      [BUSINESS_ID]
    );
    const backup = {
      schema: 'TuAgendaLista_Backup', version: 1, exportedAt: new Date().toISOString(),
      businessId: BUSINESS_ID, business: null,
      clients: [], services: [], staff: [], appointments: [], appointmentSeries: [],
      treatmentRecords: [], cashMovements: [], giftCards: [], resources: [],
      professionalClients: [], professionalStaff: [], professionalAppointments: [], publicInfo: [],
    };
    for (const row of result.rows) {
      if (row.collection_name === 'businesses' && row.record_id === BUSINESS_ID) backup.business = row.data;
      else if (Array.isArray(backup[row.collection_name])) backup[row.collection_name].push({ ...row.data, id: row.record_id });
    }
    if (!backup.business) return res.status(409).json({ error: 'Falta la configuración principal; no se generó una copia incompleta.' });
    res.setHeader('Content-Disposition', 'attachment; filename="tu-agenda-lista-respaldo.json"');
    res.setHeader('Cache-Control', 'no-store');
    res.json(backup);
  } catch {
    res.status(500).json({ error: 'No se pudo generar el respaldo completo.' });
  }
});

app.get('/api/v1/collections/:collection', async (req, res) => {
  const { collection } = req.params;
  if (!validCollection(collection)) return res.status(404).json({ error: 'Colección no permitida.' });
  if (!canReadCollection(req, collection)) return res.status(403).json({ error: 'La cuenta profesional no tiene acceso a esta colección.' });
  try {
    const result = await pool.query(
      'SELECT record_id AS id, data, revision, updated_at FROM agenda_records WHERE business_id=$1 AND collection_name=$2 ORDER BY updated_at, record_id',
      [BUSINESS_ID, collection]
    );
    res.json({ items: result.rows });
  } catch {
    res.status(500).json({ error: 'No se pudieron leer los registros.' });
  }
});

app.get('/api/v1/changes', async (req, res) => {
  const after = Number(req.query.after || 0);
  if (!Number.isSafeInteger(after) || after < 0) {
    return res.status(400).json({ error: 'Cursor de sincronización no válido.' });
  }
  const client = await pool.connect();
  try {
    // Mantiene la auditoría y los registros en la misma fotografía de PostgreSQL.
    // Evita mezclar un evento leído antes con un registro modificado/borrado después.
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const audit = await client.query(
      'SELECT id, collection_name, record_id, action FROM agenda_audit WHERE business_id=$1 AND id>$2 ORDER BY id ASC LIMIT 1000',
      [BUSINESS_ID, after]
    );
    if (!audit.rowCount) {
      await client.query('COMMIT');
      return res.json({ changes: [], cursor: after });
    }
    const pageCursor = Number(audit.rows[audit.rows.length - 1].id);
    const visibleAuditRows = isProfessional(req)
      ? audit.rows.filter(row => PROFESSIONAL_READ_COLLECTIONS.has(row.collection_name))
      : audit.rows;
    // Emit only the last event for each record in this page. Otherwise a
    // create/update followed by a delete could be returned as an "upsert"
    // whose record is already gone, confusing clients applying the change feed.
    const latestEvents = [...new Map(visibleAuditRows.map(row => [
      row.collection_name + ':' + row.record_id,
      row,
    ])).values()].sort((a, b) => Number(a.id) - Number(b.id));
    const keys = latestEvents.filter(row => row.action !== 'delete');
    let current = [];
    if (keys.length) {
      const values = [BUSINESS_ID];
      const clauses = keys.map(key => {
        values.push(key.collection_name, key.record_id);
        return `(collection_name=${values.length - 1} AND record_id=${values.length})`;
      });
      const rows = await client.query(
        `SELECT collection_name, record_id AS id, data, revision, updated_at
         FROM agenda_records WHERE business_id=$1 AND (${clauses.join(' OR ')})`,
        values
      );
      current = rows.rows;
    }
    const latestByKey = new Map(current.map(row => [row.collection_name + ':' + row.id, row]));
    const changes = latestEvents.map(row => ({
      cursor: Number(row.id),
      collection: row.collection_name,
      id: row.record_id,
      deleted: row.action === 'delete',
      record: row.action === 'delete' ? null : (latestByKey.get(row.collection_name + ':' + row.record_id) || null),
    }));
    await client.query('COMMIT');
    res.json({ changes, cursor: pageCursor });
  } catch {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'No se pudieron consultar los cambios.' });
  } finally {
    client.release();
  }
});

app.post('/api/v1/batch', async (req, res) => {
  const operations = req.body?.operations;
  if (!Array.isArray(operations) || operations.length < 1 || operations.length > 400) {
    return res.status(400).json({ error: 'El lote debe contener entre 1 y 400 operaciones.' });
  }
  // Un mismo registro no puede aparecer dos veces: evita secuencias ambiguas
  // (por ejemplo, modificar y luego borrar el mismo ID) dentro de una transacción.
  const targets = new Set();
  for (const operation of operations) {
    if (!operation || !validTarget(operation.collection, operation.id)) {
      return res.status(400).json({ error: 'Hay una operación con destino no válido.' });
    }
    const targetKey = `${operation.collection}/${operation.id}`;
    if (targets.has(targetKey)) {
      return res.status(400).json({ error: 'Un mismo registro no puede repetirse dentro del mismo lote.' });
    }
    targets.add(targetKey);
    if (operation.expectedRevision !== undefined &&
        (!Number.isSafeInteger(operation.expectedRevision) || operation.expectedRevision < 0)) {
      return res.status(400).json({ error: 'La revisión esperada debe ser un entero mayor o igual a cero.' });
    }
    if (operation.action === 'upsert') {
      if (!canWriteCollection(req, operation.collection, 'upsert')) return res.status(403).json({ error: 'La cuenta profesional solo puede registrar fichas de tratamiento.' });
      if (!validRecordIdentity(operation.collection, operation.id, operation.data)) {
        return res.status(400).json({ error: 'Cada alta o modificación debe incluir un registro válido.' });
      }
    } else if (operation.action === 'delete') {
      if (!canWriteCollection(req, operation.collection, 'delete')) return res.status(403).json({ error: 'La cuenta profesional no puede eliminar registros de esta colección.' });
    } else {
      return res.status(400).json({ error: 'Tipo de operación no permitido.' });
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serializa las escrituras y permite validar revisiones antes de modificar cualquier registro.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [BUSINESS_ID]);
    const results = [];
    for (const operation of operations) {
      const current = await client.query(
        'SELECT revision FROM agenda_records WHERE business_id=$1 AND collection_name=$2 AND record_id=$3 FOR UPDATE',
        [BUSINESS_ID, operation.collection, operation.id]
      );
      const exists = current.rowCount > 0;
      if (operation.expectedRevision !== undefined) {
        const actualRevision = exists ? Number(current.rows[0].revision) : 0;
        if (actualRevision !== operation.expectedRevision) {
          const conflict = new Error('El registro cambió en otro dispositivo. Actualizá la agenda antes de volver a guardar.');
          conflict.statusCode = 409;
          throw conflict;
        }
      }

      if (operation.action === 'delete') {
        const deleted = await client.query(
          'DELETE FROM agenda_records WHERE business_id=$1 AND collection_name=$2 AND record_id=$3',
          [BUSINESS_ID, operation.collection, operation.id]
        );
        if (deleted.rowCount) {
          await client.query(
            'INSERT INTO agenda_audit (business_id, collection_name, record_id, action, actor_uid, actor_email) VALUES ($1,$2,$3,$4,$5,$6)',
            [BUSINESS_ID, operation.collection, operation.id, 'delete', req.actor.uid, req.actor.email]
          );
        }
        results.push({ id: operation.id, deleted: deleted.rowCount > 0 });
      } else {
        const saved = await client.query(
          `INSERT INTO agenda_records (business_id, collection_name, record_id, data, revision, updated_at)
           VALUES ($1,$2,$3,$4::jsonb,1,NOW())
           ON CONFLICT (business_id, collection_name, record_id)
           DO UPDATE SET data=EXCLUDED.data, revision=agenda_records.revision+1, updated_at=NOW()
           RETURNING revision, updated_at`,
          [BUSINESS_ID, operation.collection, operation.id, JSON.stringify({ ...operation.data, id: operation.id })]
        );
        await client.query(
          'INSERT INTO agenda_audit (business_id, collection_name, record_id, action, actor_uid, actor_email) VALUES ($1,$2,$3,$4,$5,$6)',
          [BUSINESS_ID, operation.collection, operation.id, exists ? 'update' : 'create', req.actor.uid, req.actor.email]
        );
        results.push({ id: operation.id, revision: saved.rows[0].revision, updatedAt: saved.rows[0].updated_at });
      }
    }
    await client.query('COMMIT');
    res.json({ results });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error?.statusCode === 409) {
      return res.status(409).json({ error: error.message });
    }
    res.status(500).json({ error: 'No se pudo completar el lote; no se aplicaron cambios parciales.' });
  } finally {
    client.release();
  }
});

app.put('/api/v1/collections/:collection/:id', async (req, res) => {
  const { collection, id } = req.params;
  if (!validTarget(collection, id)) return res.status(400).json({ error: 'Destino no válido.' });
  if (!canWriteCollection(req, collection, 'upsert')) return res.status(403).json({ error: 'La cuenta profesional solo puede registrar fichas de tratamiento.' });
  const data = req.body?.data;
  if (!validRecordIdentity(collection, id, data)) {
    return res.status(400).json({ error: 'El registro debe ser un objeto.' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // El ID de auditoría debe respetar el orden de confirmación de las escrituras.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [BUSINESS_ID]);
    const current = await client.query(
      'SELECT revision FROM agenda_records WHERE business_id=$1 AND collection_name=$2 AND record_id=$3 FOR UPDATE',
      [BUSINESS_ID, collection, id]
    );
    const expected = req.body?.expectedRevision;
    if (expected !== undefined &&
        (!Number.isSafeInteger(expected) || expected < 0)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'La revisión esperada debe ser un entero mayor o igual a cero.' });
    }
    const actualRevision = current.rowCount ? Number(current.rows[0].revision) : 0;
    if (expected !== undefined && expected !== actualRevision) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'El registro cambió en otro dispositivo. Actualizá antes de volver a guardar.' });
    }
    const exists = current.rowCount > 0;
    const saved = await client.query(
      `INSERT INTO agenda_records (business_id, collection_name, record_id, data, revision, updated_at)
       VALUES ($1,$2,$3,$4::jsonb,1,NOW())
       ON CONFLICT (business_id, collection_name, record_id)
       DO UPDATE SET data=EXCLUDED.data, revision=agenda_records.revision+1, updated_at=NOW()
       RETURNING revision, updated_at`,
      [BUSINESS_ID, collection, id, JSON.stringify({ ...data, id })]
    );
    await client.query(
      'INSERT INTO agenda_audit (business_id, collection_name, record_id, action, actor_uid, actor_email) VALUES ($1,$2,$3,$4,$5,$6)',
      [BUSINESS_ID, collection, id, exists ? 'update' : 'create', req.actor.uid, req.actor.email]
    );
    await client.query('COMMIT');
    res.json({ id, revision: saved.rows[0].revision, updatedAt: saved.rows[0].updated_at });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'No se pudo guardar el registro.' });
  } finally {
    client.release();
  }
});

app.delete('/api/v1/collections/:collection/:id', async (req, res) => {
  const { collection, id } = req.params;
  if (!validTarget(collection, id)) return res.status(400).json({ error: 'Destino no válido.' });
  if (!canWriteCollection(req, collection, 'delete')) return res.status(403).json({ error: 'La cuenta profesional no puede eliminar registros.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // El ID de auditoría debe respetar el orden de confirmación de las escrituras.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [BUSINESS_ID]);
    const expected = req.body?.expectedRevision;
    if (expected !== undefined &&
        (!Number.isSafeInteger(expected) || expected < 0)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'La revisión esperada debe ser un entero mayor o igual a cero.' });
    }
    const current = await client.query(
      'SELECT revision FROM agenda_records WHERE business_id=$1 AND collection_name=$2 AND record_id=$3 FOR UPDATE',
      [BUSINESS_ID, collection, id]
    );
    const actualRevision = current.rowCount ? Number(current.rows[0].revision) : 0;
    if (expected !== undefined && expected !== actualRevision) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'El registro cambió en otro dispositivo. Actualizá antes de eliminar.' });
    }
    const deleted = await client.query(
      'DELETE FROM agenda_records WHERE business_id=$1 AND collection_name=$2 AND record_id=$3',
      [BUSINESS_ID, collection, id]
    );
    if (deleted.rowCount) {
      await client.query(
        'INSERT INTO agenda_audit (business_id, collection_name, record_id, action, actor_uid, actor_email) VALUES ($1,$2,$3,$4,$5,$6)',
        [BUSINESS_ID, collection, id, 'delete', req.actor.uid, req.actor.email]
      );
    }
    await client.query('COMMIT');
    res.json({ deleted: deleted.rowCount > 0 });
  } catch {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: 'No se pudo eliminar el registro.' });
  } finally {
    client.release();
  }
});

app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError) return res.status(400).json({ error: 'JSON inválido.' });
  res.status(500).json({ error: 'Error interno.' });
});

const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || '127.0.0.1';
const server = app.listen(port, host, () => {
  console.log(`Tu Agenda Lista API escuchando en ${host}:${port}`);
});

async function shutdown() {
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
