export interface SignedUrlOptions {
  /** Link lifetime in seconds (default 15 minutes). */
  expiresInSeconds?: number;
  /** Ask the storage backend to send Content-Disposition: attachment. */
  downloadFileName?: string;
}

/**
 * Storage abstraction for binary attachments. Adapters store bytes outside
 * PostgreSQL and expose time-limited signed URLs instead of public objects.
 */
export interface StorageAdapter {
  put(key: string, data: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  getSignedUrl(key: string, options?: SignedUrlOptions): Promise<string>;
}
