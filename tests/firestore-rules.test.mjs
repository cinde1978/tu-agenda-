import assert from 'node:assert/strict';
import { cancelRecurringSeriesSafely, deleteAppointmentSafely, saveRecurringOccurrencesSafely } from '../src/utils/recurringAppointmentsFirestore.ts';
import { readFileSync } from 'node:fs';
import test, { after, before } from 'node:test';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
} from 'firebase/firestore';

const projectId = 'demo-tu-agenda-profesionales';
const businessId = 'biz_7s53P27wzQWuTYCbDxvC';
const ownerId = '7s53P27wzQWuTYCbDxvCSlIM58n2';
const professionalEmail = 'soham.profesionales@gmail.com';
let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await db.doc(`businesses/${businessId}`).set({ ownerId, name: 'Soham' });
    await db.doc(`businesses/${businessId}/clients/client-1`).set({
      id: 'client-1', businessId, name: 'Cliente de prueba',
      phone: '3415550000', email: 'privado@example.com', notes: 'Nota compartida',
    });
    await db.doc(`businesses/${businessId}/staff/staff-1`).set({
      id: 'staff-1', businessId, name: 'Profesional de prueba', active: true,
    });
    await db.doc(`businesses/${businessId}/appointments/appointment-1`).set({
      id: 'appointment-1', businessId, clientName: 'Cliente de prueba',
      price: 50000, depositAmount: 10000,
    });
    await db.doc(`businesses/${businessId}/treatmentRecords/existing-record`).set({
      id: 'existing-record', businessId, clientId: 'client-1', date: '2026-11-29',
      professionalId: 'staff-1', professionalName: 'Profesional de prueba',
      treatmentName: 'Maderoterapia', zones: 'Piernas', observations: 'Registro existente',
      createdAt: '2026-11-29T12:00:00.000Z',
    });
    await db.doc(`businesses/${businessId}/professionalClients/client-1`).set({
      id: 'client-1', businessId, name: 'Cliente de prueba', notes: 'Nota compartida',
    });
    await db.doc(`businesses/${businessId}/professionalStaff/staff-1`).set({
      id: 'staff-1', businessId, name: 'Profesional de prueba', active: true,
    });
    await db.doc(`businesses/${businessId}/professionalAppointments/appointment-1`).set({
      id: 'appointment-1', businessId, clientName: 'Cliente de prueba',
      staffName: 'Profesional de prueba', time: '09:30',
    });
    await db.doc(`businesses/${businessId}/publicInfo/profile`).set({
      id: businessId, ownerId, name: 'Soham', professionalProjectionReady: true,
    });
  });
});

after(async () => {
  await testEnv?.cleanup();
});

test('la profesional puede consultar las vistas seguras compartidas', async () => {
  const db = testEnv.authenticatedContext('professional-user', {
    email: professionalEmail,
    email_verified: true,
  }).firestore();

  await assertSucceeds(getDoc(doc(db, `businesses/${businessId}/publicInfo/profile`)));
  await assertSucceeds(getDocs(collection(db, `businesses/${businessId}/professionalClients`)));
  await assertSucceeds(getDocs(collection(db, `businesses/${businessId}/professionalStaff`)));
  await assertSucceeds(getDocs(collection(db, `businesses/${businessId}/professionalAppointments`)));
  await assertSucceeds(getDocs(collection(db, `businesses/${businessId}/treatmentRecords`)));
});

test('la profesional no puede leer datos originales ni el documento privado del negocio', async () => {
  const db = testEnv.authenticatedContext('professional-user', {
    email: professionalEmail,
    email_verified: true,
  }).firestore();

  await assertFails(getDoc(doc(db, `businesses/${businessId}`)));
  await assertFails(getDocs(collection(db, `businesses/${businessId}/clients`)));
  await assertFails(getDocs(collection(db, `businesses/${businessId}/staff`)));
  await assertFails(getDocs(collection(db, `businesses/${businessId}/appointments`)));
  await assertFails(getDocs(collection(db, `businesses/${businessId}/services`)));
});

test('la profesional puede crear una ficha de tratamiento válida, pero no modificarla ni borrarla', async () => {
  const db = testEnv.authenticatedContext('professional-user', {
    email: professionalEmail,
    email_verified: true,
  }).firestore();
  const recordRef = doc(db, `businesses/${businessId}/treatmentRecords/treat-test-1`);

  await assertSucceeds(setDoc(recordRef, {
    id: 'treat-test-1',
    businessId,
    clientId: 'client-1',
    date: '2026-11-30',
    professionalId: 'staff-1',
    professionalName: 'Profesional de prueba',
    treatmentName: 'Maderoterapia',
    zones: 'Piernas',
    observations: 'Sesión de prueba',
    createdAt: '2026-11-30T12:00:00.000Z',
  }));
  await assertFails(updateDoc(recordRef, { observations: 'Intento de edición' }));
  await assertFails(deleteDoc(recordRef));
});

test('la profesional no puede crear ni modificar turnos ni datos administrativos', async () => {
  const db = testEnv.authenticatedContext('professional-user', {
    email: professionalEmail,
    email_verified: true,
  }).firestore();

  await assertFails(setDoc(doc(db, `businesses/${businessId}/appointments/new-appointment`), {
    id: 'new-appointment', businessId,
  }));
  await assertFails(updateDoc(
    doc(db, `businesses/${businessId}/professionalAppointments/appointment-1`),
    { time: '10:00' },
  ));
});


