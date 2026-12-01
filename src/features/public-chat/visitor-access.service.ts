import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  HttpException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { AuthConfig } from '../../core/config/auth-config.service';
import { RuntimeConfig } from '../../core/config/runtime-config.service';
import { ChatbotRepository } from '../chatbots/chatbot.repository';
import type { VisitorActor } from './chat-actor';
type Publication = {
  workspace_id: string;
  version: number;
  enabled: boolean;
  status: string;
  origins: string[];
  knowledge: Record<string, number>;
};
export function normalizeOrigin(value: string): string {
  try {
    const url = new URL(value);
    if (
      url.origin !== value ||
      url.username ||
      url.password ||
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    )
      throw new Error();
    return url.origin;
  } catch {
    throw new BadRequestException(
      'Enter an exact HTTPS origin, for example https://example.com, without a path or trailing slash.',
    );
  }
}
@Injectable()
export class VisitorAccess {
  constructor(
    readonly source: DataSource,
    private readonly auth: AuthConfig,
    private readonly config: RuntimeConfig,
  ) {}
  private digest(value: string) {
    return createHmac('sha256', this.auth.settings.csrfKey)
      .update('public-chat-v1:' + value)
      .digest('hex');
  }
  async publication(
    m: EntityManager,
    bid: string,
    origin: string,
    available = true,
  ): Promise<Publication> {
    normalizeOrigin(origin);
    const [p] = await m.query<Publication[]>(
      `SELECT b.workspace_id,b.status,p.* FROM chatbot_publications p JOIN chatbots b ON b.id=p.chatbot_id JOIN workspaces w ON w.id=b.workspace_id WHERE b.id=$1 AND b.status<>'deleting' AND w.state='active'`,
      [bid],
    );
    if (!p) throw new NotFoundException('Chatbot is unavailable.');
    if (!this.config.security.corsOrigins.includes(origin) && !p.origins.includes(origin))
      throw new ForbiddenException('This website is not allowed to embed this chatbot.');
    if (available && (!p.enabled || p.status !== 'live'))
      throw new ForbiddenException('This chatbot is currently unavailable.');
    return p;
  }
  async limit(m: EntityManager, key: string, maximum: number) {
    const [row] = await m.query<Array<{ hits: number }>>(
      `INSERT INTO public_chat_limits(key,bucket_minute,hits) VALUES($1,floor(extract(epoch FROM clock_timestamp())/60)::bigint,1) ON CONFLICT(key) DO UPDATE SET bucket_minute=excluded.bucket_minute,hits=CASE WHEN public_chat_limits.bucket_minute=excluded.bucket_minute THEN public_chat_limits.hits+1 ELSE 1 END RETURNING hits`,
      [this.digest('limit:' + key)],
    );
    if (row!.hits > maximum)
      throw new HttpException(
        {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please wait before trying again.',
          retryAfter: Math.max(1, 60 - (Math.floor(Date.now() / 1000) % 60)),
        },
        429,
      );
  }
  async session(bid: string, id: string, secret: string, origin: string, ip: string) {
    // Reject unknown bots/origins before allocating persistent rate-limit keys.
    await this.source.transaction((m) => this.publication(m, bid, origin));
    // Rate increments commit even when subsequent admission fails.
    await this.source.transaction(async (m) => {
      await this.limit(m, 'session-ip:' + bid + ':' + ip, 60);
      await this.limit(m, 'session-bot:' + bid, 120);
      await m.query(
        `DELETE FROM public_chat_limits WHERE key IN(SELECT key FROM public_chat_limits WHERE bucket_minute < floor(extract(epoch FROM clock_timestamp())/60)::bigint-1440 ORDER BY bucket_minute LIMIT 100)`,
      );
    });
    return this.source.transaction(async (m) => {
      const p = await this.publication(m, bid, origin);
      await m.query('SELECT id FROM chatbots WHERE id=$1 FOR UPDATE', [bid]);
      const hash = this.digest('session:' + bid + ':' + id + ':' + secret);
      const [existing] = await m.query<
        Array<{ visitor_hash: string; chatbot_id: string; channel: string }>
      >('SELECT visitor_hash,chatbot_id,channel FROM conversations WHERE id=$1', [id]);
      if (
        existing &&
        (existing.visitor_hash !== hash ||
          existing.chatbot_id !== bid ||
          existing.channel !== 'public')
      )
        throw new UnauthorizedException('Invalid visitor session.');
      if (!existing) {
        const [count] = await m.query<Array<{ total: number }>>(
          'SELECT count(*)::int total FROM conversations WHERE chatbot_id=$1',
          [bid],
        );
        if (count!.total >= 1000)
          throw new ForbiddenException('This chatbot has reached its conversation limit.');
        await m.query(
          `INSERT INTO conversations(id,chatbot_id,channel,visitor_hash) VALUES($1,$2,'public',$3)`,
          [id, bid, hash],
        );
      }
      const actor: VisitorActor = {
        kind: 'visitor',
        workspaceId: p.workspace_id,
        botId: bid,
        conversationId: id,
        visitorHash: hash,
        origin,
        version: p.version,
        expires: Math.floor(Date.now() / 1000) + 1800,
      };
      const payload = Buffer.from(JSON.stringify(actor)).toString('base64url');
      return {
        token: payload + '.' + this.digest('token:' + payload),
        expiresAt: actor.expires,
        conversationId: id,
      };
    });
  }
  verify(token: string | undefined, bid: string, id: string, origin: string): VisitorActor {
    try {
      if (!token?.startsWith('Bearer ') || token.length > 2048) throw new Error();
      const parts = token.slice(7).split('.');
      if (parts.length !== 2) throw new Error();
      const [payload, signature] = parts;
      if (
        !payload ||
        !signature ||
        !/^[0-9a-f]{64}$/.test(signature) ||
        !timingSafeEqual(
          Buffer.from(signature, 'hex'),
          Buffer.from(this.digest('token:' + payload), 'hex'),
        )
      )
        throw new Error();
      const a = JSON.parse(Buffer.from(payload, 'base64url').toString()) as VisitorActor;
      if (
        a.kind !== 'visitor' ||
        a.botId !== bid ||
        a.conversationId !== id ||
        a.origin !== origin ||
        a.expires <= Date.now() / 1000
      )
        throw new Error();
      return a;
    } catch {
      throw new UnauthorizedException('Visitor session expired or invalid. Reconnect to continue.');
    }
  }
  scoped<T>(
    a: VisitorActor,
    wid: string,
    bid: string,
    work: (m: EntityManager, bot: Awaited<ReturnType<ChatbotRepository['require']>>) => Promise<T>,
  ) {
    if (a.workspaceId !== wid || a.botId !== bid || a.expires <= Date.now() / 1000)
      throw new UnauthorizedException('Visitor session expired.');
    return this.source.transaction(async (m) => {
      const p = await this.publication(m, bid, a.origin);
      if (p.version !== a.version)
        throw new UnauthorizedException('Chatbot publication changed. Reconnect to continue.');
      await m.query(
        `SELECT set_config('app.visitor_bot',$1,true),set_config('app.visitor_conversation',$2,true),set_config('app.visitor_hash',$3,true),set_config('app.visitor_knowledge',$4,true)`,
        [bid, a.conversationId, a.visitorHash, JSON.stringify(p.knowledge)],
      );
      await m.query('SET LOCAL ROLE ai_saas_visitor');
      return work(m, await new ChatbotRepository(m, wid).require(bid));
    });
  }
}
