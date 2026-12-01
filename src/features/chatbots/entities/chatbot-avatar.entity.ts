import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { ChatbotEntity } from './chatbot.entity';
@Entity('chatbot_avatars')
@Index('ix_chatbot_avatars_bot_created', ['chatbotId', 'createdAt'])
@Check('ck_chatbot_avatar_size', 'octet_length(content) BETWEEN 1 AND 131072')
export class ChatbotAvatarEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'chatbot_id', type: 'uuid' }) chatbotId!: string;
  @Column({ type: 'bytea', select: false }) content!: Buffer;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @ManyToOne(() => ChatbotEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chatbot_id', foreignKeyConstraintName: 'fk_chatbot_avatar_bot' })
  chatbot?: ChatbotEntity;
}
