import { ProviderCredentials } from './provider-credentials.service';
import type { EntityManager } from 'typeorm';
import {
  BadRequestException,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Environment } from '../../core/config/environment';
import {
  aiProviders,
  isAiProvider,
  providerModelIdPattern,
  type AiProviderId,
  type ProviderStatus,
} from '../../contracts/ai-providers';

interface Definition {
  credential: keyof Pick<
    Environment,
    | 'OPENAI_API_KEY'
    | 'ANTHROPIC_API_KEY'
    | 'GEMINI_API_KEY'
    | 'DEEPSEEK_API_KEY'
    | 'GROQ_API_KEY'
    | 'MISTRAL_API_KEY'
  >;
  baseUrl: string;
  verification: 'model' | 'anthropic' | 'google' | 'list';
}
const definitions: Record<AiProviderId, Definition> = {
  openai: {
    credential: 'OPENAI_API_KEY',
    baseUrl: 'https://api.openai.com/v1',
    verification: 'model',
  },
  anthropic: {
    credential: 'ANTHROPIC_API_KEY',
    baseUrl: 'https://api.anthropic.com/v1',
    verification: 'anthropic',
  },
  google: {
    credential: 'GEMINI_API_KEY',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    verification: 'google',
  },
  deepseek: {
    credential: 'DEEPSEEK_API_KEY',
    baseUrl: 'https://api.deepseek.com',
    verification: 'list',
  },
  groq: {
    credential: 'GROQ_API_KEY',
    baseUrl: 'https://api.groq.com/openai/v1',
    verification: 'list',
  },
  mistral: {
    credential: 'MISTRAL_API_KEY',
    baseUrl: 'https://api.mistral.ai/v1',
    verification: 'list',
  },
};
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

