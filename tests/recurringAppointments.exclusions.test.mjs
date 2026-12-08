import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getWeeklyOccurrenceDates,
  isRecurringDateExcluded,
} from '../src/utils/recurringAppointments.ts';

test('una fecha semanal borrada no reaparece al sincronizar dos veces', () => {
  const seriesId = 'serie-ficticia';
  const generatedThrough = '2026-12-01';
  const horizon = '2026-12-29';
  const deletedDate = '2026-12-15';

  // Simula el registro de exclusión que guarda deleteAppointment en Firestore.
  const excludedDates = [deletedDate];
  const appointments = new Map();

  const sync = () => {
    for (const date of getWeeklyOccurrenceDates(generatedThrough, horizon)) {
      const id = `apt_${seriesId}_${date.replace(/-/g, '')}`;
      if (isRecurringDateExcluded(date, excludedDates)) continue;
      if (!appointments.has(id)) appointments.set(id, { id, date });
    }
  };

  sync();
  sync();

  const dates = [...appointments.values()].map((appointment) => appointment.date);
  assert.deepEqual(dates, ['2026-12-08', '2026-12-22', '2026-12-29']);
  assert.equal(dates.includes(deletedDate), false);
  assert.equal(appointments.size, 3, 'la segunda sincronización no debe duplicar ni recrear turnos');
});

test('las exclusiones no impiden generar las otras fechas de la serie', () => {
  const dates = getWeeklyOccurrenceDates('2026-12-01', '2026-12-22');
  const excludedDates = ['2026-12-08'];

  const generated = dates.filter((date) => !isRecurringDateExcluded(date, excludedDates));

  assert.deepEqual(generated, ['2026-12-15', '2026-12-22']);
});
