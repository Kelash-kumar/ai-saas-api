import Joi from 'joi';
import { BadRequestException } from '@nestjs/common';

export type SourceKind = 'website' | 'pdf' | 'text';
export interface WebsiteSourceConfig {
  url: string;
  includePaths: string[];
  excludePaths: string[];
  maximumPages: number;
}
export interface FileSourceConfig {
  objectKey: string;
}
const fileSchema = Joi.object<FileSourceConfig>({
  objectKey: Joi.string()
    .max(1024)
    .pattern(
      /^workspaces\/[a-f0-9-]{36}\/bots\/[a-f0-9-]{36}\/sources\/[a-f0-9-]{36}\/revisions\/[1-9][0-9]*\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/,
    )
    .required(),
}).unknown(false);
const websiteSchema = Joi.object<WebsiteSourceConfig>({
  url: Joi.string()
    .max(2048)
    .uri({ scheme: ['http', 'https'] })
    .required(),
  includePaths: Joi.array().items(Joi.string().max(200)).max(20).default([]),
  excludePaths: Joi.array().items(Joi.string().max(200)).max(20).default([]),
  maximumPages: Joi.number().integer().min(1).max(100).default(20),
}).unknown(false);

/** Shape validation only. Network/DNS and workspace ownership checks remain mandatory. */
export function validateSourceConfig(
  kind: SourceKind,
  input: unknown,
): WebsiteSourceConfig | FileSourceConfig {
  const schema = kind === 'website' ? websiteSchema : fileSchema;
  const result = schema.validate(input, { convert: false });
  if (!['website', 'pdf', 'text'].includes(kind) || input === undefined || result.error) invalid();
  if (kind === 'website') {
    const url = new URL((result.value as WebsiteSourceConfig).url);
    if (url.username || url.password || url.hash) invalid();
  }
  return result.value;
}
function invalid(): never {
  throw new BadRequestException({
    code: 'INVALID_CONFIGURATION',
    message: 'Invalid knowledge source configuration',
  });
}
