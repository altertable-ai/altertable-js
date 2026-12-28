import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, expect, test } from 'vitest';

import { type Check, automatic, fail, instruction, pass } from './check';
import {
  bunCheck,
  dependenciesCheck,
  dockerCheck,
  nodeCheck,
  packageBuildCheck,
  specCheck,
} from './checks';
import { formatReport } from './format';
import { type DoctorOptions, runDoctor } from './run';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function temporaryDirectory() {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'doctor-')));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function write(root: string, path: string, content = '') {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

function age(root: string, path: string, secondsAgo: number) {
  const time = Date.now() / 1000 - secondsAgo;
  utimesSync(join(root, path), time, time);
}

function writePackage(root: string, name: string, manifest: object) {
  write(root, `packages/${name}/package.json`, JSON.stringify(manifest));
  write(root, `packages/${name}/src/index.ts`);
  age(root, `packages/${name}/package.json`, 60);
  age(root, `packages/${name}/src/index.ts`, 60);
}

/** A checkout as `bun run setup` leaves it, with commands from `bin` on PATH. */
function readyCheckout() {
  const root = temporaryDirectory();
  write(root, '.bun-version', '1.5.0\n');
  write(root, '.node-version', '24.18.0\n');
  write(
    root,
    'package.json',
    JSON.stringify({
      workspaces: ['packages/*'],
      devDependencies: { vitest: '4.1.12' },
    })
  );
  write(root, 'node_modules/vitest/package.json', '{"version":"4.1.12"}');
  write(root, 'node_modules/shared/package.json', '{"version":"0.0.0"}');
  writePackage(root, 'core', {
    name: 'core',
    scripts: { build: 'tsdown' },
    devDependencies: { shared: 'workspace:*' },
  });
  writePackage(root, 'segment', {
    name: 'segment',
    scripts: { build: 'tsdown' },
  });
  // Bundled from source, like altertable-shared: it has no build.
  writePackage(root, 'shared', { name: 'shared' });
  for (const name of ['core', 'segment']) {
    write(root, `packages/${name}/dist/index.js`);
    age(root, `packages/${name}/dist/index.js`, 30);
  }
  command(root, 'node', 'echo v24.18.0');
  command(root, 'docker', 'exit 0');
  command(root, 'git', 'echo " bb6062a specs (v0.14.0)"');
  return root;
}

function command(root: string, name: string, script: string) {
  write(root, `bin/${name}`, `#!/bin/sh\n${script}\n`);
  chmodSync(join(root, 'bin', name), 0o755);
}

function context(
  root: string,
  bunVersion = '1.5.0',
  platform: NodeJS.Platform = 'linux'
) {
  return {
    root,
    bunVersion,
    platform,
    env: { PATH: `${join(root, 'bin')}:/usr/bin:/bin` },
  };
}

async function report(
  checks: readonly Check[],
  root: string,
  options?: DoctorOptions
) {
  return (await runDoctor(checks, context(root), options)).map(formatReport);
}

test('a ready checkout passes every check', async () => {
  const root = readyCheckout();
  expect(
    await report(
      [
        bunCheck,
        nodeCheck,
        specCheck,
        dependenciesCheck,
        packageBuildCheck,
        dockerCheck,
      ],
      root
    )
  ).toEqual([
    '✓ Bun: Bun 1.5.0 (.bun-version pins 1.5.0)',
    '✓ Node.js: Node.js 24.18.0 (.node-version pins 24.18.0)',
    '✓ Analytics spec: specs is at the pinned commit',
    '✓ Dependencies: node_modules matches every package.json',
    '✓ Package builds: 2 packages are built from current source',
    '✓ Docker: Docker is running',
  ]);
});

test('a source edit after the last build makes only that package stale', async () => {
  const root = readyCheckout();
  write(root, 'packages/core/src/index.ts', 'export {};');
  expect(await report([packageBuildCheck], root)).toEqual([
    '✗ Package builds: dist is missing or older than its source: core\n    fix: bun run build:packages',
  ]);
});

test('an edit to a bundled module makes the packages that bundle it stale', async () => {
  const root = readyCheckout();
  write(root, 'packages/shared/src/index.ts', 'export {};');
  expect(await report([packageBuildCheck], root)).toEqual([
    '✗ Package builds: dist is missing or older than its source: core\n    fix: bun run build:packages',
  ]);
});

test('a package that was never built is stale', async () => {
  const root = readyCheckout();
  rmSync(join(root, 'packages/segment/dist'), { recursive: true });
  expect(await report([packageBuildCheck], root)).toEqual([
    '✗ Package builds: dist is missing or older than its source: segment\n    fix: bun run build:packages',
  ]);
});

test('editing tests or docs leaves the build current', async () => {
  const root = readyCheckout();
  write(root, 'packages/core/test/index.test.ts');
  write(root, 'packages/core/README.md');
  expect(await report([packageBuildCheck], root)).toEqual([
    '✓ Package builds: 2 packages are built from current source',
  ]);
});

test('a missing spec is fetched, but one at another commit is left alone', async () => {
  const root = readyCheckout();
  command(root, 'git', 'echo "-bb6062a specs"');
  expect(await report([specCheck], root)).toEqual([
    '✗ Analytics spec: the specs submodule is missing; typechecking and integration tests read it\n    fix: git submodule update --init',
  ]);

  command(root, 'git', 'echo "+aaaaaaa specs"');
  const applied: string[] = [];
  expect(
    await report([specCheck], root, {
      repair: true,
      onFix: name => applied.push(name),
    })
  ).toEqual([
    '! Analytics spec: the specs submodule is not at the commit this checkout pins\n    fix: git submodule update --init',
  ]);
  expect(applied).toEqual([]);
});

test('a missing install skips the checks that need it', async () => {
  const root = readyCheckout();
  rmSync(join(root, 'node_modules'), { recursive: true });
  expect(await report([dependenciesCheck, packageBuildCheck], root)).toEqual([
    '✗ Dependencies: node_modules is missing\n    fix: bun install --frozen-lockfile',
    '- Package builds: skipped until Dependencies passes',
  ]);
});

test('an installed version that differs from package.json fails', async () => {
  const root = readyCheckout();
  write(root, 'node_modules/vitest/package.json', '{"version":"4.0.0"}');
  expect(await report([dependenciesCheck], root)).toEqual([
    '✗ Dependencies: node_modules is out of sync with package.json: vitest\n    fix: bun install --frozen-lockfile',
  ]);
});

test('an outdated dependency of one workspace fails', async () => {
  const root = readyCheckout();
  writePackage(root, 'segment', {
    name: 'segment',
    scripts: { build: 'tsdown' },
    devDependencies: { vitest: '3.0.0' },
  });
  const outdated =
    '✗ Dependencies: node_modules is out of sync with package.json: vitest\n    fix: bun install --frozen-lockfile';
  expect(await report([dependenciesCheck], root)).toEqual([outdated]);

  write(
    root,
    'packages/segment/node_modules/vitest/package.json',
    '{"version":"3.0.0"}'
  );
  expect(await report([dependenciesCheck], root)).toEqual([
    '✓ Dependencies: node_modules matches every package.json',
  ]);
});

test('missing tools warn with the manual step that fixes them', async () => {
  const root = readyCheckout();
  command(root, 'node', 'echo v22.0.0');
  command(root, 'docker', 'exit 1');
  expect(
    (
      await runDoctor(
        [bunCheck, nodeCheck, dockerCheck],
        context(root, '1.3.0')
      )
    ).map(formatReport)
  ).toEqual([
    "! Bun: Bun 1.3.0 runs this checkout; .bun-version pins 1.5.0\n    fix: bash -c 'curl -fsSL https://bun.sh/install | bash -s bun-v1.5.0'",
    '! Node.js: Node.js 22.0.0 is on PATH; .node-version pins 24.18.0\n    fix: install Node.js 24.18.0',
    '! Docker: Docker is installed but its daemon is not running; the integration tests need it\n    fix: start the daemon: `sudo systemctl start docker`, or run `dockerd &` as root where there is no service manager',
  ]);
});

test('the Docker fix depends on what is missing and where', async () => {
  const root = readyCheckout();
  command(root, 'docker', 'exit 1');
  const stopped = await runDoctor(
    [dockerCheck],
    context(root, '1.5.0', 'darwin')
  );
  expect(stopped.map(formatReport)).toEqual([
    '! Docker: Docker is installed but its daemon is not running; the integration tests need it\n    fix: open Docker Desktop',
  ]);

  const missing = await runDoctor([dockerCheck], {
    ...context(root),
    env: { PATH: join(root, 'empty') },
  });
  expect(missing.map(formatReport)).toEqual([
    '! Docker: Docker is not installed; the integration tests need it\n    fix: install Docker',
  ]);
});

test('setup applies automatic fixes, checks again, and leaves manual fixes', async () => {
  const root = readyCheckout();
  const fixed = join(root, 'fixed');
  const fixable: Check = {
    name: 'Fixable',
    run: () =>
      existsSync(fixed)
        ? pass('fixed')
        : fail('broken', automatic(['touch', fixed])),
  };
  const manualOnly: Check = {
    name: 'Manual',
    run: () => fail('broken', instruction('ask a human')),
  };
  const applied: string[] = [];
  expect(
    await report([fixable, manualOnly], root, {
      repair: true,
      onFix: name => applied.push(name),
    })
  ).toEqual(['✓ Fixable: fixed', '✗ Manual: broken\n    fix: ask a human']);
  expect(applied).toEqual(['Fixable']);
});

test('a check that throws fails without hiding the others', async () => {
  const root = readyCheckout();
  const broken: Check = {
    name: 'Broken',
    run() {
      throw new Error('unreadable');
    },
  };
  expect(await report([broken, bunCheck], root)).toEqual([
    '✗ Broken: could not run this check: unreadable',
    '✓ Bun: Bun 1.5.0 (.bun-version pins 1.5.0)',
  ]);
});
