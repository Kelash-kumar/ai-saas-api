import type { MigrationInterface, QueryRunner } from 'typeorm';
export class AvatarCleanup1795370001000 implements MigrationInterface {
  name = 'AvatarCleanup1795370001000';
  async up(runner: QueryRunner): Promise<void> {
    await runner.query('GRANT DELETE ON chatbot_avatars TO ai_saas_workspace');
    await runner.query(
      `CREATE POLICY avatar_delete ON chatbot_avatars FOR DELETE TO ai_saas_workspace USING(EXISTS(SELECT 1 FROM chatbots b JOIN workspaces w ON w.id=b.workspace_id WHERE b.id=chatbot_avatars.chatbot_id AND b.workspace_id=nullif(current_setting('app.workspace_id',true),'')::uuid AND (w.owner_id=nullif(current_setting('app.workspace_actor',true),'')::uuid OR EXISTS(SELECT 1 FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=nullif(current_setting('app.workspace_actor',true),'')::uuid AND m.role='editor'))))`,
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP POLICY avatar_delete ON chatbot_avatars');
    await runner.query('REVOKE DELETE ON chatbot_avatars FROM ai_saas_workspace');
  }
}
