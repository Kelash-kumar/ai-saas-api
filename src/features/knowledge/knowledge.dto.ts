import { IsIn, IsInt, IsString, Max, MaxLength, Min, MinLength, IsOptional } from 'class-validator';

export class CreateUploadDto {
  @IsString() @MaxLength(200) name!: string;
  @IsIn(['application/pdf', 'text/plain']) contentType!: 'application/pdf' | 'text/plain';
  @IsInt() @Min(1) @Max(10485760) bytes!: number;
}
export class ReplaceUploadDto extends CreateUploadDto {
  @IsInt() @Min(1) expectedRevision!: number;
}
export class TextSourceDto {
  @IsString() @MaxLength(200) @MinLength(1) name!: string;
  @IsString() @MaxLength(24000) @MinLength(1) content!: string;
  @IsOptional() @IsInt() @Min(1) expectedRevision?: number;
}
