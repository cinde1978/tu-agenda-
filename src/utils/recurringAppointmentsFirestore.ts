import { collection, doc, getDocs, query, where, runTransaction, writeBatch, type Firestore } from 'firebase/firestore';
import type { Appointment, AppointmentSeries } from '../types';

export async function deleteAppointmentSafely(db: Firestore, businessId: string, appointmentId: string, today: string): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const appointmentRef = doc(db, `businesses/${businessId}/appointments`, appointmentId);
    const appointmentSnapshot = await transaction.get(appointmentRef);
    if (!appointmentSnapshot.exists()) return;
    const appointment = appointmentSnapshot.data() as Appointment;
    if (appointment.recurrenceSeriesId && appointment.date) {
      const seriesRef = doc(db, `businesses/${businessId}/appointmentSeries`, appointment.recurrenceSeriesId);
      const seriesSnapshot = await transaction.get(seriesRef);
      if (seriesSnapshot.exists()) {
        const series = seriesSnapshot.data() as AppointmentSeries;
        transaction.update(seriesRef, { excludedDates: Array.from(new Set([...(series.excludedDates || []), appointment.date])), updatedAt: today });
      }
    }
    transaction.delete(appointmentRef);
  });
}

export async function saveRecurringOccurrencesSafely(db: Firestore, businessId: string, seriesId: string, occurrences: Appointment[], generatedThrough: string, today: string): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const seriesRef = doc(db, `businesses/${businessId}/appointmentSeries`, seriesId);
    const seriesSnapshot = await transaction.get(seriesRef);
    if (!seriesSnapshot.exists()) return;
    const series = seriesSnapshot.data() as AppointmentSeries;
    if (!series.active) return;
    const excludedDates = new Set(series.excludedDates || []);
    for (const occurrence of occurrences) {
      if (!excludedDates.has(occurrence.date)) transaction.set(doc(db, `businesses/${businessId}/appointments`, occurrence.id), occurrence);
    }
    transaction.update(seriesRef, { generatedThrough, updatedAt: today });
  });
}

export async function cancelRecurringSeriesSafely(db: Firestore, businessId: string, seriesId: string, fromDate: string, today: string): Promise<string[]> {
  // Read the occurrences before deactivating the series. If this query fails,
  // the series remains active and can be retried instead of being left inactive
  // with uncancelled future appointments.
  const seriesAppointmentsQuery = query(
    collection(db, `businesses/${businessId}/appointments`),
    where('recurrenceSeriesId', '==', seriesId),
  );
  const snapshot = await getDocs(seriesAppointmentsQuery);
  const future = snapshot.docs.map((record) => record.data() as Appointment).filter((appointment) =>
    appointment.date >= fromDate
    && appointment.status !== 'cancelado' && appointment.status !== 'completado');

  await runTransaction(db, async (transaction) => {
    const seriesRef = doc(db, `businesses/${businessId}/appointmentSeries`, seriesId);
    const seriesSnapshot = await transaction.get(seriesRef);
    if (!seriesSnapshot.exists()) return;
    transaction.update(seriesRef, { active: false, updatedAt: today });
  });

  for (let offset = 0; offset < future.length; offset += 400) {
    const batch = writeBatch(db);
    future.slice(offset, offset + 400).forEach((appointment) => batch.update(
      doc(db, `businesses/${businessId}/appointments`, appointment.id), { status: 'cancelado', updatedAt: today }
    ));
    await batch.commit();
  }
  return future.map((appointment) => appointment.id);
}
