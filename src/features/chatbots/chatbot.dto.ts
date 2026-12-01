import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PageQueryDto } from '../../common/pagination/page-query.dto';

export class CreateChatbotDto {
  @ApiProperty({ maxLength: 100 })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, 100)
  name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(128) modelKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() settings?: Record<string, unknown>;
}
export class UpdateChatbotDto {
  @ApiProperty() @IsISO8601() expectedUpdatedAt!: string;
  @ApiPropertyOptional({ maxLength: 100 })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @Length(1, 100)
  name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(128) modelKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() settings?: Record<string, unknown>;
  // Publishing is intentionally absent until the public-chat admission controls exist.
  @ApiPropertyOptional({ enum: ['draft', 'paused'] })
  @IsOptional()
  @IsIn(['draft', 'paused'])
  status?: 'draft' | 'paused';
}
export class ChatbotQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['draft', 'paused', 'live'] })
  @IsOptional()
  @IsIn(['draft', 'paused', 'live'])
  status?: 'draft' | 'paused' | 'live';
}
