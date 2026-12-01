import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import type { Principal } from '../auth/interfaces/auth.types';
import { WorkspaceAccess } from '../workspaces/workspace-access.service';
import { ChatbotRepository } from '../chatbots/chatbot.repository';
import { normalizeOrigin } from './visitor-access.service';
import type { PublishDto } from './public-chat.dto';
@Injectable()
export class PublicationService {
  constructor(private readonly access: WorkspaceAccess) {}
  get(a: Principal, wid: string, bid: string) {
    return this.access.scoped(a, wid, false, async (r) => {
      await new ChatbotRepository(r.manager, wid).require(bid);
      const [p] = await r.manager.query<
        Array<{
          enabled: boolean;
          version: number;
          origins: string[];
          publishedAt: string | null;
          knowledge: Record<string, number>;
        }>
      >(
        'SELECT enabled,version,origins,published_at AS "publishedAt",knowledge FROM chatbot_publications WHERE chatbot_id=$1',
        [bid],
      );
      const sources = await r.manager.query<Array<{ id: string; name: string; revision: number }>>(
        `SELECT s.id,s.name,s.active_revision AS revision FROM knowledge_sources s JOIN ingestion_jobs j ON j.source_id=s.id AND j.revision=s.active_revision AND j.operation='ingest' AND j.status='completed' WHERE s.chatbot_id=$1 AND s.state='active' ORDER BY s.name`,
        [bid],
      );
      return {
        enabled: p?.enabled ?? false,
        version: p?.version ?? 0,
        origins: p?.origins ?? [],
        publishedAt: p?.publishedAt ?? null,
        sources: sources.map((s) => ({ ...s, approved: p?.knowledge[s.id] === s.revision })),
      };
    });
  }
  publish(a: Principal, wid: string, bid: string, input: PublishDto) {
    if (!input.confirmPublicKnowledge)
      throw new BadRequestException('Confirm that the indexed knowledge may be shared publicly.');
    const origins = [...new Set(input.origins.map(normalizeOrigin))];
    return this.access.scoped(a, wid, true, async (r) => {
      await new ChatbotRepository(r.manager, wid).require(bid, true);
      const [current] = await r.manager.query<Array<{ version: number }>>(
        'SELECT version FROM chatbot_publications WHERE chatbot_id=$1 FOR UPDATE',
        [bid],
      );
      if ((current?.version ?? 0) !== input.expectedVersion)
        throw new ConflictException('Publication changed. Reload and review it before publishing.');
      const sources = await r.manager.query<Array<{ id: string; revision: number }>>(
        `SELECT s.id,s.active_revision AS revision FROM knowledge_sources s JOIN ingestion_jobs j ON j.source_id=s.id AND j.revision=s.active_revision AND j.operation='ingest' AND j.status='completed' WHERE s.chatbot_id=$1 AND s.state='active' FOR SHARE OF s`,
        [bid],
      );
      const reviewed = new Map(input.knowledge.map((s) => [s.id, s.revision]));
      if (
        reviewed.size !== input.knowledge.length ||
        sources.length !== reviewed.size ||
        sources.some((s) => reviewed.get(s.id) !== s.revision)
      )
        throw new ConflictException(
          'Knowledge changed since your review. Reload and confirm the current sources before publishing.',
        );
      const knowledge = Object.fromEntries(reviewed);
      await r.manager.query(
        `INSERT INTO chatbot_publications(chatbot_id,enabled,origins,knowledge,published_at) VALUES($1,true,$2,$3,clock_timestamp()) ON CONFLICT(chatbot_id) DO UPDATE SET enabled=true,version=chatbot_publications.version+1,origins=excluded.origins,knowledge=excluded.knowledge,published_at=excluded.published_at`,
        [bid, JSON.stringify(origins), JSON.stringify(knowledge)],
      );
      await r.manager.query(
        `UPDATE chatbots SET status='live',updated_at=clock_timestamp() WHERE id=$1`,
        [bid],
      );
      return { message: 'Chatbot published.' };
    });
  }
  pause(a: Principal, wid: string, bid: string) {
    return this.access.scoped(a, wid, true, async (r) => {
      await new ChatbotRepository(r.manager, wid).require(bid, true);
      await r.manager.query(
        'UPDATE chatbot_publications SET enabled=false,version=version+1 WHERE chatbot_id=$1',
        [bid],
      );
      await r.manager.query(
        `UPDATE chatbots SET status='paused',updated_at=clock_timestamp() WHERE id=$1`,
        [bid],
      );
      return { message: 'Public chat paused.' };
    });
  }
}
