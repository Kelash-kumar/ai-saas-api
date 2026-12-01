import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  aiProviderIds,
  providerModelIdPattern,
  type AiProviderId,
} from '../../contracts/ai-providers';
export class ModelCreditRatesDto {
  @IsInt() @Min(0) @Max(1000000000) input!: number;
  @IsInt() @Min(0) @Max(1000000000) output!: number;
}
export class CreateAiModelDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => ModelCreditRatesDto)
  creditRates?: ModelCreditRatesDto;
  @IsIn(aiProviderIds) provider!: AiProviderId;
  @IsString() @Length(1, 90) @Matches(providerModelIdPattern) providerModel!: string;
  @IsString() @Length(1, 100) label!: string;
  @IsInt() @Min(128) @Max(4000000) contextTokens!: number;
  @IsInt() @Min(64) @Max(1000000) maximumOutputTokens!: number;
  @IsBoolean() supportsTemperature!: boolean;
  @IsIn(['economy', 'standard', 'premium']) costTier!: 'economy' | 'standard' | 'premium';
}
export class UpdateAiModelDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => ModelCreditRatesDto)
  creditRates?: ModelCreditRatesDto;
  @IsISO8601() expectedUpdatedAt!: string;
  @IsOptional() @IsString() @Length(1, 100) label?: string;
  @IsOptional() @IsInt() @Min(128) @Max(4000000) contextTokens?: number;
  @IsOptional() @IsInt() @Min(64) @Max(1000000) maximumOutputTokens?: number;
  @IsOptional() @IsBoolean() supportsTemperature?: boolean;
  @IsOptional() @IsIn(['economy', 'standard', 'premium']) costTier?:
    'economy' | 'standard' | 'premium';
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsBoolean() isDefault?: boolean;
}
