import { UserEntity } from '../../features/users/entities/user.entity';
import { WorkspaceEntity } from '../../features/workspaces/entities/workspace.entity';
import { WorkspaceMemberEntity } from '../../features/workspaces/entities/workspace-member.entity';
import { ChatbotEntity } from '../../features/chatbots/entities/chatbot.entity';
import { AiModelEntity } from '../../features/ai-providers/entities/ai-model.entity';
import { ChatbotAvatarEntity } from '../../features/chatbots/entities/chatbot-avatar.entity';
import { KnowledgeSourceEntity } from '../../features/knowledge/entities/knowledge-source.entity';
import { KnowledgeChunkEntity } from '../../features/knowledge/entities/knowledge-chunk.entity';
import { IngestionJobEntity } from '../../features/ingestion/entities/ingestion-job.entity';
import { CompanyEntity } from '../../features/companies/entities/company.entity';
import { RoleEntity } from '../../features/authorization/entities/role.entity';
import { PermissionEntity } from '../../features/authorization/entities/permission.entity';
import { UserRoleEntity } from '../../features/authorization/entities/user-role.entity';
import { RolePermissionEntity } from '../../features/authorization/entities/role-permission.entity';
import { UserPermissionEntity } from '../../features/authorization/entities/user-permission.entity';
import { RoleInheritanceEntity } from '../../features/authorization/entities/role-inheritance.entity';
import { SessionEntity } from '../../features/sessions/entities/session.entity';
import { RefreshTokenEntity } from '../../features/sessions/entities/refresh-token.entity';
import { PasswordResetTokenEntity } from '../../features/auth/entities/password-reset-token.entity';
import { EmailVerificationTokenEntity } from '../../features/auth/entities/email-verification-token.entity';
import { MailOutboxEntity } from '../../features/notifications/entities/mail-outbox.entity';
import { AccountActivationTokenEntity } from '../../features/auth/entities/account-activation-token.entity';
import { LoginChallengeEntity } from '../../features/auth/entities/login-challenge.entity';

/** Explicit metadata registry; shared by runtime, migrations and tests, without business imports. */
export const entities = [
  AiModelEntity,
  ChatbotAvatarEntity,
  KnowledgeChunkEntity,
  KnowledgeSourceEntity,
  IngestionJobEntity,
  ChatbotEntity,
  WorkspaceEntity,
  WorkspaceMemberEntity,
  LoginChallengeEntity,
  CompanyEntity,
  UserEntity,
  RoleEntity,
  PermissionEntity,
  UserRoleEntity,
  RolePermissionEntity,
  UserPermissionEntity,
  RoleInheritanceEntity,
  SessionEntity,
  RefreshTokenEntity,
  PasswordResetTokenEntity,
  EmailVerificationTokenEntity,
  MailOutboxEntity,
  AccountActivationTokenEntity,
];
