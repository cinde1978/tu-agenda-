import type {
  Appointment,
  AppointmentSeries,
  Business,
  CashMovement,
  Client,
  GiftCard,
  TreatmentRecord,
} from '../types';
import type { AgendaBatchOperation, AgendaRevisionMap } from './agendaApi';

function upsert(
  collection: AgendaBatchOperation['collection'],
  record: { id: string } & Record<string, unknown>,
  revisions: AgendaRevisionMap,
): AgendaBatchOperation {
  return {
    action: 'upsert',
    collection,
    id: record.id,
    data: { ...record },
    // Para un alta nueva se espera revision 0; si se omitió el mapa
    // de un registro existente, el servidor rechazará el cambio.
    expectedRevision: revisions[collection]?.[record.id] ?? 0,
  };
}

function remove(
  collection: AgendaBatchOperation['collection'],
  id: string,
  revisions: AgendaRevisionMap,
): AgendaBatchOperation {
  return { action: 'delete', collection, id, expectedRevision: revisions[collection]?.[id] ?? 0 };
}

/** Turno, caja y estadísticas del cliente se confirman juntos o no se confirma ninguno. */
export function buildAppointmentCompletionBatch(
  appointment: Appointment,
  cashMovement: CashMovement | undefined,
  client: Client | undefined,
  revisions: AgendaRevisionMap,
): AgendaBatchOperation[] {
  return [
    upsert('appointments', appointment as unknown as { id: string } & Record<string, unknown>, revisions),
    ...(cashMovement ? [upsert('cashMovements', cashMovement as unknown as { id: string } & Record<string, unknown>, revisions)] : []),
    ...(client ? [upsert('clients', client as unknown as { id: string } & Record<string, unknown>, revisions)] : []),
  ];
}

/** Elimina ficha e historial en una sola transacción del servidor. */
export function buildClientDeletionBatch(
  clientId: string,
  linkedTreatmentRecords: TreatmentRecord[],
  revisions: AgendaRevisionMap,
): AgendaBatchOperation[] {
  if (linkedTreatmentRecords.length > 399) {
    throw new Error('Esta ficha tiene demasiadas sesiones para eliminarlas en una sola operación segura.');
  }
  return [
    ...linkedTreatmentRecords.map((record) => remove('treatmentRecords', record.id, revisions)),
    remove('clients', clientId, revisions),
  ];
}

/** La venta de una gift card y su ingreso de caja se registran juntos. */
export function buildGiftCardSaleBatch(
  giftCard: GiftCard,
  cashMovement: CashMovement | undefined,
  revisions: AgendaRevisionMap,
): AgendaBatchOperation[] {
  return [
    upsert('giftCards', giftCard as unknown as { id: string } & Record<string, unknown>, revisions),
    ...(cashMovement ? [upsert('cashMovements', cashMovement as unknown as { id: string } & Record<string, unknown>, revisions)] : []),
  ];
}

/** Evita que dos dispositivos confirmen un canje distinto como dos operaciones separadas. */
export function buildGiftCardRedemptionBatch(
  giftCard: GiftCard,
  revisions: AgendaRevisionMap,
): AgendaBatchOperation[] {
  return [upsert('giftCards', giftCard as unknown as { id: string } & Record<string, unknown>, revisions)];
}

/** Alta de la serie y de todas sus ocurrencias iniciales en un único commit. */
export function buildRecurringSeriesBatch(
  series: AppointmentSeries,
  appointments: Appointment[],
  revisions: AgendaRevisionMap,
): AgendaBatchOperation[] {
  if (appointments.length > 399) throw new Error('La repetición supera el límite seguro de operaciones por lote.');
  return [
    upsert('appointmentSeries', series as unknown as { id: string } & Record<string, unknown>, revisions),
    ...appointments.map((appointment) => upsert('appointments', appointment as unknown as { id: string } & Record<string, unknown>, revisions)),
  ];
}

/** Cancelación de la serie y sus turnos futuros en una sola transacción. */
export function buildCancelAppointmentSeriesBatch(
  series: AppointmentSeries,
  appointments: Appointment[],
  revisions: AgendaRevisionMap,
): AgendaBatchOperation[] {
  if (appointments.length > 399) throw new Error('La serie tiene demasiados turnos para cancelarlos en una sola operación segura.');
  return [
    upsert('appointmentSeries', series as unknown as { id: string } & Record<string, unknown>, revisions),
    ...appointments.map((appointment) => upsert('appointments', appointment as unknown as { id: string } & Record<string, unknown>, revisions)),
  ];
}

/** Mantiene alineados el documento privado y el perfil público de profesionales. */
export function buildBusinessProfileBatch(
  business: Business,
  publicInfo: Record<string, unknown> & { id: string },
  revisions: AgendaRevisionMap,
): AgendaBatchOperation[] {
  return [
    upsert('businesses', business as unknown as { id: string } & Record<string, unknown>, revisions),
    {
      action: 'upsert',
      collection: 'publicInfo',
      id: 'profile',
      data: { ...publicInfo },
      expectedRevision: revisions.publicInfo?.profile ?? 0,
    },
  ];
}
