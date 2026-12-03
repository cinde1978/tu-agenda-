import { auth } from '../firebase';

const API_BASE = '/api/v1';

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
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...init.headers,
    },
  });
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

/** Lista una colección autorizada desde la API nueva. */
export async function listAgendaRecords<T>(collection: string): Promise<ApiRecord<T>[]> {
  const result = await request<{ items: ApiRecord<T>[] }>(
    `/collections/${safeSegment(collection)}`
  );
  return result.items;
}

/** Guarda conservando el ID existente y detectando cambios concurrentes si se pasa revisión. */
export async function saveAgendaRecord<T extends { id: string }>(
  collection: string,
  record: T,
  expectedRevision?: number,
): Promise<{ id: string; revision: number; updatedAt: string }> {
  const payload: { data: T; expectedRevision?: number } = { data: record };
  if (expectedRevision !== undefined) payload.expectedRevision = expectedRevision;
  return request(
    `/collections/${safeSegment(collection)}/${safeSegment(record.id)}`,
    { method: 'PUT', body: JSON.stringify(payload) },
  );
}

/** Elimina un registro en la API nueva. */
export async function deleteAgendaRecord(
  collection: string,
  id: string,
): Promise<{ deleted: boolean }> {
  return request(
    `/collections/${safeSegment(collection)}/${safeSegment(id)}`,
    { method: 'DELETE' },
  );
}
