import assert from 'node:assert/strict';
import test from 'node:test';
import { ReservationLedger } from '../src/services/reservationLedger.js';

test('release is idempotent and cannot release another upload reservation', () => {
  const ledger = new ReservationLedger();
  ledger.reserve('account-a', 10n, 'upload-a');
  ledger.reserve('account-a', 20n, 'upload-b');

  assert.equal(ledger.reserved('account-a'), 30n);
  assert.equal(ledger.release('upload-a'), true);
  assert.equal(ledger.release('upload-a'), false);
  assert.equal(ledger.reserved('account-a'), 20n);
  assert.equal(ledger.release('upload-b'), true);
  assert.equal(ledger.reserved('account-a'), 0n);
});

test('expired leases stop counting toward available capacity', () => {
  let now = 1_000;
  const ledger = new ReservationLedger(100, () => now, () => 'generated-id');
  ledger.reserve('account-a', 25n, 'upload-a');

  now += 99;
  assert.equal(ledger.reserved('account-a'), 25n);
  assert.equal(ledger.renew('upload-a'), true);
  now += 99;
  assert.equal(ledger.reserved('account-a'), 25n);
  now += 2;
  assert.equal(ledger.reserved('account-a'), 0n);
  assert.equal(ledger.renew('upload-a'), false);
});

test('batch reservation validates caps atomically across accounts', () => {
  const ledger = new ReservationLedger();
  ledger.reserve('account-a', 70n, 'existing');

  const accepted = ledger.reserveBatchIfWithin(
    [
      { id: 'new-a', accountId: 'account-a', bytes: 31n },
      { id: 'new-b', accountId: 'account-b', bytes: 20n },
    ],
    new Map([
      ['account-a', 100n],
      ['account-b', 50n],
    ]),
  );

  assert.equal(accepted, false);
  assert.equal(ledger.reserved('account-a'), 70n);
  assert.equal(ledger.reserved('account-b'), 0n);
});

test('batch reservation commits all leases when every cap fits', () => {
  const ledger = new ReservationLedger();
  const accepted = ledger.reserveBatchIfWithin(
    [
      { id: 'new-a', accountId: 'account-a', bytes: 70n },
      { id: 'new-b', accountId: 'account-a', bytes: 20n },
      { id: 'new-c', accountId: 'account-b', bytes: 10n },
    ],
    new Map([
      ['account-a', 100n],
      ['account-b', 10n],
    ]),
  );

  assert.equal(accepted, true);
  assert.equal(ledger.reserved('account-a'), 90n);
  assert.equal(ledger.reserved('account-b'), 10n);
});

test('reusing a lease id with different bytes is rejected', () => {
  const ledger = new ReservationLedger();
  ledger.reserve('account-a', 10n, 'upload-a');
  assert.throws(() => ledger.reserve('account-a', 11n, 'upload-a'), /lease conflict/iu);
  assert.throws(() => ledger.reserve('account-a', -1n, 'upload-b'), /cannot be negative/iu);
});