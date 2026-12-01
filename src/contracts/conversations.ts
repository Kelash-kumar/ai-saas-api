import type { Citation } from './chat-v1';
export type MessageState =
  'pending' | 'generating' | 'cancelling' | 'completed' | 'cancelled' | 'failed' | 'interrupted';
export interface ConversationMessage {
  id: string;
  requestId: string;
  turn: number;
  role: 'user' | 'assistant';
  content: string;
  state: MessageState;
  citations: Citation[];
  modelKey: string | null;
  usageOperationId: string | null;
  errorCode: string | null;
  createdAt: string;
}
export interface ConversationSummary {
  id: string;
  channel: 'playground' | 'public';
  title: string;
  createdAt: string;
  updatedAt: string;
  state: MessageState | null;
}
export interface ConversationDetail {
  conversation: ConversationSummary;
  messages: ConversationMessage[];
  nextBeforeTurn: number | null;
}
