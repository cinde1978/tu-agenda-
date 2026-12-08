import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkStaffAvailability,
  getStaffDaySlotsForBooking,
  findScheduleConflicts,
  createEmptyWeeklySchedules,
} from '../src/utils/staffSchedule.ts';

const DATE = '2026-12-10'; // jueves

function professional(id, name, activeBranch, start, end) {
  const daySchedules = createEmptyWeeklySchedules(activeBranch);
  const thursday = daySchedules.find((day) => day.day === 4);
  thursday.active = true;
  thursday.branchId = activeBranch;
  thursday.branchShifts[activeBranch] = {
    active: true,
    start,
    end,
    ranges: [{ id: 'range-1', start, end }],
    breaks: [],
  };
  const otherBranch = activeBranch === 'sucursal_1' ? 'sucursal_2' : 'sucursal_1';
  thursday.branchShifts[otherBranch] = {
    active: false,
    start: '',
    end: '',
    ranges: [],
    breaks: [],
  };
  return {
    id, businessId: 'soham', name, role: 'Profesional', phone: '',
    color: '#000', workingDays: [4], workingHoursStart: start,
    workingHoursEnd: end, daySchedules, blockedDates: [], active: true,
    createdAt: '2026-01-01',
  };
}

function appointment(id, staffId, branchId, time = '16:30') {
  return {
    id, businessId: 'soham', clientId: 'client-1', clientName: 'Cliente de prueba',
    clientPhone: '000', staffId, staffName: 'Profesional anterior',
    serviceId: 'service-1', serviceName: 'Tratamiento de prueba',
    branchId, resourceId: '', resourceName: '', date: DATE, time,
    durationMinutes: 60, price: 12000, depositAmount: 3000,
    remainingBalance: 9000, status: 'confirmado', paymentMethod: 'efectivo',
    notes: 'No modificar datos', createdAt: '2026-01-01',
  };
}

test('Juli puede recibir turnos heredados de Daiana en Montevideo sin borrar ni alterar los turnos viejos', () => {
  const juli = professional('juli', 'Juli', 'sucursal_1', '15:00', '20:00');
  const oldDaianaAppointment = appointment('old-daiana', 'juli', 'sucursal_2');
  const before = structuredClone(oldDaianaAppointment);

  const result = checkStaffAvailability(
    juli, DATE, '16:30', 60, 'sucursal_1', [oldDaianaAppointment]
  );

  assert.equal(result.available, true);
  assert.deepEqual(oldDaianaAppointment, before);
});

test('Daiana puede recibir turnos heredados de Juli en Rioja sin borrar ni alterar los turnos viejos', () => {
  const daiana = professional('daiana', 'Daiana', 'sucursal_2', '16:00', '20:00');
  const oldJuliAppointment = appointment('old-juli', 'daiana', 'sucursal_1');
  const before = structuredClone(oldJuliAppointment);

  const result = checkStaffAvailability(
    daiana, DATE, '17:00', 60, 'sucursal_2', [oldJuliAppointment]
  );

  assert.equal(result.available, true);
  assert.deepEqual(oldJuliAppointment, before);
});

test('los turnos superpuestos de la misma sucursal siguen bloqueados', () => {
  const juli = professional('juli', 'Juli', 'sucursal_1', '15:00', '20:00');
  const sameBranchAppointment = appointment('same-branch', 'juli', 'sucursal_1', '16:30');

  const result = checkStaffAvailability(
    juli, DATE, '17:00', 30, 'sucursal_1', [sameBranchAppointment]
  );

  assert.equal(result.available, false);
  assert.equal(result.reason, 'overlap');
  assert.equal(result.conflictingAppointment.id, 'same-branch');
});

test('la grilla de turnos no muestra como ocupado un turno heredado de la otra sucursal', () => {
  const juli = professional('juli', 'Juli', 'sucursal_1', '15:00', '20:00');
  const oldDaianaAppointment = appointment('old-daiana', 'juli', 'sucursal_2', '16:30');
  const slots = getStaffDaySlotsForBooking(
    juli, DATE, 60, 'sucursal_1', [oldDaianaAppointment]
  );
  const slot1630 = slots.find((slot) => slot.time === '16:30');

  assert.ok(slot1630);
  assert.equal(slot1630.available, true);
});

test('al guardar el nuevo horario no se consideran conflicto los turnos de la sucursal anterior', () => {
  const juli = professional('juli', 'Juli', 'sucursal_1', '15:00', '20:00');
  const oldAppointment = appointment('old-rioja', 'juli', 'sucursal_2');
  const conflicts = findScheduleConflicts(
    'juli', juli.daySchedules, [], [oldAppointment]
  );

  assert.deepEqual(conflicts, []);
});
