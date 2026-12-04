/**
 * Pure Web Crypto RFC 6238 TOTP (HMAC-SHA1, 6 digits, 30-second window) and
 * single-use hashed recovery codes. Zero external or paid dependencies.
 */
import { sha256Hex } from './password';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

export function base32Decode(raw: string): Uint8Array {
  const cleaned = raw.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function generateTotpSecret(): string {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return base32Encode(bytes);
}

export function buildTotpOtpauthUri(secret: string, username: string, issuer = 'TCG Workspace'): string {
  const label = encodeURIComponent(`${issuer}:${username}`);
  const iss = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${iss}&algorithm=SHA1&digits=6&period=30`;
}

export async function computeTotpCode(secret: string, nowMs = Date.now(), stepOffset = 0): Promise<string> {
  const keyBytes = base32Decode(secret);
  const counter = Math.floor(nowMs / 30_000) + stepOffset;
  const msg = new Uint8Array(8);
  let v = counter;
  for (let i = 7; i >= 0; i--) {
    msg[i] = v & 0xff;
    v = Math.floor(v / 256);
  }
  const key = await crypto.subtle.importKey('raw', keyBytes as BufferSource, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const offset = sig[sig.length - 1]! & 0x0f;
  const binary =
    ((sig[offset]! & 0x7f) << 24) |
    ((sig[offset + 1]! & 0xff) << 16) |
    ((sig[offset + 2]! & 0xff) << 8) |
    (sig[offset + 3]! & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

export async function verifyTotpCode(secret: string, code: string, nowMs = Date.now()): Promise<boolean> {
  const norm = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(norm)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = await computeTotpCode(secret, nowMs, offset);
    let diff = 0;
    for (let i = 0; i < 6; i++) diff |= norm.charCodeAt(i) ^ expected.charCodeAt(i);
    if (diff === 0) return true;
  }
  return false;
}

export async function generateRecoveryCodes(count = 8): Promise<{ plain: string[]; hashes: string[] }> {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const plain: string[] = [];
  const hashes: string[] = [];
  for (let i = 0; i < count; i++) {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    const raw = [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4)}`;
    plain.push(formatted);
    hashes.push(await sha256Hex(formatted.replace(/-/g, '').toUpperCase()));
  }
  return { plain, hashes };
}

export async function consumeRecoveryCode(
  storedHashes: readonly string[],
  inputCode: string,
): Promise<{ matched: boolean; remaining: string[] }> {
  const norm = inputCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (norm.length < 6) return { matched: false, remaining: [...storedHashes] };
  const digest = await sha256Hex(norm);
  const idx = storedHashes.findIndex((h) => h === digest);
  if (idx < 0) return { matched: false, remaining: [...storedHashes] };
  return { matched: true, remaining: storedHashes.filter((_, i) => i !== idx) };
}

/** Generates a strong temporary password guaranteed to satisfy uppercase, lowercase, digit, and symbol rules. */
export function generateTemporaryPassword(length = 16): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const syms = '!@#$%&*-_+=';
  const all = upper + lower + digits + syms;
  const randIdx = (n: number) => {
    const b = new Uint32Array(1);
    crypto.getRandomValues(b);
    return b[0]! % n;
  };
  const chars = [
    upper[randIdx(upper.length)]!,
    upper[randIdx(upper.length)]!,
    lower[randIdx(lower.length)]!,
    lower[randIdx(lower.length)]!,
    digits[randIdx(digits.length)]!,
    digits[randIdx(digits.length)]!,
    syms[randIdx(syms.length)]!,
    syms[randIdx(syms.length)]!,
  ];
  const target = Math.max(12, Math.min(32, length));
  while (chars.length < target) chars.push(all[randIdx(all.length)]!);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randIdx(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join('');
}
