import test from 'node:test';
import assert from 'node:assert/strict';
import { createPkceChallenge, createPkcePair } from '../src/services/oauthPkce.js';

test('PKCE pairs use a high-entropy verifier and S256-compatible challenge', () => {
  const first = createPkcePair();
  const second = createPkcePair();
  assert.match(first.verifier, /^[A-Za-z0-9._~-]{43,128}$/);
  assert.match(first.challenge, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first.verifier, second.verifier);
  assert.equal(first.challenge, createPkceChallenge(first.verifier));
});

test('invalid PKCE verifiers are rejected', () => {
  assert.throws(() => createPkceChallenge('short'));
  assert.throws(() => createPkceChallenge('v'.repeat(129)));
  assert.throws(() => createPkceChallenge('x'.repeat(42) + '+'));
});