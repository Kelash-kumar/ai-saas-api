import type { Principal } from '../auth/interfaces/auth.types';
export interface VisitorActor {
  kind: 'visitor';
  workspaceId: string;
  botId: string;
  conversationId: string;
  visitorHash: string;
  origin: string;
  version: number;
  expires: number;
}
export type ChatActor = Principal | VisitorActor;
export function isVisitor(actor: ChatActor): actor is VisitorActor {
  return 'kind' in actor && actor.kind === 'visitor';
}
export function visitorKey(actor: ChatActor): string {
  return isVisitor(actor) ? actor.visitorHash : actor.userId;
}
