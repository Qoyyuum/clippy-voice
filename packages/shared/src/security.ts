const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function base64UrlToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}
function base64ToBytes(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}
async function importAesKey(keyBase64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", base64ToBytes(keyBase64) as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
}
export async function encryptSecret(plaintext: string, keyBase64: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await importAesKey(keyBase64);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(plaintext)));
  return `v1.${bytesToBase64Url(iv)}.${bytesToBase64Url(ciphertext)}`;
}
export async function decryptSecret(payload: string, keyBase64: string): Promise<string> {
  const [version, ivPart, ciphertextPart] = payload.split(".");
  if (version !== "v1" || !ivPart || !ciphertextPart) throw new Error("Unsupported encrypted secret payload");
  const key = await importAesKey(keyBase64);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: base64UrlToBytes(ivPart) as BufferSource }, key, base64UrlToBytes(ciphertextPart) as BufferSource);
  return decoder.decode(plaintext);
}
const pinIterations = 210_000;
export async function hashPin(pin: string): Promise<string> {
  if (!/^\d{4,8}$/.test(pin)) throw new Error("PIN must be 4 to 8 digits");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: pinIterations }, key, 256);
  return `pbkdf2.${pinIterations}.${bytesToBase64Url(salt)}.${bytesToBase64Url(new Uint8Array(bits))}`;
}
function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}
export async function verifyPin(pin: string, storedHash: string): Promise<boolean> {
  const [kind, iterationText, saltPart, hashPart] = storedHash.split(".");
  if (kind !== "pbkdf2" || !iterationText || !saltPart || !hashPart) return false;
  const iterations = Number(iterationText);
  if (!Number.isSafeInteger(iterations) || iterations < 100_000) return false;
  const key = await crypto.subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: base64UrlToBytes(saltPart) as BufferSource, iterations }, key, 256);
  return timingSafeEqual(new Uint8Array(bits), base64UrlToBytes(hashPart));
}
export function nowIso(): string {
  return new Date().toISOString();
}
export function newId(prefix: string): string {
  return `${prefix}_${bytesToBase64Url(crypto.getRandomValues(new Uint8Array(18)))}`;
}
export function monthKey(date = new Date()): string {
  return date.toISOString().slice(0, 7);
}
