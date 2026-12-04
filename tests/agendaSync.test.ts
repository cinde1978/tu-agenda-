import test from 'node:test';
import assert from 'node:assert/strict';
import { stateFromAgendaSnapshot, applyAgendaChanges, applyAgendaBatchRevisions } from '../src/services/agendaSync';
import { agendaAppDataFromSyncState } from '../src/services/agendaStateAdapter';
import { buildAppointmentCompletionBatch, buildClientDeletionBatch, buildGiftCardSaleBatch, buildRecurringSeriesBatch, buildBusinessProfileBatch } from '../src/services/agendaOperations';
import type { AgendaSnapshot, AgendaChange } from '../src/services/agendaApi';

function snapshot(): AgendaSnapshot {
  return {
    cursor: 10,
    revisions: { clients: { cli_1: 4 }, businesses: { biz_soham: 1 } },
    business: { id: 'biz_soham', name: 'Estética Soham' },
    businesses: [{ id: 'biz_soham', name: 'Estética Soham' }],
    clients: [{ id: 'cli_1', name: 'Ana' }],
    services: [],
    staff: [],
    appointments: [],
    appointmentSeries: [],
    treatmentRecords: [],
    cashMovements: [],
    giftCards: [],
    resources: [],
    professionalClients: [],
    professionalStaff: [],
    professionalAppointments: [],
    publicInfo: [{ id: 'biz_soham', name: 'Estética Soham' }],
  };
}

test('carga una fotografía completa y conserva su cursor', () => {
  const state = stateFromAgendaSnapshot(snapshot());
  assert.equal(state.cursor, 10);
  assert.equal(state.clients[0].name, 'Ana');
  assert.equal(state.business?.id, 'biz_soham');
  assert.equal(state.revisions.clients?.cli_1, 4);
});

test('aplica cambios incrementales sin mutar la fotografía anterior', () => {
  const initial = stateFromAgendaSnapshot(snapshot());
  const changes: AgendaChange[] = [
    {
      cursor: 11, collection: 'clients', id: 'cli_1', deleted: false,
      record: { id: 'cli_1', data: { id: 'cli_1', name: 'Ana María' }, revision: 2, updated_at: '2026-12-03T12:00:00Z' },
    },
    {
      cursor: 12, collection: 'clients', id: 'cli_2', deleted: false,
      record: { id: 'cli_2', data: { id: 'cli_2', name: 'Beatriz' }, revision: 1, updated_at: '2026-12-03T12:01:00Z' },
    },
    {
      cursor: 13, collection: 'clients', id: 'cli_1', deleted: true, record: null,
    },
    {
      cursor: 14, collection: 'publicInfo', id: 'profile', deleted: false,
      record: { id: 'profile', data: { id: 'biz_soham', name: 'Soham actualizado' }, revision: 2, updated_at: '2026-12-03T12:02:00Z' },
    },
  ];
  const next = applyAgendaChanges(initial, changes, 14);
  assert.deepEqual(initial.clients.map((item) => item.id), ['cli_1']);
  assert.deepEqual(next.clients.map((item) => item.id), ['cli_2']);
  assert.equal(next.business?.name, 'Soham actualizado');
  assert.equal(next.cursor, 14);
  assert.equal(next.revisions.clients?.cli_1, undefined);
  assert.equal(next.revisions.clients?.cli_2, 1);
});

test('rechaza cursores inválidos o secuencias repetidas', () => {
  const initial = stateFromAgendaSnapshot(snapshot());
  assert.throws(() => applyAgendaChanges(initial, [], 9), /retrocedió/);
  const invalid: AgendaChange[] = [
    { cursor: 11, collection: 'clients', id: 'cli_2', deleted: true, record: null },
    { cursor: 11, collection: 'clients', id: 'cli_3', deleted: true, record: null },
  ];
  assert.throws(() => applyAgendaChanges(initial, invalid, 11), /secuencia/);
});

test('el adaptador profesional oculta caja y conserva fichas de tratamiento', () => {
  const state = stateFromAgendaSnapshot({
    ...snapshot(),
    treatmentRecords: [{ id: 'treat_1', clientId: 'cli_1', treatmentName: 'Maderoterapia' }],
    cashMovements: [{ id: 'cash_1', amount: 5000 }],
    giftCards: [{ id: 'gift_1', code: 'ABC' }],
    resources: [{ id: 'room_1', name: 'Cabina' }],
    professionalClients: [{ id: 'pcli_1', name: 'Ana' }],
    professionalStaff: [{ id: 'pstf_1', name: 'Profesional' }],
    professionalAppointments: [{ id: 'papt_1', clientName: 'Ana' }],
  });
  const data = agendaAppDataFromSyncState(state, true);
  assert.equal(data.clients[0].id, 'pcli_1');
  assert.equal(data.staff[0].id, 'pstf_1');
  assert.equal(data.appointments[0].id, 'papt_1');
  assert.equal(data.treatmentRecords[0].id, 'treat_1');
  assert.equal(data.cashMovements.length, 0);
  assert.equal(data.giftCards.length, 0);
  assert.equal(data.resources.length, 0);
  assert.equal(data.services.length, 0);
});

