export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(hex.length / 2);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return out;
}

export function randomHex(byteLen: number): string {
  const bytes = new Uint8Array(new ArrayBuffer(byteLen));
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const buffer = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data as BufferSource);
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
    new TextEncoder().encode(password) as BufferSource,
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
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
  return pbkdf2Derive("kek:" + apin, saltHex, PBKDF2_ITERATIONS, 256);
}

export function generateRecoveryKey(): string {
  return randomHex(32);
}

export async function hashRecoveryKey(recoveryKey: string): Promise<string> {
  return sha256Hex(recoveryKey);
}

// ---------- AES-256-GCM envelope encryption ----------

async function importAesKey(rawHex: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    hexToBytes(rawHex) as BufferSource,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function generateDekHex(): Promise<string> {
  return randomHex(32);
}

export async function encryptWithDek(
  plaintext: string,
  dekHex: string
): Promise<{ ciphertext: string; iv: string; authTag: string }> {
  const key = await importAesKey(dekHex);
  const ivBytes = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(ivBytes);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: ivBytes as BufferSource, tagLength: 128 },
    key,
    new TextEncoder().encode(plaintext) as BufferSource
  );
  const cipherBytes = new Uint8Array(cipherBuf);
  const tagBytes = cipherBytes.slice(cipherBytes.length - 16);
  const ctBytes = cipherBytes.slice(0, cipherBytes.length - 16);

  return {
    ciphertext: bytesToBase64(ctBytes),
    iv: bytesToBase64(ivBytes),
    authTag: bytesToBase64(tagBytes),
  };
}

export async function decryptWithDek(
  ciphertextB64: string,
  ivB64: string,
  authTagB64: string,
  dekHex: string
): Promise<string> {
  const key = await importAesKey(dekHex);
  const ct = base64ToBytes(ciphertextB64);
  const iv = base64ToBytes(ivB64);
  const tag = base64ToBytes(authTagB64);

  const combinedBuf = new ArrayBuffer(ct.length + tag.length);
  const combined = new Uint8Array(combinedBuf);
  combined.set(ct, 0);
  combined.set(tag, ct.length);

  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv as BufferSource, tagLength: 128 },
    key,
    combined as BufferSource
  );
  return new TextDecoder().decode(plainBuf);
}

export async function encryptDekWithKek(
  dekHex: string,
  kekHex: string
): Promise<{ encryptedDek: string; iv: string; authTag: string }> {
  const res = await encryptWithDek(dekHex, kekHex);
  return {
    encryptedDek: res.ciphertext,
    iv: res.iv,
    authTag: res.authTag,
  };
}

export async function decryptDekWithKek(
  encryptedDek: string,
  iv: string,
  authTag: string,
  kekHex: string
): Promise<string> {
  return decryptWithDek(encryptedDek, iv, authTag, kekHex);
}