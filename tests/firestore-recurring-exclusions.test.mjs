import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, runTransaction, setDoc } from 'firebase/firestore';

const projectId = 'demo-tu-agenda-recurring';
const businessId = 'business-recurring-test';
let env;

before(async () => {
  env = await initializeTestEnvironment({ projectId });
});

after(async () => {
  await env?.cleanup();
});

test('Firestore: borrar una fecha recurrente la excluye de dos sincronizaciones y conserva las demás', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    const seriesRef = doc(db, `businesses/${businessId}/appointmentSeries/series-test`);
    const firstRef = doc(db, `businesses/${businessId}/appointments/apt-series-test-20261208`);
    const deletedRef = doc(db, `businesses/${businessId}/appointments/apt-series-test-20261215`);
    const thirdRef = doc(db, `businesses/${businessId}/appointments/apt-series-test-20261222`);
    const otherBranchRef = doc(db, `businesses/${businessId}/appointments/other-branch-appointment`);

    await setDoc(seriesRef, {
      id: 'series-test',
      active: true,
      generatedThrough: '2026-12-08',
      excludedDates: [],
      updatedAt: '2026-12-01',
      appointment: { branchId: 'sucursal_1', staffId: 'staff-a' },
    });
    await setDoc(firstRef, { id: 'apt-series-test-20261208', date: '2026-12-08', recurrenceSeriesId: 'series-test', branchId: 'sucursal_1' });
    await setDoc(deletedRef, { id: 'apt-series-test-20261215', date: '2026-12-15', recurrenceSeriesId: 'series-test', branchId: 'sucursal_1' });
    await setDoc(thirdRef, { id: 'apt-series-test-20261222', date: '2026-12-22', recurrenceSeriesId: 'series-test', branchId: 'sucursal_1' });
    await setDoc(otherBranchRef, { id: 'other-branch-appointment', date: '2026-12-15', branchId: 'sucursal_2', staffId: 'staff-b' });

    // Same atomic contract used by deleteAppointment: persist the exclusion and delete together.
    await runTransaction(db, async (transaction) => {
      const appointmentSnapshot = await transaction.get(deletedRef);
      if (!appointmentSnapshot.exists()) return;
      const appointment = appointmentSnapshot.data();
      const currentSeriesSnapshot = await transaction.get(seriesRef);
      if (currentSeriesSnapshot.exists()) {
        const series = currentSeriesSnapshot.data();
        transaction.update(seriesRef, {
          excludedDates: [...new Set([...(series.excludedDates || []), appointment.date])],
          updatedAt: '2026-12-08',
        });
      }
      transaction.delete(deletedRef);
    });

    // Run the sync transaction twice, as happens when the app retries/reloads.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await runTransaction(db, async (transaction) => {
        const currentSeriesSnapshot = await transaction.get(seriesRef);
        assert.ok(currentSeriesSnapshot.exists());
        const currentSeries = currentSeriesSnapshot.data();
        const excludedDates = new Set(currentSeries.excludedDates || []);
        for (const [date, ref] of [
          ['2026-12-15', deletedRef],
          ['2026-12-22', thirdRef],
        ]) {
          if (!excludedDates.has(date)) {
            const existing = await transaction.get(ref);
            if (!existing.exists()) transaction.set(ref, {
              id: ref.id, date, recurrenceSeriesId: 'series-test', branchId: 'sucursal_1',
            });
          }
        }
        transaction.update(seriesRef, { generatedThrough: '2026-12-22', updatedAt: '2026-12-08' });
      });
    }

    const [first, deleted, third, otherBranch, series] = await Promise.all([
      getDoc(firstRef), getDoc(deletedRef), getDoc(thirdRef), getDoc(otherBranchRef), getDoc(seriesRef),
    ]);
    assert.equal(first.exists(), true, 'la primera ocurrencia debe conservarse');
    assert.equal(deleted.exists(), false, 'la fecha borrada no debe regenerarse');
    assert.equal(third.exists(), true, 'la siguiente ocurrencia debe conservarse');
    assert.equal(otherBranch.exists(), true, 'el turno de la otra sucursal no debe tocarse');
    assert.deepEqual(series.data().excludedDates, ['2026-12-15']);
    assert.equal(series.data().generatedThrough, '2026-12-22');
  });
});
