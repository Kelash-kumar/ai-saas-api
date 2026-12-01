import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
export class CreateConversationDto {
  @IsUUID() id!: string;
}
export class SendChatDto {
  @IsUUID() requestId!: string;
  @IsString() @MinLength(1) @MaxLength(500) message!: string;
}
export class ConversationListDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) page = 1;
  @IsOptional() @IsIn(['playground', 'public']) channel?: 'playground' | 'public';
}
export class ConversationDetailDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1001) beforeTurn = 1001;
}
