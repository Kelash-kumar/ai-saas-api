import { Injectable } from '@nestjs/common';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile, open, link, unlink, rm } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AuthConfig } from '../config/auth-config.service';
import type { ObjectStorage, StoredObject } from './object-storage.port';

const id = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const prefixPattern = new RegExp(`^workspaces/${id}/bots/${id}/sources/${id}$`, 'i');
const keyPattern = new RegExp(
  `^workspaces/${id}/bots/${id}/sources/${id}/revisions/[1-9][0-9]*/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$`,
  'i',
);
interface UploadClaim {
  key: string;
  contentType: string;
  maximumBytes: number;
  expires: number;
}

@Injectable()
export class LocalObjectStorage implements ObjectStorage {
  readonly root = resolve(process.cwd(), '.local', 'knowledge');
  private readonly signingKey: Buffer;
  constructor(config: AuthConfig) {
    this.signingKey = createHmac('sha256', config.settings.csrfKey)
      .update('knowledge-upload-v1')
      .digest();
  }
  private path(key: string): string {
    if (
      !keyPattern.test(key) &&
      !new RegExp(`^workspaces/${id}/usage/${id}\\.json$`, 'i').test(key)
    )
      throw new Error('Invalid private object key');
    const path = resolve(this.root, key);
    if (!path.startsWith(this.root + sep)) throw new Error('Invalid storage boundary');
    return path;
  }
  createUpload(
    input: Parameters<ObjectStorage['createUpload']>[0],
  ): ReturnType<ObjectStorage['createUpload']> {
    this.path(input.key);
    const claim: UploadClaim = {
      key: input.key,
      contentType: input.contentType,
      maximumBytes: input.maximumBytes,
      expires: Date.now() + input.expiresInSeconds * 1000,
    };
    const payload = Buffer.from(JSON.stringify(claim)).toString('base64url');
    const token =
      payload + '.' + createHmac('sha256', this.signingKey).update(payload).digest('base64url');
    const parts = input.key.split('/');
    return Promise.resolve({
      url: `/api/v1/workspaces/${parts[1]}/bots/${parts[3]}/sources/${parts[5]}/upload`,
      method: 'PUT',
      headers: { 'Content-Type': input.contentType, 'X-Upload-Token': token },
    });
  }
  verifyUpload(token: string, key: string, contentType: string, maximumBytes: number): void {
    if (token.length > 8192) throw new Error('Invalid upload permission');
    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error('Invalid upload permission');
    const expected = createHmac('sha256', this.signingKey).update(parts[0]).digest();
    const supplied = Buffer.from(parts[1], 'base64url');
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
      throw new Error('Invalid upload permission');
    const claim = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as UploadClaim;
    if (
      claim.key !== key ||
      claim.contentType !== contentType ||
      claim.maximumBytes !== maximumBytes ||
      !Number.isSafeInteger(claim.expires) ||
      claim.expires <= Date.now()
    )
      throw new Error('Upload permission expired or mismatched');
  }
  async head(key: string): Promise<StoredObject | null> {
    const path = this.path(key);
    try {
      const metadata = JSON.parse(await readFile(path + '.meta.json', 'utf8')) as StoredObject;
      const details = await stat(path);
      if (metadata.key !== key || metadata.bytes !== details.size || !details.isFile())
        throw new Error('Private object metadata mismatch');
      return metadata;
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
        return null;
      throw error;
    }
  }
  async *read(key: string, signal: AbortSignal): AsyncIterable<Uint8Array> {
    signal.throwIfAborted();
    if (!(await this.head(key))) throw new Error('Private object unavailable');
    const stream: AsyncIterable<unknown> = createReadStream(this.path(key), { signal });
    for await (const chunk of stream) {
      if (!(chunk instanceof Uint8Array)) throw new Error('Invalid object stream');
      yield chunk;
    }
  }
  put(input: Parameters<ObjectStorage['put']>[0]): Promise<StoredObject> {
    return this.receive(
      input.key,
      Readable.from([input.body]),
      input.contentType,
      input.body.byteLength,
      AbortSignal.timeout(30000),
    );
  }
  async receive(
    key: string,
    body: Readable,
    contentType: string,
    expectedBytes: number,
    signal: AbortSignal,
  ): Promise<StoredObject> {
    const path = this.path(key);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const temporary = path + '.' + randomUUID() + '.part';
    let bytes = 0;
    let linked = false;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length;
        if (bytes > expectedBytes) done(new Error('UPLOAD_SIZE_MISMATCH'));
        else done(null, chunk);
      },
    });
    try {
      await pipeline(body, limit, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }), {
        signal,
      });
      if (bytes !== expectedBytes) throw new Error('UPLOAD_SIZE_MISMATCH');
      signal.throwIfAborted();
      const handle = await open(temporary, 'r+');
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
      await link(temporary, path);
      linked = true; // Atomic create, never overwrite an immutable input.
      const metadata = { key, bytes, contentType };
      await writeFile(path + '.meta.json', JSON.stringify(metadata), { flag: 'wx', mode: 0o600 });
      return metadata;
    } catch (error) {
      if (linked) await this.remove([key]);
      throw error;
    } finally {
      await unlink(temporary).catch(() => undefined);
    }
  }
  async remove(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      const path = this.path(key);
      await unlink(path).catch((error) => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      });
      await unlink(path + '.meta.json').catch((error) => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      });
    }
  }
  async purgeSource(prefix: string): Promise<void> {
    if (!prefixPattern.test(prefix)) throw new Error('Invalid source storage boundary');
    const path = resolve(this.root, prefix);
    if (!path.startsWith(this.root + sep) || path === this.root)
      throw new Error('Invalid purge target');
    await rm(path, { recursive: true, force: true });
  }
  async purgeRevision(prefix: string): Promise<void> {
    if (
      !new RegExp(`^workspaces/${id}/bots/${id}/sources/${id}/revisions/[1-9][0-9]*$`, 'i').test(
        prefix,
      )
    )
      throw new Error('Invalid revision storage boundary');
    const path = resolve(this.root, prefix);
    if (!path.startsWith(this.root + sep) || path === this.root)
      throw new Error('Invalid purge target');
    await rm(path, { recursive: true, force: true });
  }
}
