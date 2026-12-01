import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
export class WebsiteCreateDto {
  @IsString() @MaxLength(2048) url!: string;
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(150, { each: true })
  includePaths: string[] = [];
  @IsArray()
  @ArrayMaxSize(15)
  @IsString({ each: true })
  @MaxLength(150, { each: true })
  excludePaths: string[] = [
    '/login',
    '/logout',
    '/admin',
    '/wp-admin',
    '/cart',
    '/checkout',
    '/account',
  ];
  @IsInt() @Min(1) @Max(20) maximumPages = 10;
}
export class WebsiteRevisionDto {
  @IsInt() @Min(1) expectedRevision!: number;
}
export class WebsiteSelectDto extends WebsiteRevisionDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(2048, { each: true })
  urls!: string[];
  @IsBoolean() confirmRemovals = false;
}
