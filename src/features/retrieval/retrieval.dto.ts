import { IsIn, IsString, MaxLength, MinLength, IsOptional, IsUUID } from 'class-validator';
export class SearchKnowledgeDto {
  @IsOptional() @IsUUID() requestId?: string;
  @IsString() @MinLength(1) @MaxLength(500) query!: string;
  @IsIn(['keyword', 'hybrid']) mode: 'keyword' | 'hybrid' = 'keyword';
}
