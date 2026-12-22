const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function importKey(keyBase64: string): Promise<CryptoKey> {
  const raw = base64ToBytes(keyBase64);
  if (raw.length !== 32) throw new Error('BYOK_ENCRYPTION_KEY 32 byte (base64) olmalidir');
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/** Kullanici API anahtarini AES-GCM ile sifreler. Cikti: `v1.<iv>.<ciphertext>` (base64). */
export async function encryptSecret(plainText: string, keyBase64: string): Promise<string> {
  const key = await importKey(keyBase64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(plainText));
  return `v1.${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(cipher))}`;
}

export async function decryptSecret(payload: string, keyBase64: string): Promise<string> {
  const parts = payload.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') throw new Error('Sifreli veri bicimi gecersiz');
  const iv = base64ToBytes(parts[1]!);
  const data = base64ToBytes(parts[2]!);
  const key = await importKey(keyBase64);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
  return decoder.decode(plain);
}

/** Arayuzde gosterilecek ipucu: anahtarin son 4 karakteri. */
export function keyHint(apiKey: string): string {
  const t = apiKey.trim();
  if (t.length <= 4) return '****';
  return `****${t.slice(-4)}`;
}