test('la profesional no puede registrar tratamientos con datos inválidos o campos extra', async () => {
  const db = testEnv.authenticatedContext('professional-user', {
    email: professionalEmail,
    email_verified: true,
  }).firestore();

  const base = {
    businessId,
    clientId: 'client-1',
    date: '2026-11-30',
    professionalId: 'staff-1',
    professionalName: 'Profesional de prueba',
    treatmentName: 'Maderoterapia',
    zones: 'Piernas',
    observations: 'Sesión de prueba',
    createdAt: '2026-11-30T12:00:00.000Z',
  };

  await assertFails(setDoc(doc(db, `businesses/${businessId}/treatmentRecords/extra-field`), {
    ...base, id: 'extra-field', paymentAmount: 50000,
  }));
  await assertFails(setDoc(doc(db, `businesses/${businessId}/treatmentRecords/wrong-staff`), {
    ...base, id: 'wrong-staff', professionalName: 'Otra persona',
  }));
  await assertFails(setDoc(doc(db, `businesses/${businessId}/treatmentRecords/missing-client`), {
    ...base, id: 'missing-client', clientId: 'cliente-inexistente',
  }));
});

test('una cuenta con el correo compartido pero sin verificar no obtiene permisos', async () => {
  const db = testEnv.authenticatedContext('unverified-user', {
    email: professionalEmail,
    email_verified: false,
  }).firestore();

  await assertFails(getDocs(collection(db, `businesses/${businessId}/professionalClients`)));
  await assertFails(setDoc(doc(db, `businesses/${businessId}/treatmentRecords/unverified`), {
    id: 'unverified', ...{
      businessId, clientId: 'client-1', date: '2026-11-30',
      professionalId: 'staff-1', professionalName: 'Profesional de prueba',
      treatmentName: 'Maderoterapia', zones: 'Piernas', observations: '',
      createdAt: '2026-11-30T12:00:00.000Z',
    },
  }));
});

test('otra cuenta no obtiene permisos profesionales', async () => {
  const db = testEnv.authenticatedContext('other-user', {
    email: 'otra.cuenta@gmail.com',
    email_verified: true,
  }).firestore();

  await assertFails(getDocs(collection(db, `businesses/${businessId}/professionalClients`)));
});

test('Firestore integration: deleted recurring date is not recreated by sync', async () => {
 const db=testEnv.authenticatedContext(ownerId).firestore(), seriesId='series-delete-integration';
 await setDoc(doc(db,`businesses/${businessId}/appointmentSeries/${seriesId}`),{id:seriesId,active:true,generatedThrough:'2026-12-01',excludedDates:[]});
 const make=(date)=>({id:`apt_${seriesId}_${date.replace(/-/g,'')}`,businessId,clientId:'client-1',clientName:'Cliente',staffId:'staff-1',staffName:'Profesional',serviceId:'service-1',serviceName:'Tratamiento',branchId:'sucursal_1',date,time:'09:30',durationMinutes:60,price:1000,depositAmount:0,remainingBalance:1000,status:'confirmado',paymentMethod:'pendiente',recurrenceSeriesId:seriesId,recurrenceType:'weekly',createdAt:'2026-12-01'});
 const removed=make('2026-12-15');
 await setDoc(doc(db,`businesses/${businessId}/appointments/${removed.id}`),removed);
 await deleteAppointmentSafely(db,businessId,removed.id,'2026-12-08');
 await saveRecurringOccurrencesSafely(db,businessId,seriesId,['2026-12-08','2026-12-15','2026-12-22'].map(make),'2026-12-22','2026-12-08');
 assert.equal((await getDoc(doc(db,`businesses/${businessId}/appointments/${removed.id}`))).exists(),false);
 assert.equal((await getDoc(doc(db,`businesses/${businessId}/appointments/apt_${seriesId}_20261208`))).exists(),true);
 assert.equal((await getDoc(doc(db,`businesses/${businessId}/appointments/apt_${seriesId}_20261222`))).exists(),true);
});

test('Firestore integration: cancelling a series prevents future generation', async () => {
 const db=testEnv.authenticatedContext(ownerId).firestore(), seriesId='series-cancel-integration';
 await setDoc(doc(db,`businesses/${businessId}/appointmentSeries/${seriesId}`),{id:seriesId,active:true,generatedThrough:'2026-12-01',excludedDates:[]});
 const make=(date)=>({id:`apt_${seriesId}_${date.replace(/-/g,'')}`,businessId,clientId:'client-1',clientName:'Cliente',staffId:'staff-1',staffName:'Profesional',serviceId:'service-1',serviceName:'Tratamiento',branchId:'sucursal_1',date,time:'09:30',durationMinutes:60,price:1000,depositAmount:0,remainingBalance:1000,status:'confirmado',paymentMethod:'pendiente',recurrenceSeriesId:seriesId,recurrenceType:'weekly',createdAt:'2026-12-01'});
 const existing=make('2026-12-08');
 await setDoc(doc(db,`businesses/${businessId}/appointments/${existing.id}`),existing);
 const canceled=await cancelRecurringSeriesSafely(db,businessId,seriesId,'2026-12-08','2026-12-08');
 await saveRecurringOccurrencesSafely(db,businessId,seriesId,[make('2026-12-15')],'2026-12-15','2026-12-08');
 assert.deepEqual(canceled,[existing.id]);
 assert.equal((await getDoc(doc(db,`businesses/${businessId}/appointmentSeries/${seriesId}`))).data().active,false);
 assert.equal((await getDoc(doc(db,`businesses/${businessId}/appointments/${existing.id}`))).data().status,'cancelado');
 assert.equal((await getDoc(doc(db,`businesses/${businessId}/appointments/apt_${seriesId}_20261215`))).exists(),false);
});
