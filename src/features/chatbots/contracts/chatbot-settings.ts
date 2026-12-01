import Joi from 'joi';
import { BadRequestException } from '@nestjs/common';
import { initialChatModel } from '../../ai-providers/model-registry';
import type { ModelDefinition } from '../../ai-providers/interfaces/ai-provider.port';

import type { ChatbotSettings } from '../../../contracts/chatbot-settings';
export type { ChatbotSettings } from '../../../contracts/chatbot-settings';
const schema = Joi.object<ChatbotSettings>({
  schemaVersion: Joi.number().valid(2).default(2),
  identity: Joi.object({
    displayName: Joi.string().trim().max(100).allow('').default(''),
    avatarId: Joi.string().uuid().allow(null).default(null),
  })
    .unknown(false)
    .default(),
  behavior: Joi.object({
    tone: Joi.string().valid('friendly', 'professional', 'concise').default('friendly'),
    showCitations: Joi.boolean().default(true),
    temperature: Joi.number().min(0).max(2).allow(null).default(null),
  })
    .unknown(false)
    .default(),
  widget: Joi.object({
    subtitle: Joi.string().trim().max(120).allow('').default('AI assistant'),
    launcherLabel: Joi.string().trim().max(40).allow('').default('Chat with us'),
    inputPlaceholder: Joi.string().trim().max(100).default('Type your message…'),
    offlineMessage: Joi.string()
      .trim()
      .max(300)
      .default('This assistant is currently unavailable. Please try again later.'),
    errorMessage: Joi.string().trim().max(300).default('Something went wrong. Please try again.'),
    disclosure: Joi.string().trim().max(200).default('You are chatting with an AI assistant.'),
    locale: Joi.string().valid('en', 'ur').default('en'),
    position: Joi.string().valid('left', 'right').default('right'),
    offsetX: Joi.number().integer().min(8).max(64).default(16),
    offsetY: Joi.number().integer().min(8).max(64).default(16),
    size: Joi.string().valid('compact', 'comfortable').default('comfortable'),
    radius: Joi.string().valid('square', 'soft', 'rounded').default('rounded'),
    suggestedQuestions: Joi.array()
      .items(
        Joi.object({
          label: Joi.string().trim().max(60).allow('').default(''),
          message: Joi.string().trim().min(1).max(300).required(),
        }).unknown(false),
      )
      .max(6)
      .unique('message')
      .default([]),
  })
    .unknown(false)
    .default(),
  instructions: Joi.string()
    .trim()
    .max(6000)
    .default(
      'Answer from the supplied knowledge. If evidence is missing, use the fallback response.',
    ),
  greeting: Joi.string().trim().max(300).default('How can I help you?'),
  fallback: Joi.string()
    .trim()
    .max(500)
    .default('I could not find that in the available information.'),
  language: Joi.string().valid('auto', 'en', 'ur').default('auto'),
  maximumOutputTokens: Joi.number().integer().min(64).max(4096).default(1024),
  appearance: Joi.object({
    theme: Joi.string().valid('light', 'dark', 'system').default('system'),
    accent: Joi.string()
      .pattern(/^#[0-9a-fA-F]{6}$/)
      .default('#0f766e'),
  })
    .unknown(false)
    .default(),
}).unknown(false);

export function validateChatbotSettings(
  input: unknown,
  model: string | ModelDefinition = initialChatModel,
): ChatbotSettings {
  const definition =
    typeof model === 'string' ? (model === initialChatModel.key ? initialChatModel : null) : model;
  const configuredSchema = definition
    ? schema.fork('maximumOutputTokens', (field) =>
        field.default(Math.min(1024, definition.maximumOutputTokens)),
      )
    : schema;
  const result = configuredSchema.validate(input, { convert: false, abortEarly: false });
  const settings = result.value as ChatbotSettings;
  if (
    !definition ||
    result.error ||
    input === undefined ||
    settings.maximumOutputTokens > definition.maximumOutputTokens ||
    (settings.behavior.temperature !== null &&
      (!definition.supportsTemperature ||
        settings.behavior.temperature > (definition.maximumTemperature ?? 2)))
  ) {
    throw new BadRequestException({
      code: 'INVALID_CONFIGURATION',
      message: 'Invalid chatbot configuration',
    });
  }
  return result.value;
}
