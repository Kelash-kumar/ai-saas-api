import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
  IsIn,
} from 'class-validator';
import { maximumUsageUnits } from '../../contracts/usage-v1';
export class UsageCapDto {
  @IsInt() @Min(0) expectedVersion!: number;
  @ValidateIf((_o, v: unknown) => v !== null) @IsInt() @Min(0) @Max(maximumUsageUnits) cap!:
    number | null;
}
export class UsageControlsDto {
  @IsInt() @Min(1) @Max(10000) workspaceRpm!: number;
  @IsInt() @Min(1) @Max(10000) botRpm!: number;
  @IsInt() @Min(1) @Max(10000) visitorRpm!: number;
  @IsInt() @Min(1) @Max(100) workspaceConcurrency!: number;
  @IsInt() @Min(1) @Max(100) botConcurrency!: number;
  @IsInt() @Min(1) @Max(100) visitorConcurrency!: number;
}
export class UsagePolicyDto {
  @IsInt() @Min(0) expectedVersion!: number;
  @IsInt() @Min(0) @Max(maximumUsageUnits) allowance!: number;
  @ValidateNested() @Type(() => UsageControlsDto) controls!: UsageControlsDto;
}
export class ReconcileUsageDto {
  @IsIn(['unused', 'settled']) outcome!: 'unused' | 'settled';
  @IsString() @Length(10, 500) reason!: string;
  @IsOptional() @IsInt() @Min(0) @Max(maximumUsageUnits) inputTokens?: number;
  @IsOptional() @IsInt() @Min(0) @Max(maximumUsageUnits) outputTokens?: number;
}
