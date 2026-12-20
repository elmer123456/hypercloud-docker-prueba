import test from 'node:test';
import assert from 'node:assert/strict';
import { isQuotaRetry, retryAfterDelayMs, retryDelayMs } from '../src/lib/uploadRetry.js';

test('Retry-After in seconds is honored and capped', () => {
  assert.equal(retryAfterDelayMs({ response: { headers: { 'retry-after': '3' } } }, 0), 3000);
  assert.equal(
    retryAfterDelayMs({ response: { headers: { 'retry-after': '9999' } } }, 0),
    5 * 60 * 1000,
  );
});

test('Retry-After HTTP dates are parsed', () => {
  const now = Date.UTC(2026, 0, 1, 0, 0, 0);
  assert.equal(
    retryAfterDelayMs({ response: { headers: { 'retry-after': 'Thu, 01 Jan 2026 00:00:04 GMT' } } }, now),
    4000,
  );
});

test('invalid or past Retry-After falls back to exponential delay', () => {
  assert.equal(retryDelayMs({ response: { headers: { 'retry-after': 'not a date' } } }, 2, 0, () => 0), 4000);
  assert.equal(retryDelayMs({ response: { headers: { 'retry-after': '0' } } }, 0, 0, () => 0), 250);
});

test('quota retry classification covers throttling and temporary service saturation', () => {
  assert.equal(isQuotaRetry({ response: { status: 429 } }), true);
  assert.equal(isQuotaRetry({ response: { status: 503 } }), true);
  assert.equal(isQuotaRetry({ response: { status: 500 } }), false);
});