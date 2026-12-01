import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  IsInt,
  Min,
  Max,
  IsOptional,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
export class ReviewedKnowledgeDto {
  @IsUUID() id!: string;
  @IsInt() @Min(1) revision!: number;
}
export class PublishDto {
  @IsInt() @Min(0) expectedVersion!: number;
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ReviewedKnowledgeDto)
  knowledge!: ReviewedKnowledgeDto[];
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(256, { each: true })
  origins!: string[];
  @IsBoolean() confirmPublicKnowledge!: boolean;
}
export class PublicOriginDto {
  @IsString() @MaxLength(256) origin!: string;
}
export class PublicHistoryDto extends PublicOriginDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1001) beforeTurn?: number;
}
export class VisitorSessionDto extends PublicOriginDto {
  @IsUUID() conversationId!: string;
  @Matches(/^[0-9a-f]{64}$/) sessionKey!: string;
}
