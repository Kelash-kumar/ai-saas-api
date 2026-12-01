import { BadRequestException, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { ProviderRegistry } from './provider-registry.service';
import { AiModelEntity } from './entities/ai-model.entity';
import { createHash } from 'node:crypto';
import type { CreditPrice } from '../../contracts/usage-v1';
@Injectable()
export class ModelCatalogReader {
  price(model: AiModelEntity): CreditPrice {
    return {
      ...model.creditRates,
      version:
        'model-credit-v1:' +
        createHash('sha256')
          .update(JSON.stringify([model.key, model.creditRates.input, model.creditRates.output]))
          .digest('hex')
          .slice(0, 24),
    };
  }
  constructor(private readonly providers: ProviderRegistry) {}
  async available(manager: EntityManager) {
    const statuses = new Map((await this.providers.statuses()).map((p) => [p.id, p.configured]));
    const models = await manager
      .getRepository(AiModelEntity)
      .find({ where: { enabled: true }, order: { isDefault: 'DESC', label: 'ASC' } });
    return models.map((model) => ({
      ...model,
      default: model.isDefault,
      configured: statuses.get(model.provider) ?? false,
      maximumTemperature: this.providers.maximumTemperature(model.provider),
    }));
  }
  async require(manager: EntityManager, key?: string, allowDisabled = false) {
    await manager.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('model-catalog',0))");
    const model = await manager
      .getRepository(AiModelEntity)
      .findOne({ where: key ? { key } : { isDefault: true } });
    if (!model || (!allowDisabled && !model.enabled))
      throw new BadRequestException('Choose an enabled model from the model catalog.');
    return { ...model, maximumTemperature: this.providers.maximumTemperature(model.provider) };
  }
}
