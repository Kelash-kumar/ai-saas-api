import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { ProviderRegistry } from './provider-registry.service';
import type { Principal } from '../auth/interfaces/auth.types';
import { AuthorizationService } from '../authorization/services/authorization.service';
import { AiModelEntity } from './entities/ai-model.entity';
import type { CreateAiModelDto, UpdateAiModelDto } from './model-catalog.dto';
import type { UpdateProviderDto } from './provider-credentials.dto';
import { AppLogger } from '../../core/logging/app-logger.service';
@Injectable()
export class ModelCatalogService {
  constructor(
    private readonly database: DataSource,
    private readonly authorization: AuthorizationService,
    private readonly providers: ProviderRegistry,
    @Optional() private readonly logger?: AppLogger,
  ) {}
  list() {
    return this.database
      .getRepository(AiModelEntity)
      .find({ order: { isDefault: 'DESC', label: 'ASC' }, take: 200 });
  }
  providerStatus() {
    return this.providers.statuses();
  }
  async updateProvider(actor: Principal, provider: string, input: UpdateProviderDto) {
    const result = await this.authorization.mutate(
      actor,
      ['ai_providers.manage'],
      [],
      (_r, _a, scope) => this.providers.save(scope.manager, provider, actor.userId, input),
    );
    this.logger?.security('ai_provider.changed', actor.userId, { provider });
    return result;
  }
  async testProvider(actor: Principal, provider: string) {
    const version = await this.authorization.mutate(actor, ['ai_providers.manage'], [], () =>
      this.providers.version(provider),
    );
    const result = await this.providers.test(provider);
    this.logger?.security('ai_provider.tested', actor.userId, { provider });
    return this.authorization.mutate(actor, ['ai_providers.manage'], [], async () => {
      if (version !== (await this.providers.version(provider)))
        throw new ConflictException(
          'Provider changed during verification. Test the current configuration again.',
        );
      return result;
    });
  }
  private mutate<T>(actor: Principal, work: (manager: EntityManager) => Promise<T>) {
    return this.authorization.mutate(
      actor,
      ['ai_models.manage'],
      [],
      async (_repository, _authority, scope) => {
        await scope.manager.query(
          "SELECT pg_advisory_xact_lock(hashtextextended('model-catalog',0))",
        );
        return work(scope.manager);
      },
    );
  }
  create(actor: Principal, input: CreateAiModelDto) {
    return this.mutate(actor, async (manager) => {
      if (input.creditRates === null)
        throw new BadRequestException('Model credit rates cannot be null.');
      if (!input.label.trim()) throw new BadRequestException('Enter a model display label.');
      if (input.maximumOutputTokens >= input.contextTokens)
        throw new BadRequestException('Output tokens must be below the context window.');
      if ((await manager.getRepository(AiModelEntity).count()) >= 200)
        throw new BadRequestException('Model catalog limit reached.');
      const providerModel = this.providers.normalizeModelId(input.provider, input.providerModel);
      const key = input.provider + ':' + providerModel;
      if (await manager.getRepository(AiModelEntity).existsBy({ key }))
        throw new ConflictException('This model already exists.');
      return manager.getRepository(AiModelEntity).save({
        ...input,
        providerModel,
        key,
        label: input.label.trim(),
        enabled: false,
        isDefault: false,
      });
    });
  }
  update(actor: Principal, key: string, input: UpdateAiModelDto) {
    return this.mutate(actor, async (manager) => {
      const model = await manager
        .getRepository(AiModelEntity)
        .findOne({ where: { key }, lock: { mode: 'pessimistic_write' } });
      if (!model) throw new NotFoundException();
      if (model.updatedAt.getTime() !== new Date(input.expectedUpdatedAt).getTime())
        throw new ConflictException('This model changed. Reload the catalog.');
      if (Object.values(input).some((value) => value === null))
        throw new BadRequestException('Model fields cannot be null.');
      // DTO instances contain undefined optional fields; PATCH must preserve omitted values.
      const changes = Object.fromEntries(
        Object.entries(input).filter(
          ([name, value]) => name !== 'expectedUpdatedAt' && value !== undefined,
        ),
      ) as Omit<UpdateAiModelDto, 'expectedUpdatedAt'>;
      const next = { ...model, ...changes };
      if (!next.label.trim()) throw new BadRequestException('Enter a model display label.');
      if (next.maximumOutputTokens >= next.contextTokens)
        throw new BadRequestException('Output tokens must be below the context window.');
      if (!model.enabled && next.enabled && !model.verifiedAt)
        throw new BadRequestException('Verify provider access before enabling this model.');
      if (!model.enabled && next.enabled && !(await this.providers.configured(model.provider)))
        throw new BadRequestException(
          'Configure the selected provider credentials before enabling this model.',
        );
      if (model.isDefault && (input.enabled === false || input.isDefault === false))
        throw new BadRequestException('Choose another default model first.');
      const inUse = await manager.query<Array<{ id: string }>>(
        `SELECT id FROM chatbots WHERE model_key=$1 AND ((settings->>'maximumOutputTokens')::int>$2 OR ($3=false AND settings->'behavior'->>'temperature' IS NOT NULL AND settings->'behavior'->>'temperature'<>'null')) LIMIT 1`,
        [key, next.maximumOutputTokens, next.supportsTemperature],
      );
      if (inUse.length)
        throw new ConflictException(
          'Existing chatbot settings exceed these capabilities. Update those chatbots first.',
        );
      if (input.isDefault) {
        if (!next.enabled) throw new BadRequestException('The default model must be enabled.');
        await manager.getRepository(AiModelEntity).update(
          { isDefault: true },
          {
            isDefault: false,
            updatedAt: () => "GREATEST(clock_timestamp(),updated_at+interval '1 millisecond')",
          },
        );
      }
      await manager.getRepository(AiModelEntity).update(key, {
        ...changes,
        ...(changes.label ? { label: changes.label.trim() } : {}),
        updatedAt: () => "GREATEST(clock_timestamp(),updated_at+interval '1 millisecond')",
      });
      return manager.getRepository(AiModelEntity).findOneByOrFail({ key });
    });
  }
  async verify(actor: Principal, key: string) {
    // Authorize before making a provider request; availability is distinct from capability metadata.
    const model = await this.mutate(actor, (manager) =>
      manager.getRepository(AiModelEntity).findOneBy({ key }),
    );
    if (!model) throw new NotFoundException();
    const credentialVersion = await this.providers.version(model.provider);
    await this.providers.verifyModel(model.provider, model.providerModel);
    return this.mutate(actor, async (manager) => {
      if (credentialVersion !== (await this.providers.version(model.provider)))
        throw new ConflictException('Provider credentials changed. Verify this model again.');
      await manager.getRepository(AiModelEntity).update(key, {
        verifiedAt: new Date(),
        updatedAt: () => "GREATEST(clock_timestamp(),updated_at+interval '1 millisecond')",
      });
      return manager.getRepository(AiModelEntity).findOneByOrFail({ key });
    });
  }
}