@Injectable()
export class ProviderRegistry {
  maximumTemperature(provider: string): number {
    this.definition(provider);
    return provider === 'anthropic' || provider === 'mistral' ? 1 : 2;
  }
  constructor(
    private readonly config: ConfigService<Environment, true>,
    @Optional() private readonly credentials?: ProviderCredentials,
  ) {}
  private definition(provider: string): Definition {
    if (!isAiProvider(provider)) throw new BadRequestException('Unsupported AI provider.');
    return definitions[provider];
  }
  async configured(provider: string): Promise<boolean> {
    const id = this.providerId(provider);
    const fallback = this.config.get(this.definition(id).credential, { infer: true });
    return this.credentials ? !!(await this.credentials.resolve(id, fallback)).key : !!fallback;
  }
  private providerId(provider: string): AiProviderId {
    this.definition(provider);
    return provider as AiProviderId;
  }
  async statuses(): Promise<ProviderStatus[]> {
    const rows = this.credentials ? await this.credentials.rows() : [];
    return aiProviders.map((provider) => {
      const row = rows.find((r) => r.provider === provider.id);
      const env = !!this.config.get(definitions[provider.id].credential, { infer: true });
      return {
        ...provider,
        configured: row ? row.enabled && (row.has_key ? !!this.credentials?.writable : env) : env,
        enabled: row?.enabled ?? true,
        version: row?.version ?? 0,
        source: row?.has_key ? 'database' : env ? 'environment' : 'missing',
        managementAvailable: this.credentials?.writable ?? false,
        credentialVariable: definitions[provider.id].credential,
        ...(provider.id === 'anthropic'
          ? { optionalWorkspaceVariable: 'ANTHROPIC_WORKSPACE_ID' }
          : {}),
      };
    });
  }
  async version(provider: string): Promise<number> {
    const id = this.providerId(provider);
    return (await this.credentials?.rows())?.find((r) => r.provider === id)?.version ?? 0;
  }
  async save(
    manager: EntityManager,
    provider: string,
    actor: string,
    input: { expectedVersion: number; apiKey?: string; enabled?: boolean },
  ) {
    const id = this.providerId(provider);
    if (!this.credentials)
      throw new ServiceUnavailableException('Provider credential management is unavailable.');
    return this.credentials.save(
      manager,
      id,
      actor,
      input,
      this.config.get(this.definition(id).credential, { infer: true }),
    );
  }
  async test(provider: string) {
    const connection = await this.connection(provider);
    let response: Response;
    try {
      response = await fetch(connection.baseUrl + '/models', {
        headers: connection.headers,
        signal: AbortSignal.timeout(7000),
        redirect: 'error',
      });
    } catch {
      throw new ServiceUnavailableException('Provider connection could not be verified.');
    }
    await response.body?.cancel();
    if (!response.ok)
      throw new BadRequestException(
        'Provider rejected the connection. Check credentials and account access.',
      );
    return {
      message:
        'Provider connection verified. Verify individual model access before enabling models.',
    };
  }
  async connection(provider: string) {
    const id = this.providerId(provider),
      definition = this.definition(id);
    const fallback = this.config.get(definition.credential, { infer: true });
    const resolved = this.credentials
      ? await this.credentials.resolve(id, fallback)
      : { key: fallback, version: 0 };
    const key = resolved.key;
    if (!key)
      throw new BadRequestException(
        'Configure and enable this provider in AI Providers before using its models.',
      );
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (provider === 'google') headers['x-goog-api-key'] = key;
    else if (provider === 'anthropic') {
      headers['x-api-key'] = key;
      headers['anthropic-version'] = '2026-10-21';
      const workspace = this.config.get('ANTHROPIC_WORKSPACE_ID', { infer: true });
      if (workspace) headers['anthropic-workspace-id'] = workspace;
    } else headers.Authorization = 'Bearer ' + key;
    return { baseUrl: definition.baseUrl, headers, credentialVersion: resolved.version };
  }
  normalizeModelId(provider: string, input: string): string {
    this.definition(provider);
    const model = (provider === 'google' ? input.replace(/^models\//, '') : input).trim();
    if (!model || model.length > 90 || !providerModelIdPattern.test(model))
      throw new BadRequestException('Enter a valid provider model ID.');
    return model;
  }
  async verifyModel(provider: string, modelId: string): Promise<void> {
    const model = this.normalizeModelId(provider, modelId);
    const definition = this.definition(provider);
    const connection = await this.connection(provider);
    const path =
      definition.verification === 'list' ? '/models' : '/models/' + encodeURIComponent(model);
    let response: Response;
    try {
      response = await fetch(connection.baseUrl + path, {
        headers: connection.headers,
        signal: AbortSignal.timeout(7000),
        redirect: 'error',
      });
    } catch {
      throw new ServiceUnavailableException('Provider access could not be verified.');
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new BadRequestException(
        'The provider did not grant access to this model. Check its model ID, credentials and workspace configuration.',
      );
    }
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new ServiceUnavailableException('Unexpected provider verification response.');
    }
    let found = false;
    if (object(data)) {
      if (definition.verification === 'list')
        found =
          Array.isArray(data.data) &&
          data.data.some(
            (item: unknown) =>
              object(item) &&
              item.active !== false &&
              (item.id === model ||
                (Array.isArray(item.aliases) && item.aliases.includes(model))) &&
              (!object(item.capabilities) || item.capabilities.completion_chat !== false),
          );
      else if (definition.verification === 'google')
        found =
          data.name === 'models/' + model &&
          Array.isArray(data.supportedGenerationMethods) &&
          data.supportedGenerationMethods.includes('generateContent');
      // Anthropic resolves aliases to canonical IDs in its authenticated model endpoint.
      else if (definition.verification === 'anthropic')
        found = data.type === 'model' && typeof data.id === 'string' && data.id.length > 0;
      else found = data.id === model;
    }
    if (!found)
      throw new BadRequestException('This model is not available for the selected provider.');
  }
}
