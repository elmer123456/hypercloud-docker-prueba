const encoder = new TextEncoder();
const decoder = new TextDecoder();
const PBKDF2_ITERATIONS = 600_000;
const CHECK_TEXT = 'hyper-cloud-vault-check-v1';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function fromBase64Url(text: string): Uint8Array {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - text.length % 4) % 4);
  const binary = atob(base64);
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
function bufferSource(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function deriveKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: bufferSource(salt), iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export function createManagedVaultKeyMaterial(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function importManagedVaultKey(encodedKey: string): Promise<CryptoKey> {
  const keyBytes = fromBase64Url(encodedKey);
  if (keyBytes.length !== 32) throw new Error('La clave de la bóveda no es válida.');
  return crypto.subtle.importKey('raw', bufferSource(keyBytes), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptText(key: CryptoKey, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: bufferSource(iv) }, key, encoder.encode(text));
  return `v1.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(encrypted))}`;
}
async function decryptText(key: CryptoKey, ciphertext: string): Promise<string> {
  const [version, ivText, encryptedText] = ciphertext.split('.');
  if (version !== 'v1' || !ivText || !encryptedText) throw new Error('Copia cifrada inválida');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bufferSource(fromBase64Url(ivText)) }, key, bufferSource(fromBase64Url(encryptedText)));
  return decoder.decode(plain);
}

export async function createVaultMaterial(passphrase: string) {
  if (passphrase.trim().length < 12) throw new Error('Usa una clave maestra de 12 caracteres o más.');
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const salt = toBase64Url(saltBytes);
  const key = await deriveKey(passphrase, saltBytes);
  const checkCiphertext = await encryptText(key, CHECK_TEXT);
  return { salt, checkCiphertext, key };
}

export async function unlockVault(passphrase: string, config: { salt: string; checkCiphertext: string }): Promise<CryptoKey> {
  if (passphrase.length < 1) throw new Error('Escribe tu clave maestra.');
  const key = await deriveKey(passphrase, fromBase64Url(config.salt));
  const check = await decryptText(key, config.checkCiphertext);
  if (check !== CHECK_TEXT) throw new Error('La clave maestra no coincide.');
  return key;
}

export type VaultSecret = { username: string; password: string; totpSecret: string; notes: string };
export function emptyVaultSecret(): VaultSecret { return { username: '', password: '', totpSecret: '', notes: '' }; }
export async function encryptVaultSecret(key: CryptoKey, secret: VaultSecret): Promise<string> {
  return encryptText(key, JSON.stringify(secret));
}
export async function decryptVaultSecret(key: CryptoKey, ciphertext: string): Promise<VaultSecret> {
  const value = JSON.parse(await decryptText(key, ciphertext));
  return {
    username: typeof value.username === 'string' ? value.username : '',
    password: typeof value.password === 'string' ? value.password : '',
    totpSecret: typeof value.totpSecret === 'string' ? value.totpSecret : '',
    notes: typeof value.notes === 'string' ? value.notes : '',
  };
}

function totpOptions(value: string) {
  const input = value.trim();
  let secret = input, algorithm = 'SHA-1', digits = 6, period = 30;
  if (/^otpauth:\/\//i.test(input)) {
    const uri = new URL(input);
    if (uri.protocol !== 'otpauth:' || uri.hostname.toLowerCase() !== 'totp') throw new Error('El código 2FA debe ser TOTP (otpauth://totp).');
    secret = uri.searchParams.get('secret') || '';
    algorithm = (uri.searchParams.get('algorithm') || 'SHA1').toUpperCase().replace('SHA', 'SHA-');
    digits = Number(uri.searchParams.get('digits') || 6);
    period = Number(uri.searchParams.get('period') || 30);
  }
  secret = secret.replace(/[\s=-]/g, '').toUpperCase();
  if (!secret || !/^[A-Z2-7]+$/.test(secret)) throw new Error('El secreto 2FA no parece Base32 ni una URI otpauth válida.');
  if (!['SHA-1', 'SHA-256', 'SHA-512'].includes(algorithm)) throw new Error('Algoritmo 2FA no compatible.');
  if (![6, 8].includes(digits) || ![30, 60].includes(period)) throw new Error('Formato TOTP no compatible.');
  return { secret, algorithm, digits, period };
}

function decodeBase32(secret: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const char of secret) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) throw new Error('Secreto Base32 inválido.');
    value = (value << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >> bits) & 255);
      value &= (1 << bits) - 1;
    }
  }
  if (out.length < 10) throw new Error('El secreto 2FA es demasiado corto.');
  return Uint8Array.from(out);
}

export function totpRemaining(secret: string, now = Date.now()): number {
  const { period } = totpOptions(secret);
  return period - (Math.floor(now / 1000) % period);
}

export async function generateTotp(secretInput: string, now = Date.now()): Promise<string> {
  const { secret, algorithm, digits, period } = totpOptions(secretInput);
  const counter = BigInt(Math.floor(now / 1000 / period));
  const message = new Uint8Array(8);
  let n = counter;
  for (let i = 7; i >= 0; i--) { message[i] = Number(n & 255n); n >>= 8n; }
  const key = await crypto.subtle.importKey('raw', bufferSource(decodeBase32(secret)), { name: 'HMAC', hash: algorithm }, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, bufferSource(message)));
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) | ((digest[offset + 1] & 0xff) << 16) | ((digest[offset + 2] & 0xff) << 8) | (digest[offset + 3] & 0xff);
  return String(binary % (10 ** digits)).padStart(digits, '0');
}

export function validTotpInput(value: string): boolean {
  if (!value.trim()) return true;
  try { totpOptions(value); decodeBase32(totpOptions(value).secret); return true; } catch { return false; }
}
