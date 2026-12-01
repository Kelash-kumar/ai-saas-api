import {
  Injectable,
  ServiceUnavailableException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, type EntityManager } from 'typeorm';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Environment } from '../../core/config/environment';
import type { AiProviderId } from '../../contracts/ai-providers';
interface CredentialRow {
  provider: AiProviderId;
  has_key?: boolean;
  encrypted_key: string | null;
  enabled: boolean;
  version: number;
}
/** Shared credential boundary. Model and chatbot records contain no secrets. */
@Injectable()
export class ProviderCredentials {
  private readonly cache = new Map<string, { version: number; key: string; expires: number }>();
  constructor(
    private readonly source: DataSource,
    private readonly config: ConfigService<Environment, true>,
  ) {}
  get writable() {
    return !!this.config.get('AI_PROVIDER_ENCRYPTION_KEY', { infer: true });
  }
  private master() {
    const value = this.config.get('AI_PROVIDER_ENCRYPTION_KEY', { infer: true });
    if (!value)
      throw new ServiceUnavailableException(
        'Configure the provider encryption key on API and worker servers before saving credentials.',
      );
    return Buffer.from(value, 'base64');
  }
  async rows(): Promise<CredentialRow[]> {
    return this.source.transaction(async (m) => {
      await m.query('SET LOCAL ROLE ai_saas_provider');
      return m.query<CredentialRow[]>(
        'SELECT provider,enabled,version,encrypted_key IS NOT NULL AS has_key FROM ai_provider_credentials',
      );
    });
  }
  async resolve(
    provider: AiProviderId,
    fallback: string,
  ): Promise<{
    key: string;
    enabled: boolean;
    version: number;
    source: 'database' | 'environment' | 'missing';
  }> {
    const row = await this.source.transaction(async (m) => {
      await m.query('SET LOCAL ROLE ai_saas_provider');
      const [r] = await m.query<CredentialRow[]>(
        'SELECT * FROM ai_provider_credentials WHERE provider=$1',
        [provider],
      );
      return r;
    });
    if (row && !row.enabled) {
      this.cache.delete(provider);
      return { key: '', enabled: false, version: row.version, source: 'database' };
    }
    if (!row?.encrypted_key)
      return {
        key: fallback,
        enabled: true,
        version: row?.version ?? 0,
        source: fallback ? 'environment' : 'missing',
      };
    const cached = this.cache.get(provider);
    if (cached && cached.version === row.version && cached.expires > Date.now())
      return { key: cached.key, enabled: true, version: row.version, source: 'database' };
    try {
      const [format, iv, tag, data] = row.encrypted_key.split('.');
      if (format !== 'v1' || !iv || !tag || !data) throw new Error();
      const decipher = createDecipheriv('aes-256-gcm', this.master(), Buffer.from(iv, 'base64url'));
      decipher.setAAD(Buffer.from('ai-provider:' + provider));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      const key = Buffer.concat([
        decipher.update(Buffer.from(data, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
      this.cache.set(provider, { key, version: row.version, expires: Date.now() + 300000 });
      return { key, enabled: true, version: row.version, source: 'database' };
    } catch {
      this.cache.delete(provider);
      throw new ServiceUnavailableException(
        'Provider credentials could not be unlocked. Check the API/worker encryption configuration.',
      );
    }
  }
  async save(
    m: EntityManager,
    provider: AiProviderId,
    actor: string,
    input: { expectedVersion: number; apiKey?: string; enabled?: boolean },
    fallback: string,
  ) {
    if (Object.values(input).some((value) => value === null))
      throw new BadRequestException('Provider fields cannot be null.');
    let encrypted: string | undefined;
    if (input.apiKey !== undefined) {
      const key = input.apiKey.trim();
      if (!key || key.length > 512 || /[^\x21-\x7e]/.test(key))
        throw new BadRequestException('Enter a valid provider API key.');
      const iv = randomBytes(12),
        cipher = createCipheriv('aes-256-gcm', this.master(), iv);
      cipher.setAAD(Buffer.from('ai-provider:' + provider));
      const data = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
      encrypted = [
        'v1',
        iv.toString('base64url'),
        cipher.getAuthTag().toString('base64url'),
        data.toString('base64url'),
      ].join('.');
    }
    if (input.apiKey === undefined && input.enabled === undefined)
      throw new BadRequestException('Provide a key or availability change.');
    await m.query("SELECT pg_advisory_xact_lock(hashtextextended('provider:'||$1,0))", [provider]);
    await m.query('SET LOCAL ROLE ai_saas_provider_admin');
    const [row] = await m.query<CredentialRow[]>(
      'SELECT * FROM ai_provider_credentials WHERE provider=$1 FOR UPDATE',
      [provider],
    );
    if ((row?.version ?? 0) !== input.expectedVersion)
      throw new ConflictException('Provider changed. Reload before saving.');
    const enabled = input.enabled ?? row?.enabled ?? true;
    if (enabled && !encrypted && !row?.encrypted_key && !fallback)
      throw new BadRequestException('Add a credential before enabling this provider.');
    await m.query(
      `INSERT INTO ai_provider_credentials(provider,encrypted_key,enabled,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT(provider) DO UPDATE SET encrypted_key=excluded.encrypted_key,enabled=excluded.enabled,version=ai_provider_credentials.version+1,updated_at=clock_timestamp(),updated_by=excluded.updated_by`,
      [provider, encrypted ?? row?.encrypted_key ?? null, enabled, actor],
    );
    await m.query('SET LOCAL ROLE NONE');
    // Credential replacement invalidates prior model access receipts, not model metadata.
    if (encrypted)
      await m.query(
        "UPDATE ai_models SET verified_at=NULL,updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 millisecond') WHERE provider=$1",
        [provider],
      );
    this.cache.delete(provider);
    return { message: 'Provider settings saved.' };
  }
}
