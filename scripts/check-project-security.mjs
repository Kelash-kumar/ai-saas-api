import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const excluded = new Set([
  '.git',
  '.local',
  'node_modules',
  'dist',
  '.next',
  'coverage',
  'playwright-report',
  'test-results',
]);
const extensions = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.json',
  '.yml',
  '.yaml',
  '.ps1',
]);
const indicators = [
  /\bfunction\s+_0x[0-9a-f]{3,}\s*\(/i,
  /\b(?:splitLane|spawnNodeScript)\s*\(/,
  /\bnode\s+init(?:\s|$|["'])/,
];

/** Regression guard for the observed injection; not a general malware scanner. */
export async function inspectProject(root) {
  const findings = [];
  if (existsSync(join(root, 'init'))) findings.push('init: unauthorized startup file');
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  for (const hook of ['preinstall', 'install', 'postinstall', 'prepare']) {
    if (manifest.scripts?.[hook])
      findings.push(`package.json: review added ${hook} lifecycle hook`);
  }
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (excluded.has(entry.name) || entry.name.startsWith('.env') || entry.isSymbolicLink())
        continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile() && extensions.has(extname(entry.name))) {
        const source = await readFile(path, 'utf8');
        if (indicators.some((pattern) => pattern.test(source)))
          findings.push(`${relative(root, path)}: suspicious startup or obfuscated loader pattern`);
      }
    }
  }
  await visit(root);
  return findings;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const findings = await inspectProject(root);
  if (findings.length) {
    console.error(findings.join('\n'));
    process.exitCode = 1;
  } else console.log('Project startup and loader regression checks passed.');
}
