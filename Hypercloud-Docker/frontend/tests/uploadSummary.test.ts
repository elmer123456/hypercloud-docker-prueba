import test from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateRemainingSeconds,
  formatEta,
  summarizeUploads,
  uploadedBytesSoFar,
} from '../src/lib/uploadSummary.js';

test('upload summary counts active, queued, paused, complete, and failed files', () => {
  const result = summarizeUploads([
    { status: 'uploading', progress: 50, sizeBytes: 10_000 },
    { status: 'queued', progress: 0, sizeBytes: 1_000 },
    { status: 'paused', progress: 25, sizeBytes: 2_000 },
    { status: 'done', progress: 100, sizeBytes: 500 },
    { status: 'error', progress: 0, sizeBytes: 100 },
  ]);

  assert.equal(result.total, 5);
  assert.equal(result.uploading, 1);
  assert.equal(result.queued, 1);
  assert.equal(result.paused, 1);
  assert.equal(result.done, 1);
  assert.equal(result.error, 1);
  assert.equal(result.remaining, 4);
  assert.equal(result.remainingTransferBytes, 7_500);
});

test('finalizing files are not given a fabricated transfer ETA', () => {
  const result = summarizeUploads([
    { status: 'uploading', phase: 'finalizing', progress: 99, sizeBytes: 10_000 },
  ]);
  assert.equal(result.finalizing, 1);
  assert.equal(result.remainingTransferBytes, 0);
  assert.equal(estimateRemainingSeconds(result.remainingTransferBytes, 500), null);
});

test('unknown remaining file sizes suppress ETA', () => {
  const result = summarizeUploads([
    { status: 'queued', progress: 0 },
  ]);
  assert.equal(result.hasUnknownRemainingSize, true);
});

test('ETA is calculated only from a positive measured rate', () => {
  assert.equal(estimateRemainingSeconds(12_000, 3_000), 4);
  assert.equal(estimateRemainingSeconds(12_000, 0), null);
  assert.equal(estimateRemainingSeconds(Number.NaN, 1), null);
  assert.equal(formatEta(1), '≈ 1 s');
  assert.equal(formatEta(75), '≈ 1 min 15 s');
});

test('bytes transferred include completed and finalizing files', () => {
  assert.equal(uploadedBytesSoFar([
    { status: 'done', progress: 100, sizeBytes: 1_000 },
    { status: 'uploading', phase: 'finalizing', progress: 99, sizeBytes: 2_000 },
    { status: 'uploading', phase: 'sending', progress: 50, sizeBytes: 2_000 },
  ]), 4_000);
});