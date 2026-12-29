import path from 'node:path';
import { getServerEnv } from '@/lib/env';
import { LocalStorageAdapter } from './local';
import { S3StorageAdapter } from './s3';
import type { StorageAdapter } from './types';

let cachedStorage: StorageAdapter | undefined;
let cachedSignature: string | undefined;

function storageSignature(): string {
  const env = getServerEnv();
  return [
    env.STORAGE_DRIVER,
    env.STORAGE_LOCAL_DIR,
    env.S3_BUCKET ?? '',
    env.S3_REGION,
    env.S3_ENDPOINT ?? '',
    String(env.S3_FORCE_PATH_STYLE),
  ].join('|');
}

/** Local signed URLs are signed with a key derived from the auth secret. */
export function getLocalStorageSigningSecret(): string {
  return `${getServerEnv().BETTER_AUTH_SECRET}:storage`;
}

/** Resolve the configured storage adapter (cached per configuration). */
export function getStorage(): StorageAdapter {
  const signature = storageSignature();
  if (cachedStorage && cachedSignature === signature) return cachedStorage;

  const env = getServerEnv();
  if (env.STORAGE_DRIVER === 's3') {
    if (!env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
      throw new Error('La configuración de almacenamiento S3 está incompleta.');
    }
    cachedStorage = new S3StorageAdapter({
      bucket: env.S3_BUCKET,
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
    });
  } else {
    cachedStorage = new LocalStorageAdapter({
      baseDir: path.resolve(process.cwd(), env.STORAGE_LOCAL_DIR),
      signingSecret: getLocalStorageSigningSecret(),
      publicBasePath: '/api/storage',
    });
  }
  cachedSignature = signature;
  return cachedStorage;
}

export function resetStorageForTests(): void {
  cachedStorage = undefined;
  cachedSignature = undefined;
}

export type { SignedUrlOptions, StorageAdapter } from './types';
export { LocalStorageAdapter, verifyLocalSignature } from './local';
export { S3StorageAdapter } from './s3';
