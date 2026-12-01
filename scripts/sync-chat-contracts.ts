import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const root = resolve(__dirname, '..');
for (const name of [
  'chat-v1',
  'chatbot-settings',
  'ai-providers',
  'usage-v1',
  'conversations',
  'website',
]) {
  const target = resolve(root, `../ai-saas-dashboard/lib/contracts/${name}.generated.ts`);
  const canonical = readFileSync(resolve(root, `src/contracts/${name}.ts`), 'utf8').replace(
    /from '\.\/([a-z0-9-]+)'/g,
    (_match: string, target: string) => `from './${target}.generated'`,
  );
  const generated =
    `// Generated from ai-saas-api/src/contracts/${name}.ts. Do not edit.\n` + canonical;
  if (process.argv.includes('--check')) {
    if (readFileSync(target, 'utf8') !== generated) {
      throw new Error('Chat contract drift: run npm run contracts:sync in ai-saas-api.');
    }
    console.log('Dashboard chat contract matches the canonical protocol.');
  } else {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, generated);
    console.log('Dashboard chat contract synchronized.');
  }
}
