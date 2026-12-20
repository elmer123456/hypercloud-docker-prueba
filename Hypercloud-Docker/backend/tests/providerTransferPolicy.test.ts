import test from 'node:test';
import assert from 'node:assert/strict';
import {
  providerTransferPolicy,
  selectUploadMode,
  supportsBrowserMultipartUpload,
  supportsBrowserResumableUpload,
} from '../src/services/providerTransferPolicy.js';

const threshold = 5 * 1024 * 1024;

test('only the verified Google Drive flow is enabled for browser resumable uploads', () => {
  assert.equal(supportsBrowserResumableUpload('GDRIVE'), true);
  assert.equal(supportsBrowserResumableUpload('DRIME'), false);
  assert.equal(supportsBrowserResumableUpload('unknown-provider'), false);
  assert.equal(supportsBrowserResumableUpload('toString'), false);
  assert.equal(supportsBrowserMultipartUpload('DRIME'), true);
  assert.equal(supportsBrowserMultipartUpload('MEGA'), false);
  assert.equal(supportsBrowserMultipartUpload('unknown-provider'), false);
  assert.equal(providerTransferPolicy.GDRIVE.providerSideCopy, false);
});

test('upload mode is selected from provider capability and size', () => {
  assert.equal(selectUploadMode('GDRIVE', threshold, threshold), 'direct');
  assert.equal(selectUploadMode('GDRIVE', threshold - 1, threshold), 'simple');
  assert.equal(selectUploadMode('DRIME', threshold, threshold), 'direct-multipart');
  assert.equal(selectUploadMode('MEGA', threshold, threshold), 'multipart');
  assert.equal(selectUploadMode('MEGA', 0, threshold), 'simple');
});

test('unknown providers and invalid sizes fail closed', () => {
  assert.throws(() => selectUploadMode('UNVERIFIED', 1, threshold));
  assert.throws(() => selectUploadMode('toString', 1, threshold));
  assert.throws(() => selectUploadMode('GDRIVE', -1, threshold));
  assert.throws(() => selectUploadMode('GDRIVE', 1, 0));
});