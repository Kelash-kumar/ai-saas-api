export interface ChatbotSettings {
  schemaVersion: 2;
  identity: { displayName: string; avatarId: string | null };
  behavior: {
    tone: 'friendly' | 'professional' | 'concise';
    showCitations: boolean;
    temperature: number | null;
  };
  widget: {
    subtitle: string;
    launcherLabel: string;
    inputPlaceholder: string;
    offlineMessage: string;
    errorMessage: string;
    disclosure: string;
    locale: 'en' | 'ur';
    position: 'left' | 'right';
    offsetX: number;
    offsetY: number;
    size: 'compact' | 'comfortable';
    radius: 'square' | 'soft' | 'rounded';
    suggestedQuestions: { label: string; message: string }[];
  };
  instructions: string;
  greeting: string;
  fallback: string;
  language: 'auto' | 'en' | 'ur';
  maximumOutputTokens: number;
  appearance: { theme: 'light' | 'dark' | 'system'; accent: string };
}
