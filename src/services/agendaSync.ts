import type { AgendaBatchOperation, AgendaChange, AgendaCollectionName, AgendaRevisionMap, AgendaSnapshot } from './agendaApi';

export type AgendaSyncState = {
  cursor: number;
  revisions: Partial<Record<AgendaCollectionName, Record<string, number>>>;
  business: Record<string, unknown> | null;
  clients: Record<string, unknown>[];
  services: Record<string, unknown>[];
  staff: Record<string, unknown>[];
  appointments: Record<string, unknown>[];
  appointmentSeries: Record<string, unknown>[];
  treatmentRecords: Record<string, unknown>[];
  cashMovements: Record<string, unknown>[];
  giftCards: Record<string, unknown>[];
  resources: Record<string, unknown>[];
  professionalClients: Record<string, unknown>[];
  professionalStaff: Record<string, unknown>[];
  professionalAppointments: Record<string, unknown>[];
  publicInfo: Record<string, unknown>[];
};

const COLLECTION_KEYS: Exclude<AgendaCollectionName, 'businesses'>[] = [
  'clients', 'services', 'staff', 'appointments', 'appointmentSeries',
  'treatmentRecords', 'cashMovements', 'giftCards', 'resources',
  'professionalClients', 'professionalStaff', 'professionalAppointments', 'publicInfo',
];

/** Convierte una fotografía consistente del servidor en el estado base de sincronización. */
export function stateFromAgendaSnapshot(snapshot: AgendaSnapshot): AgendaSyncState {
  if (!Number.isSafeInteger(snapshot.cursor) || snapshot.cursor < 0) {
    throw new Error('El servidor devolvió un cursor de sincronización inválido.');
  }
  if (!snapshot.business || typeof snapshot.business.id !== 'string' || !snapshot.business.id) {
    throw new Error('El servidor no devolvió la configuración principal de la agenda.');
  }

  const state = { cursor: snapshot.cursor, business: snapshot.business, revisions: { ...(snapshot.revisions || {}) } } as AgendaSyncState;
  for (const collection of COLLECTION_KEYS) {
    const records = snapshot[collection];
    if (!Array.isArray(records)) throw new Error(`Falta la colección ${collection} en la fotografía del servidor.`);
    state[collection] = records.map((record) => {
      if (!record || typeof record.id !== 'string' || !record.id) {
        throw new Error(`Hay un registro sin identificador en ${collection}.`);
      }
      return record;
    });
  }
  return state;
}

/** Aplica los cambios sin mutar el estado anterior; el cursor avanza al finalizar. */
export function applyAgendaChanges(
  current: AgendaSyncState,
  changes: AgendaChange[],
  nextCursor: number,
): AgendaSyncState {
  if (!Number.isSafeInteger(nextCursor) || nextCursor < current.cursor) {
    throw new Error('El cursor incremental del servidor retrocedió o no es válido.');
  }

  const ordered = [...changes].sort((a, b) => a.cursor - b.cursor);
  let lastCursor = current.cursor;
  const next: AgendaSyncState = { ...current };
  const mutable = new Map<Exclude<AgendaCollectionName, 'businesses'>, Map<string, Record<string, unknown>>>();

  for (const collection of COLLECTION_KEYS) {
    mutable.set(collection, new Map(current[collection].map((record) => [String(record.id), record])));
  }

  for (const change of ordered) {
    if (!Number.isSafeInteger(change.cursor) || change.cursor <= lastCursor || change.cursor > nextCursor) {
      throw new Error('La secuencia de cambios del servidor no es válida.');
    }
    lastCursor = change.cursor;

    if (change.collection === 'businesses') {
      if (change.id !== String(current.business?.id || '') || change.deleted || !change.record?.data) {
        throw new Error('La configuración principal de la agenda no puede eliminarse ni cambiar de negocio.');
      }
      next.business = { ...change.record.data, id: change.id };
      next.revisions = { ...next.revisions, businesses: { ...(next.revisions.businesses || {}), [change.id]: change.record.revision } };
      continue;
    }

    const records = mutable.get(change.collection);
    if (!records) throw new Error('El servidor devolvió una colección no reconocida.');
    if (change.collection === 'publicInfo' && change.id === 'profile' && change.deleted) {
      throw new Error('El perfil público profesional no puede eliminarse durante la sincronización.');
    }
    if (change.deleted) {
      records.delete(change.id);
      const collectionRevisions = { ...(next.revisions[change.collection] || {}) };
      delete collectionRevisions[change.id];
      next.revisions = { ...next.revisions, [change.collection]: collectionRevisions };
    } else {
      if (!change.record?.data || String(change.record.data.id || change.id) !== change.id) {
        // publicInfo/profile stores the business ID in its payload while the
        // Firestore-compatible document key remains "profile".
        if (!(change.collection === 'publicInfo' && change.id === 'profile' && change.record?.data)) {
          throw new Error(`El servidor devolvió un registro incompleto en ${change.collection}.`);
        }
      }
      const recordData = { ...change.record!.data, id: change.id };
      records.set(change.id, recordData);
      next.revisions = { ...next.revisions, [change.collection]: { ...(next.revisions[change.collection] || {}), [change.id]: change.record!.revision } };
      if (change.collection === 'publicInfo' && change.id === 'profile') {
        next.business = { ...recordData, id: String(current.business?.id || recordData.id || '') };
      }
    }
  }

  for (const collection of COLLECTION_KEYS) next[collection] = [...mutable.get(collection)!.values()];
  next.cursor = nextCursor;
  return next;
}


/** Actualiza el mapa local solo después de que el servidor confirma el lote completo. */
export function applyAgendaBatchRevisions(
  current: AgendaRevisionMap,
  operations: AgendaBatchOperation[],
  results: Array<{ id: string; deleted?: boolean; revision?: number }>,
): AgendaRevisionMap {
  if (operations.length !== results.length) {
    throw new Error('La respuesta del servidor no coincide con las operaciones enviadas.');
  }
  const next: AgendaRevisionMap = { ...current };
  for (let index = 0; index < operations.length; index += 1) {
    const operation = operations[index];
    const result = results[index];
    if (!result || result.id !== operation.id) {
      throw new Error('El servidor devolvió los resultados en un orden inesperado.');
    }
    const collectionRevisions = { ...(next[operation.collection] || {}) };
    if (operation.action === 'delete') {
      if (result.deleted !== true && result.deleted !== false) {
        throw new Error('El servidor no confirmó el resultado de un borrado.');
      }
      delete collectionRevisions[operation.id];
    } else {
      if (!Number.isSafeInteger(result.revision) || (result.revision as number) < 1) {
        throw new Error('El servidor no devolvió una revisión válida para el registro guardado.');
      }
      collectionRevisions[operation.id] = result.revision as number;
    }
    next[operation.collection] = collectionRevisions;
  }
  return next;
}
