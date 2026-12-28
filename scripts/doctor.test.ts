import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, expect, test } from 'vitest';

const bun = execFileSync('sh', ['-c', 'command -v bun'], {
  encoding: 'utf8',
}).trim();
const doctor = path.resolve(__dirname, 'doctor.ts');

let root: string;

/** A ready checkout, with fake commands that record the repairs they run. */
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'doctor-'));
  write('.bun-version', execFileSync(bun, ['--version'], { encoding: 'utf8' }));
  write('.node-version', '24.18.0\n');
  write('package.json', '{"devDependencies":{"vitest":"4.1.12"}}');
  write('node_modules/vitest/package.json', '{"version":"4.1.12"}');
  write('packages/core/package.json', '{"scripts":{"build":"tsdown"}}');
  write('packages/core/dist/index.js');
  write('packages/shared/package.json', '{}');
  write('packages/shared/src/index.ts');
  const future = Date.now() / 1000 + 60;
  utimesSync(path.join(root, 'packages/core/dist/index.js'), future, future);
  command('node', 'echo v24.18.0');
  command('docker', 'exit 0');
  command('git', 'echo "git $*" >> repairs; echo " bb6062a specs (v0.14.0)"');
  command('bun', 'echo "bun $*" >> repairs');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function write(file: string, content = '') {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), content);
}

function command(name: string, script: string) {
  write(`bin/${name}`, `#!/bin/sh\n${script}\n`);
  chmodSync(path.join(root, 'bin', name), 0o755);
}

function editSharedSource() {
  const later = Date.now() / 1000 + 120;
  utimesSync(path.join(root, 'packages/shared/src/index.ts'), later, later);
}

function run(...args: string[]) {
  const { status, stdout, stderr } = spawnSync(bun, [doctor, ...args], {
    cwd: root,
    env: { ...process.env, PATH: `${root}/bin:/usr/bin:/bin` },
    encoding: 'utf8',
  });
  return { status, output: stdout + stderr };
}

test('reports a ready checkout', () => {
  expect(run()).toEqual({
    status: 0,
    output:
      '✓ Bun\n✓ Node.js\n✓ Docker\n✓ Analytics spec\n✓ Dependencies\n✓ Package builds\n\nReady.\n',
  });
});

test('fails with the fix for each thing that blocks building or testing', () => {
  command('git', 'echo "-bb6062a specs"');
  write('packages/core/node_modules/knip/package.json', '{"version":"1.0.0"}');
  write(
    'packages/core/package.json',
    '{"scripts":{"build":"tsdown"},"devDependencies":{"knip":"2.0.0"}}'
  );
  editSharedSource();
  const { status, output } = run();
  expect(status).toBe(1);
  expect(output).toContain(`\
✗ Analytics spec: missing, or not at the pinned commit
    fix: git submodule update --init
✗ Dependencies: knip is outdated
    fix: bun install --frozen-lockfile
✗ Package builds: missing, or older than the source
    fix: bun run --filter './packages/*' build
`);
});

test('only warns about tools outside the checkout', () => {
  command('node', 'echo v22.0.0');
  command('docker', 'exit 1');
  const { status, output } = run();
  expect(status).toBe(0);
  expect(output).toContain('! Node.js: found 22.0.0, expected 24.18.0');
  expect(output).toContain('! Docker: not running');
});

test('--fix updates the checkout and builds only when the source changed', () => {
  expect(run('--fix').status).toBe(0);
  const repairs = () => readFileSync(path.join(root, 'repairs'), 'utf8');
  expect(repairs()).toContain('git submodule update --init\n');
  expect(repairs()).toContain('bun install --frozen-lockfile\n');
  expect(repairs()).not.toContain('build');

  editSharedSource();
  run('--fix');
  expect(repairs()).toContain('bun run --filter ./packages/* build\n');
});

test('--fix shows why a repair failed', () => {
  command('bun', 'echo "registry unreachable" >&2; exit 1');
  rmSync(path.join(root, 'node_modules'), { recursive: true });
  const { status, output } = run('--fix');
  expect(status).toBe(1);
  expect(output).toContain('registry unreachable');
});
