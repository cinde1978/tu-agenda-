import { auth } from '../firebase';

const API_BASE = '/api/v1';

export type AgendaCollectionName =
  | 'clients' | 'services' | 'staff' | 'appointments' | 'appointmentSeries'
  | 'treatmentRecords' | 'cashMovements' | 'giftCards' | 'resources'
  | 'professionalClients' | 'professionalStaff' | 'professionalAppointments'
  | 'publicInfo' | 'businesses';

export type AgendaSnapshot = {
  /** Cursor de auditoría tomado en la misma transacción que los registros. */
  cursor: number;
  /** Revisiones paralelas por colección e ID para evitar sobrescrituras entre dispositivos. */
  revisions?: Partial<Record<AgendaCollectionName, Record<string, number>>>;
  businesses?: Record<string, unknown>[];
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

type ApiRecord<T> = {
  id: string;
  data: T;
  revision: number;
  updated_at: string;
};

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error('La sesión no está conectada. Volvé a ingresar antes de guardar.');
  const token = await user.getIdToken();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...init.headers,
      },
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error('El servidor tardó más de 20 segundos. No se confirmó el guardado; comprobá la agenda antes de repetir para evitar duplicados.');
    }
    throw new Error('No se pudo conectar con el servidor de la agenda. Revisá la conexión e intentá nuevamente.');
  } finally {
    clearTimeout(timeout);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof body.error === 'string' ? body.error : 'No se pudo completar la operación.');
  }
  return body as T;
}

function safeSegment(value: string): string {
  if (!value || value.includes('/') || value.length > 180) {
    throw new Error('Identificador de registro no válido.');
  }
  return encodeURIComponent(value);
}

/** Devuelve registros con metadatos de revisión para control de concurrencia. */
export async function listAgendaRecords<T extends Record<string, unknown> = Record<string, unknown>>(collection: AgendaCollectionName): Promise<ApiRecord<T>[]> {
  const result = await request<{ items: ApiRecord<T>[] }>(`/collections/${safeSegment(collection)}`);
  return result.items;
}

/** Adapta la respuesta del servidor al formato de arrays que consume el estado de la agenda. */
export async function loadAgendaSnapshot(): Promise<AgendaSnapshot> {
  return request<AgendaSnapshot>('/snapshot');
}

/** Guarda un documento indicando por separado su clave y el ID que contiene el payload. */
export async function saveAgendaDocument<T extends Record<string, unknown>>(
  collection: AgendaCollectionName,
  documentId: string,
  record: T,
  expectedRevision?: number,
): Promise<{ id: string; revision: number; updatedAt: string }> {
  const payload: { data: T; expectedRevision?: number } = { data: record };
  if (expectedRevision !== undefined) payload.expectedRevision = expectedRevision;
  return request(
    `/collections/${safeSegment(collection)}/${safeSegment(documentId)}`,
    { method: 'PUT', body: JSON.stringify(payload) },
  );
}

/** Atajo para documentos cuyo ID de documento coincide con record.id. */
export async function saveAgendaRecord<T extends { id: string }>(
  collection: AgendaCollectionName,
  record: T,
  expectedRevision?: number,
): Promise<{ id: string; revision: number; updatedAt: string }> {
  return saveAgendaDocument(collection, record.id, record, expectedRevision);
}

/** Elimina un registro en la API nueva. */
export async function deleteAgendaRecord(
  collection: AgendaCollectionName,
  id: string,
  expectedRevision?: number,
): Promise<{ deleted: boolean }> {
  const payload = expectedRevision === undefined ? undefined : JSON.stringify({ expectedRevision });
  return request(
    `/collections/${safeSegment(collection)}/${safeSegment(id)}`,
    { method: 'DELETE', body: payload },
  );
}

export type AgendaChange = {
  cursor: number;
  collection: AgendaCollectionName;
  id: string;
  deleted: boolean;
  record: ApiRecord<Record<string, unknown>> | null;
};

export async function getAgendaChanges(after: number): Promise<{ changes: AgendaChange[]; cursor: number }> {
  if (!Number.isSafeInteger(after) || after < 0) throw new Error('Cursor de sincronización no válido.');
  return request(`/changes?after=${after}`);
}

export type AgendaRevisionMap = Partial<Record<AgendaCollectionName, Record<string, number>>>;

export type AgendaBatchOperation =
  | { action: 'upsert'; collection: AgendaCollectionName; id: string; data: Record<string, unknown>; expectedRevision?: number }
  | { action: 'delete'; collection: AgendaCollectionName; id: string; expectedRevision?: number };

/** Ejecuta operaciones relacionadas en una sola transacción del servidor. */
export async function runAgendaBatch(
  operations: AgendaBatchOperation[],
): Promise<{ results: Array<{ id: string; deleted?: boolean; revision?: number; updatedAt?: string }> }> {
  if (!operations.length || operations.length > 400) {
    throw new Error('El lote debe contener entre 1 y 400 operaciones.');
  }
  return request('/batch', {
    method: 'POST',
    body: JSON.stringify({ operations }),
  });
}
