// Client-side cryptography for Applify
// Uses Web Crypto API (available in modern browsers, including Android Chrome)

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return out;
}

export function randomHex(byteLen: number): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(digest));
}

export async function pbkdf2Derive(
  password: string,
  saltHex: string,
  iterations: number,
  bitLength: number
): Promise<string> {
  const salt = hexToBytes(saltHex);
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    bitLength
  );
  return bytesToHex(new Uint8Array(bits));
}

export const PBKDF2_ITERATIONS = 600_000;

export async function deriveApinVerifier(
  apin: string,
  saltHex: string
): Promise<string> {
  return pbkdf2Derive(apin, saltHex, PBKDF2_ITERATIONS, 256);
}

export async function deriveKek(
  apin: string,
  saltHex: string
): Promise<string> {
  // Different purpose: derive with a prefix to keep verifier and KEK distinct
  return pbkdf2Derive("kek:" + apin, saltHex, PBKDF2_ITERATIONS, 256);
}

export function generateRecoveryKey(): string {
  // 32 random bytes -> 64 hex chars
  return randomHex(32);
}

export async function hashRecoveryKey(recoveryKey: string): Promise<string> {
  return sha256Hex(recoveryKey);
}