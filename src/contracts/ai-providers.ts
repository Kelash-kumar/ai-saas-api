/** Browser-safe provider identities. Credentials and endpoints remain server-side. */
export const aiProviders = [
  { id: 'openai', label: 'OpenAI' },
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'google', label: 'Google Gemini' },
  { id: 'deepseek', label: 'DeepSeek' },
  { id: 'groq', label: 'Groq' },
  { id: 'mistral', label: 'Mistral' },
] as const;
export type AiProviderId = (typeof aiProviders)[number]['id'];
export const aiProviderIds: readonly AiProviderId[] = aiProviders.map((provider) => provider.id);
export function isAiProvider(value: string): value is AiProviderId {
  return aiProviders.some((provider) => provider.id === value);
}
export const providerModelIdPattern =
  /^[a-zA-Z0-9][a-zA-Z0-9_.:-]*(?:\/[a-zA-Z0-9][a-zA-Z0-9_.:-]*)*$/;
export function validModelKey(value: string): boolean {
  const separator = value.indexOf(':');
  const provider = value.slice(0, separator);
  const model = value.slice(separator + 1);
  return (
    separator > 0 &&
    isAiProvider(provider) &&
    model.length <= 90 &&
    providerModelIdPattern.test(model)
  );
}
export interface ProviderStatus {
  id: AiProviderId;
  label: string;
  configured: boolean;
  source: 'database' | 'environment' | 'missing';
  enabled: boolean;
  version: number;
  managementAvailable: boolean;
  credentialVariable: string;
  optionalWorkspaceVariable?: string;
}
