export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');
export interface StoredObject {
  key: string;
  bytes: number;
  contentType: string;
}
/** Keys are tenant-scoped by the caller; adapters must keep every object private. */
export interface ObjectStorage {
  createUpload(input: {
    key: string;
    contentType: string;
    maximumBytes: number;
    expiresInSeconds: number;
  }): Promise<{ url: string; method: 'PUT'; headers: Record<string, string> }>;
  head(key: string): Promise<StoredObject | null>;
  read(key: string, signal: AbortSignal): AsyncIterable<Uint8Array>;
  put(input: { key: string; contentType: string; body: Uint8Array }): Promise<StoredObject>;
  remove(keys: readonly string[]): Promise<void>;
}