test('las operaciones críticas se agrupan en lotes atómicos con sus claves correctas', () => {
  const revisions = { appointments: { apt_1: 2 }, cashMovements: {}, clients: { cli_1: 3 }, treatmentRecords: { treat_1: 4 }, giftCards: { gift_1: 5 }, appointmentSeries: { series_1: 6 }, businesses: { biz_soham: 7 }, publicInfo: { profile: 8 } };
  const completion = buildAppointmentCompletionBatch(
    { id: 'apt_1' } as never,
    { id: 'cash_1' } as never,
    { id: 'cli_1' } as never,
    revisions,
  );
  assert.deepEqual(completion.map((operation) => operation.expectedRevision), [2, 0, 3]);
  assert.deepEqual(completion.map((operation) => [operation.action, operation.collection, operation.id]), [
    ['upsert', 'appointments', 'apt_1'],
    ['upsert', 'cashMovements', 'cash_1'],
    ['upsert', 'clients', 'cli_1'],
  ]);

  const deletion = buildClientDeletionBatch('cli_1', [{ id: 'treat_1' } as never], revisions);
  assert.deepEqual(deletion.map((operation) => [operation.action, operation.collection, operation.id]), [
    ['delete', 'treatmentRecords', 'treat_1'],
    ['delete', 'clients', 'cli_1'],
  ]);
  assert.deepEqual(deletion.map((operation) => operation.expectedRevision), [4, 3]);
  assert.throws(
    () => buildClientDeletionBatch('cli_1', Array.from({ length: 400 }, (_, index) => ({ id: `treat_${index}` } as never)), revisions),
    /demasiadas sesiones/,
  );

  const sale = buildGiftCardSaleBatch({ id: 'gift_1' } as never, { id: 'cash_2' } as never, revisions);
  assert.deepEqual(sale.map((operation) => operation.expectedRevision), [5, 0]);
  assert.deepEqual(sale.map((operation) => [operation.collection, operation.id]), [
    ['giftCards', 'gift_1'],
    ['cashMovements', 'cash_2'],
  ]);

  const recurring = buildRecurringSeriesBatch(
    { id: 'series_1' } as never,
    [{ id: 'apt_2' } as never, { id: 'apt_3' } as never],
    revisions,
  );
  assert.deepEqual(recurring.map((operation) => operation.expectedRevision), [6, 0, 0]);
  assert.deepEqual(recurring.map((operation) => [operation.collection, operation.id]), [
    ['appointmentSeries', 'series_1'],
    ['appointments', 'apt_2'],
    ['appointments', 'apt_3'],
  ]);

  const profile = buildBusinessProfileBatch(
    { id: 'biz_soham' } as never,
    { id: 'biz_soham', name: 'Soham' },
    revisions,
  );
  assert.deepEqual(profile.map((operation) => operation.expectedRevision), [7, 8]);
  assert.deepEqual(profile.map((operation) => [operation.collection, operation.id]), [
    ['businesses', 'biz_soham'],
    ['publicInfo', 'profile'],
  ]);
});


test('actualiza revisiones locales únicamente con la confirmación completa del servidor', () => {
  const current = { clients: { cli_1: 3 }, appointments: { apt_1: 2 } };
  const operations = [
    { action: 'upsert', collection: 'appointments', id: 'apt_1', data: { id: 'apt_1' }, expectedRevision: 2 },
    { action: 'delete', collection: 'clients', id: 'cli_1', expectedRevision: 3 },
    { action: 'upsert', collection: 'clients', id: 'cli_2', data: { id: 'cli_2' }, expectedRevision: 0 },
  ] as const;
  const next = applyAgendaBatchRevisions(current, operations as never, [
    { id: 'apt_1', revision: 3 },
    { id: 'cli_1', deleted: true },
    { id: 'cli_2', revision: 1 },
  ]);
  assert.equal(current.appointments.apt_1, 2);
  assert.equal(next.appointments?.apt_1, 3);
  assert.equal(next.clients?.cli_1, undefined);
  assert.equal(next.clients?.cli_2, 1);
  assert.throws(() => applyAgendaBatchRevisions(current, operations as never, [
    { id: 'wrong', revision: 3 },
    { id: 'cli_1', deleted: true },
    { id: 'cli_2', revision: 1 },
  ]), /orden inesperado/);
});
