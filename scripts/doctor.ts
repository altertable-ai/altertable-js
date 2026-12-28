/**
 * Reports whether this checkout can build and test. `--fix` (`bun run setup`)
 * first repairs what it can without changing anything outside the checkout.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';

const FETCH_SPEC = 'git submodule update --init';
const INSTALL = 'bun install --frozen-lockfile';
const BUILD = "bun run --filter './packages/*' build";

type Check = {
  name: string;
  /** Building or testing fails without it. The others only warn. */
  required: boolean;
  findProblem: () => string | undefined;
  fix: string;
};

const checks: Check[] = [
  {
    name: 'Bun',
    required: false,
    findProblem: () => findVersionProblem('.bun-version', Bun.version),
    fix: 'install the version in .bun-version',
  },
  {
    name: 'Node.js',
    required: false,
    findProblem: () =>
      findVersionProblem(
        '.node-version',
        run('node --version').output.replace(/^v/, '')
      ),
    fix: 'install the version in .node-version',
  },
  {
    name: 'Docker',
    required: false,
    findProblem: () =>
      run('docker info').ok
        ? undefined
        : 'not running; only the integration tests need it',
    fix: 'install or start Docker',
  },
  {
    name: 'Analytics spec',
    required: true,
    findProblem: findSpecProblem,
    fix: FETCH_SPEC,
  },
  {
    name: 'Dependencies',
    required: true,
    findProblem: findDependencyProblem,
    fix: INSTALL,
  },
  {
    name: 'Package builds',
    required: true,
    findProblem: findBuildProblem,
    fix: BUILD,
  },
];

if (process.argv.includes('--fix')) {
  repair(FETCH_SPEC);
  repair(INSTALL);
  // The others finish at once when there is nothing to do.
  if (findBuildProblem()) repair(BUILD);
}

for (const { name, required, findProblem, fix } of checks) {
  const problem = findProblem();
  if (!problem) {
    console.info(`✓ ${name}`);
    continue;
  }
  console.info(`${required ? '✗' : '!'} ${name}: ${problem}\n    fix: ${fix}`);
  if (required) process.exitCode = 1;
}
console.info(
  process.exitCode ? '\nNot ready. Run `bun run setup`.' : '\nReady.'
);

function findVersionProblem(file: string, current: string) {
  const pinned = readFileSync(file, 'utf8').trim();
  return current === pinned
    ? undefined
    : `found ${current || 'none'}, expected ${pinned}`;
}

function findSpecProblem() {
  // Git marks a submodule that is missing or at another commit in the first column.
  return run('git submodule status specs').output.startsWith(' ')
    ? undefined
    : 'missing, or not at the pinned commit';
}

function findDependencyProblem() {
  for (const manifest of glob(
    'package.json',
    '{packages,examples}/*/package.json'
  )) {
    const { dependencies, devDependencies } = readJson(manifest);
    for (const [name, version] of Object.entries<string>({
      ...dependencies,
      ...devDependencies,
    })) {
      // Bun installs a version that differs from the root's inside the workspace.
      const installed = [manifest.replace('package.json', ''), '']
        .map(folder => `${folder}node_modules/${name}/package.json`)
        .find(existsSync);
      if (!installed) return `${name} is missing`;
      // Ranges, aliases, and workspace links do not name an exact version.
      if (/^\d/.test(version) && readJson(installed).version !== version)
        return `${name} is outdated`;
    }
  }
}

/** Treats the packages as one build: some bundle the source of others. */
function findBuildProblem() {
  const lastEdit = newestFile(
    'packages/*/src/**',
    'packages/*/{package.json,tsdown.config.mts,index.js,.swcrc}'
  );
  const stale = glob('packages/*/package.json').some(
    manifest =>
      readJson(manifest).scripts?.build &&
      newestFile(manifest.replace('package.json', 'dist/**')) < lastEdit
  );
  return stale ? 'missing, or older than the source' : undefined;
}

function repair(command: string) {
  console.info(`→ ${command}`);
  const { ok, output } = run(command);
  if (!ok) console.error(output);
}

function run(command: string) {
  const { status, stdout, stderr } = spawnSync(command, {
    shell: true,
    encoding: 'utf8',
  });
  return { ok: status === 0, output: (stdout + stderr).trimEnd() };
}

function newestFile(...patterns: string[]) {
  return Math.max(0, ...glob(...patterns).map(path => statSync(path).mtimeMs));
}

/** Bun does not match a slash inside braces, so pass such patterns separately. */
function glob(...patterns: string[]) {
  return patterns.flatMap(pattern => [
    ...new Bun.Glob(pattern).scanSync({ dot: true }),
  ]);
}

function readJson(path: string) {
  return JSON.parse(readFileSync(path, 'utf8'));
}
