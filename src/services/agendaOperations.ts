import type {
  Appointment,
  AppointmentSeries,
  Business,
  CashMovement,
  Client,
  GiftCard,
  TreatmentRecord,
} from '../types';
import type { AgendaBatchOperation } from './agendaApi';

function upsert(
  collection: AgendaBatchOperation['collection'],
  record: { id: string } & Record<string, unknown>,
): AgendaBatchOperation {
  return {
    action: 'upsert',
    collection,
    id: record.id,
    data: { ...record },
  };
}

function remove(collection: AgendaBatchOperation['collection'], id: string): AgendaBatchOperation {
  return { action: 'delete', collection, id };
}

/** Turno, caja y estadísticas del cliente se confirman juntos o no se confirma ninguno. */
export function buildAppointmentCompletionBatch(
  appointment: Appointment,
  cashMovement?: CashMovement,
  client?: Client,
): AgendaBatchOperation[] {
  return [
    upsert('appointments', appointment as unknown as { id: string } & Record<string, unknown>),
    ...(cashMovement ? [upsert('cashMovements', cashMovement as unknown as { id: string } & Record<string, unknown>)] : []),
    ...(client ? [upsert('clients', client as unknown as { id: string } & Record<string, unknown>)] : []),
  ];
}

/** Elimina ficha e historial en una sola transacción del servidor. */
export function buildClientDeletionBatch(
  clientId: string,
  linkedTreatmentRecords: TreatmentRecord[],
): AgendaBatchOperation[] {
  if (linkedTreatmentRecords.length > 399) {
    throw new Error('Esta ficha tiene demasiadas sesiones para eliminarlas en una sola operación segura.');
  }
  return [
    ...linkedTreatmentRecords.map((record) => remove('treatmentRecords', record.id)),
    remove('clients', clientId),
  ];
}

/** La venta de una gift card y su ingreso de caja se registran juntos. */
export function buildGiftCardSaleBatch(
  giftCard: GiftCard,
  cashMovement?: CashMovement,
): AgendaBatchOperation[] {
  return [
    upsert('giftCards', giftCard as unknown as { id: string } & Record<string, unknown>),
    ...(cashMovement ? [upsert('cashMovements', cashMovement as unknown as { id: string } & Record<string, unknown>)] : []),
  ];
}

/** Evita que dos dispositivos confirmen un canje distinto como dos operaciones separadas. */
export function buildGiftCardRedemptionBatch(giftCard: GiftCard): AgendaBatchOperation[] {
  return [upsert('giftCards', giftCard as unknown as { id: string } & Record<string, unknown>)];
}

/** Alta de la serie y de todas sus ocurrencias iniciales en un único commit. */
export function buildRecurringSeriesBatch(
  series: AppointmentSeries,
  appointments: Appointment[],
): AgendaBatchOperation[] {
  if (appointments.length > 399) throw new Error('La repetición supera el límite seguro de operaciones por lote.');
  return [
    upsert('appointmentSeries', series as unknown as { id: string } & Record<string, unknown>),
    ...appointments.map((appointment) => upsert('appointments', appointment as unknown as { id: string } & Record<string, unknown>)),
  ];
}

/** Cancelación de la serie y sus turnos futuros en una sola transacción. */
export function buildCancelAppointmentSeriesBatch(
  series: AppointmentSeries,
  appointments: Appointment[],
): AgendaBatchOperation[] {
  if (appointments.length > 399) throw new Error('La serie tiene demasiados turnos para cancelarlos en una sola operación segura.');
  return [
    upsert('appointmentSeries', series as unknown as { id: string } & Record<string, unknown>),
    ...appointments.map((appointment) => upsert('appointments', appointment as unknown as { id: string } & Record<string, unknown>)),
  ];
}

/** Mantiene alineados el documento privado y el perfil público de profesionales. */
export function buildBusinessProfileBatch(
  business: Business,
  publicInfo: Record<string, unknown> & { id: string },
): AgendaBatchOperation[] {
  return [
    upsert('businesses', business as unknown as { id: string } & Record<string, unknown>),
    { action: 'upsert', collection: 'publicInfo', id: 'profile', data: { ...publicInfo } },
  ];
}
