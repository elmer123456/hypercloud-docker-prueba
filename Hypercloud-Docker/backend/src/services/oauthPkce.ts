import { createHash, randomBytes } from 'node:crypto';

const VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;

export type PkcePair = {
  verifier: string;
  challenge: string;
};

export function createPkcePair(): PkcePair {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createPkceChallenge(verifier) };
}

export function createPkceChallenge(verifier: string): string {
  if (!VERIFIER_PATTERN.test(verifier)) {
    throw new Error('Invalid PKCE code verifier.');
  }
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}