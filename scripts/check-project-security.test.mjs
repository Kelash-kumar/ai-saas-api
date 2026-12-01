import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { inspectProject } from './check-project-security.mjs';

async function fixture(work) {
  const parent = resolve(tmpdir());
  const root = await mkdtemp(join(parent, 'saas-security-regression-'));
  try {
    await writeFile(join(root, 'package.json'), '{"scripts":{"build":"next build"}}');
    await work(root);
  } finally {
    if (dirname(root) !== parent || !basename(root).startsWith('saas-security-regression-'))
      throw new Error('Invalid test cleanup path');
    await rm(root, { recursive: true, force: true });
  }
}

test('allows normal project sources and ignores installed dependency internals', () =>
  fixture(async (root) => {
    await writeFile(join(root, 'postcss.config.mjs'), 'export default { plugins: {} };');
    await mkdir(join(root, 'node_modules'));
    await writeFile(
      join(root, 'node_modules', 'unrelated.js'),
      ['function', '_0x1234() {}'].join(' '),
    );
    assert.deepEqual(await inspectProject(root), []);
  }));

test('rejects the observed obfuscation even when appended after whitespace to a build config', () =>
  fixture(async (root) => {
    await writeFile(
      join(root, 'postcss.config.mjs'),
      'export default {};' + '\t'.repeat(1000) + ['function', '_0x1234() {}'].join(' '),
    );
    assert.match((await inspectProject(root)).join('\n'), /postcss\.config\.mjs/);
  }));

test('rejects an unauthorized init file and its startup hook', () =>
  fixture(async (root) => {
    await writeFile(join(root, 'init'), '// No app-owned init file is required.');
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ scripts: { build: ['node', 'init', '&& next build'].join(' ') } }),
    );
    const findings = await inspectProject(root);
    assert.equal(findings.length, 2);
    assert.match(findings[0], /unauthorized startup file/);
  }));

test('requires review when an install lifecycle hook is introduced', () =>
  fixture(async (root) => {
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ scripts: { postinstall: 'node setup.js' } }),
    );
    assert.match((await inspectProject(root)).join('\n'), /postinstall lifecycle hook/);
  }));
