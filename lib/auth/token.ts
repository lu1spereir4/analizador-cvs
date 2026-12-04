const COOKIE_NAME = 'analizador_session';
const developmentSecret = 'analizador-cvs-secret-key-32-chars-long';
const developmentPassword = 'admin123456';

function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (process.env.NODE_ENV === 'production' && (!secret || secret.length < 32 || secret === developmentSecret)) {
    throw new Error('A production SESSION_SECRET of at least 32 characters is required');
  }
  return secret || developmentSecret;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// Compute HMAC-SHA256 signature using standard Web Crypto API (Edge & Node compatible)
async function getCryptoKey(): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    'raw',
    enc.encode(getSessionSecret()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function createSessionToken(): Promise<string> {
  const key = await getCryptoKey();
  const payload = JSON.stringify({
    authenticated: true,
    issuedAt: Date.now(),
    expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000, // 30 days
  });
  const enc = new TextEncoder();
  const payloadBytes = enc.encode(payload);
  const signature = await crypto.subtle.sign('HMAC', key, payloadBytes);
  const b64Payload = bytesToBase64Url(payloadBytes);
  const b64Sig = bytesToBase64Url(new Uint8Array(signature));
  return `${b64Payload}.${b64Sig}`;
}

export async function verifySessionToken(token?: string | null): Promise<boolean> {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [b64Payload, b64Sig] = parts;

  try {
    const key = await getCryptoKey();
    const payloadBytes = base64UrlToBytes(b64Payload);
    const sigBytes = base64UrlToBytes(b64Sig);

    const isValid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes.buffer as ArrayBuffer,
      payloadBytes.buffer as ArrayBuffer
    );
    if (!isValid) return false;

    const payload = JSON.parse(new TextDecoder().decode(payloadBytes));
    if (!payload || payload.authenticated !== true) {
      return false;
    }
    if (
      typeof payload.expiresAt !== 'number' ||
      !Number.isFinite(payload.expiresAt) ||
      Date.now() > payload.expiresAt
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function checkPassword(password: string): boolean {
  const configuredPassword = process.env.APP_PASSWORD || developmentPassword;
  if (process.env.NODE_ENV === 'production' && configuredPassword.length < 16) {
    throw new Error('A production APP_PASSWORD of at least 16 characters is required');
  }
  const enc = new TextEncoder();
  const a = enc.encode(password);
  const b = enc.encode(configuredPassword);
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

export { COOKIE_NAME };
