import crypto from 'node:crypto';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function encodeBase32(bytes: Buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
      value &= (1 << bits) - 1;
    }
  }
  if (bits > 0) output += BASE32[(value << (5 - bits)) & 31];
  return output;
}

function decodeBase32(secret: string) {
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (const char of secret.toUpperCase().replace(/=+$/u, '').replace(/\s+/gu, '')) {
    const digit = BASE32.indexOf(char);
    if (digit < 0) throw new Error('INVALID_RECOVERY_SECRET');
    value = (value << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 255);
      bits -= 8;
      value &= (1 << bits) - 1;
    }
  }
  return Buffer.from(output);
}

export function createRecoverySecret() {
  return encodeBase32(crypto.randomBytes(20));
}

export function generateTotpCode(secret: string, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = crypto.createHmac('sha1', decodeBase32(secret)).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(
  secret: string,
  code: string,
  lastStep: bigint | null,
  nowMs = Date.now(),
) {
  const current = Math.floor(nowMs / 30_000);
  const used = lastStep === null ? -1 : Number(lastStep);
  for (const step of [current - 1, current, current + 1]) {
    if (step <= used) continue;
    const expected = Buffer.from(generateTotpCode(secret, step));
    const actual = Buffer.from(code);
    if (expected.length === actual.length && crypto.timingSafeEqual(expected, actual)) return step;
  }
  return null;
}

export function recoveryOtpAuthUri(secret: string, email: string) {
  const label = encodeURIComponent(`Hyper Cloud:${email}`);
  const issuer = encodeURIComponent('Hyper Cloud');
  return `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}