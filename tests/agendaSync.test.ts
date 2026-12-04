import test from 'node:test';
import assert from 'node:assert/strict';
import { stateFromAgendaSnapshot, applyAgendaChanges } from '../src/services/agendaSync';
import { agendaAppDataFromSyncState } from '../src/services/agendaStateAdapter';
import type { AgendaSnapshot, AgendaChange } from '../src/services/agendaApi';

function snapshot(): AgendaSnapshot {
  return {
    cursor: 10,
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
