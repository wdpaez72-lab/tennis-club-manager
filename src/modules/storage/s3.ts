import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl as presignS3 } from '@aws-sdk/s3-request-presigner';
import { assertSafeStorageKey } from './keys';
import type { SignedUrlOptions, StorageAdapter } from './types';

export interface S3StorageOptions {
  bucket: string;
  region: string;
  endpoint?: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

const MAX_SIGNED_URL_SECONDS = 7 * 24 * 60 * 60;

/**
 * S3-compatible object storage adapter (AWS S3, Cloudflare R2, MinIO, etc.).
 * The S3 client is created lazily so local/test environments configured with
 * `STORAGE_DRIVER=local` never touch AWS credentials.
 */
export class S3StorageAdapter implements StorageAdapter {
  private readonly bucket: string;
  private readonly client: S3Client;

  constructor(options: S3StorageOptions) {
    this.bucket = options.bucket;
    this.client = new S3Client({
      region: options.region,
      endpoint: options.endpoint,
      forcePathStyle: options.forcePathStyle,
      credentials: {
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
      },
    });
  }

  async put(key: string, data: Uint8Array, contentType: string): Promise<void> {
    assertSafeStorageKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: data,
        ContentType: contentType,
      }),
    );
  }

  async get(key: string): Promise<Buffer> {
    assertSafeStorageKey(key);
    const output = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!output.Body) {
      throw new Error(`El objeto "${key}" no tiene contenido.`);
    }
    return Buffer.from(await output.Body.transformToByteArray());
  }

  async delete(key: string): Promise<void> {
    assertSafeStorageKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async getSignedUrl(key: string, options: SignedUrlOptions = {}): Promise<string> {
    assertSafeStorageKey(key);
    const expiresIn = Math.min(
      Math.max(1, Math.trunc(options.expiresInSeconds ?? 900)),
      MAX_SIGNED_URL_SECONDS,
    );
    const safeName = options.downloadFileName?.replace(/["\\\r\n]/g, '_');
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ...(safeName ? { ResponseContentDisposition: `attachment; filename="${safeName}"` } : {}),
    });
    return presignS3(this.client, command, { expiresIn });
  }
}
