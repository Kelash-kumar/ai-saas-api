import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { loadCliConfig } from '../src/core/config/load-cli-config';
import { databaseOptions } from '../src/core/database/database.options';

async function inspect(): Promise<void> {
  const config = loadCliConfig();
  const source = await new DataSource(databaseOptions(config.database)).initialize();
  try {
    const inventory = await source.query<
      Array<{
        postgres_major: number;
        vector_available: boolean;
        vector_installed: boolean;
      }>
    >(`SELECT current_setting('server_version_num')::integer / 10000 AS postgres_major,
      EXISTS(SELECT 1 FROM pg_available_extensions WHERE name = 'vector') AS vector_available,
      EXISTS(SELECT 1 FROM pg_extension WHERE extname = 'vector') AS vector_installed`);
    console.log(
      JSON.stringify({ ...inventory[0], migrationsPending: await source.showMigrations() }),
    );
  } finally {
    await source.destroy();
  }
}
void inspect().catch(() => {
  console.error('M0 inspection failed. Check local database availability and configuration.');
  process.exitCode = 1;
});
