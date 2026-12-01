import { IsBoolean, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
export class UpdateProviderDto {
  @IsInt() @Min(0) expectedVersion!: number;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(512) apiKey?: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
}
