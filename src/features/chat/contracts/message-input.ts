import Joi from 'joi';
import { BadRequestException } from '@nestjs/common';

export interface MessageInput {
  requestId: string;
  content: string;
}
const schema = Joi.object<MessageInput>({
  requestId: Joi.string().guid({ version: 'uuidv4' }).required(),
  content: Joi.string().trim().min(1).max(8000).required(),
}).unknown(false);

export function validateMessageInput(input: unknown): MessageInput {
  const result = schema.validate(input, { convert: false });
  if (input === undefined || result.error) {
    throw new BadRequestException({ code: 'INVALID_MESSAGE', message: 'Invalid chat message' });
  }
  return result.value;
}
