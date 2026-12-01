import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import sharp from 'sharp';
import type { Principal } from '../auth/interfaces/auth.types';
import { WorkspaceAccess } from '../workspaces/workspace-access.service';
import { ChatbotRepository } from './chatbot.repository';
import { ChatbotAvatarEntity } from './entities/chatbot-avatar.entity';
@Injectable()
export class ChatbotAvatarsService {
  constructor(private readonly access: WorkspaceAccess) {}
  async upload(actor: Principal, workspaceId: string, botId: string, body: unknown) {
    if (!Buffer.isBuffer(body) || !body.length || body.length > 2097152)
      throw new BadRequestException('Choose a PNG, JPEG or WebP image up to 2 MB.');
    await this.access.scoped(actor, workspaceId, false, async (repository, _workspace, role) => {
      if (role === 'viewer') throw new ForbiddenException();
      await new ChatbotRepository(repository.manager, workspaceId).require(botId);
    });
    let content: Buffer;
    try {
      const png = body.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      const jpeg = body[0] === 255 && body[1] === 216 && body[2] === 255;
      const webp =
        body.subarray(0, 4).toString('ascii') === 'RIFF' &&
        body.subarray(8, 12).toString('ascii') === 'WEBP';
      if (!png && !jpeg && !webp) throw new Error('Unsupported image signature');
      const image = sharp(body, { limitInputPixels: 16000000, failOn: 'warning', animated: false });
      const meta = await image.metadata();
      if (!['png', 'jpeg', 'webp'].includes(meta.format ?? '') || (meta.pages ?? 1) > 1)
        throw new Error();
      content = await image
        .rotate()
        .resize(256, 256, { fit: 'cover', withoutEnlargement: true })
        .webp({ quality: 82 })
        .timeout({ seconds: 5 })
        .toBuffer();
      if (content.length > 131072) throw new Error();
    } catch {
      throw new BadRequestException('Use a valid, non-animated PNG, JPEG or WebP image.');
    }
    return this.access.scoped(actor, workspaceId, false, async (repository, _workspace, role) => {
      if (role === 'viewer') throw new ForbiddenException();
      const bot = await new ChatbotRepository(repository.manager, workspaceId).require(botId, true);
      const avatars = repository.manager.getRepository(ChatbotAvatarEntity);
      await repository.manager.query(
        "DELETE FROM chatbot_avatars WHERE chatbot_id=$1 AND created_at<now()-interval '24 hours' AND id::text<>coalesce($2,'')",
        [botId, bot.settings.identity.avatarId],
      );
      // Small immutable assets remain addressable by drafts and future published releases.
      if ((await avatars.countBy({ chatbotId: botId })) >= 20)
        throw new BadRequestException(
          'Too many recent logo uploads. Unused uploads expire after 24 hours.',
        );
      const avatar = await avatars.save({ chatbotId: botId, content });
      return { id: avatar.id };
    });
  }
  get(actor: Principal, workspaceId: string, botId: string, id: string) {
    return this.access.scoped(actor, workspaceId, false, async (repository) => {
      await new ChatbotRepository(repository.manager, workspaceId).require(botId);
      const avatar = await repository.manager
        .getRepository(ChatbotAvatarEntity)
        .createQueryBuilder('avatar')
        .addSelect('avatar.content')
        .where('avatar.id=:id AND avatar.chatbotId=:botId', { id, botId })
        .getOne();
      if (!avatar) throw new NotFoundException();
      return avatar.content;
    });
  }
}
