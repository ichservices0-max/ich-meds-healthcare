import crypto from 'crypto';
import { bucket } from '../lib/firebase';

const DEFAULT_SIGNED_URL_TTL_SECONDS = 300; // 5 minutes

const getSigningSecret = (): string => {
  const secret = process.env.DOCUMENT_SIGNING_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('DOCUMENT_SIGNING_SECRET or JWT_SECRET must be configured.');
  }
  return secret;
};

const computeSignature = (filePath: string, expiresMs: number): string => {
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(`${filePath}:${expiresMs}`)
    .digest('hex');
};

/**
 * Generates a short-lived HMAC-signed local upload path (e.g. /uploads/file.pdf?expires=...&sig=...).
 * Only signs paths under /uploads/.
 */
export const signLocalUploadPath = (
  fileUrl: string | null | undefined,
  ttlSeconds: number = DEFAULT_SIGNED_URL_TTL_SECONDS,
): string | null => {
  if (!fileUrl || typeof fileUrl !== 'string') return null;
  if (!fileUrl.startsWith('/uploads/')) return fileUrl;

  const cleanPath = fileUrl.split('?')[0];
  const expiresMs = Date.now() + ttlSeconds * 1000;
  const sig = computeSignature(cleanPath, expiresMs);
  return `${cleanPath}?expires=${expiresMs}&sig=${sig}`;
};

/**
 * Verifies a short-lived HMAC-signed local upload path using constant-time comparison.
 */
export const verifyLocalUploadSignature = (
  filePath: string,
  expiresRaw: unknown,
  sigRaw: unknown,
): { valid: boolean; expired: boolean } => {
  if (typeof expiresRaw !== 'string' || typeof sigRaw !== 'string') {
    return { valid: false, expired: false };
  }

  const expiresMs = Number(expiresRaw);
  if (!Number.isFinite(expiresMs) || expiresMs <= 0) {
    return { valid: false, expired: false };
  }

  const expected = computeSignature(filePath, expiresMs);
  const actualBuf = Buffer.from(sigRaw, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');

  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return { valid: false, expired: false };
  }

  if (Date.now() > expiresMs) {
    return { valid: false, expired: true };
  }

  return { valid: true, expired: false };
};

/**
 * Extracts a private GCS object key from either a stored object key (doctors/documents/...)
 * or a legacy https://storage.googleapis.com/<bucket>/<key> URL.
 */
export const extractGcsObjectPath = (storedValue: string): string | null => {
  if (!storedValue || typeof storedValue !== 'string') return null;

  if (storedValue.startsWith('doctors/documents/')) {
    return storedValue;
  }

  const gcsPrefix = 'https://storage.googleapis.com/';
  if (storedValue.startsWith(gcsPrefix)) {
    const rest = storedValue.slice(gcsPrefix.length);
    const firstSlash = rest.indexOf('/');
    if (firstSlash === -1) return null;
    const objectPath = rest.slice(firstSlash + 1).split('?')[0];
    return objectPath || null;
  }

  return null;
};

/**
 * Generates a short-lived V4 GCS signed URL for a private verification document.
 */
export const getSignedGcsReadUrl = async (
  storedValue: string,
  ttlSeconds: number = DEFAULT_SIGNED_URL_TTL_SECONDS,
): Promise<string | null> => {
  const objectPath = extractGcsObjectPath(storedValue);
  if (!objectPath || !bucket) {
    return null;
  }

  try {
    const file = bucket.file(objectPath);
    const [signedUrl] = await file.getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + ttlSeconds * 1000,
    });
    return typeof signedUrl === 'string' ? signedUrl : null;
  } catch {
    return null;
  }
};

/**
 * Converts stored doctor verification document references into short-lived signed URLs
 * for authorized admin/owner access without exposing storage credentials or permanent public URLs.
 */
export const signDoctorDocuments = async (
  documents: unknown,
  ttlSeconds: number = DEFAULT_SIGNED_URL_TTL_SECONDS,
): Promise<Record<string, string | null> | null> => {
  if (!documents || typeof documents !== 'object' || Array.isArray(documents)) {
    return null;
  }

  const result: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(documents as Record<string, unknown>)) {
    if (typeof value !== 'string' || !value) {
      result[key] = null;
      continue;
    }
    const signed = await getSignedGcsReadUrl(value, ttlSeconds);
    // Preserve non-GCS placeholder values in local/dev environments; never return raw GCS keys without signing if bucket exists
    if (signed) {
      result[key] = signed;
    } else if (extractGcsObjectPath(value)) {
      result[key] = null;
    } else {
      result[key] = value;
    }
  }
  return result;
};
