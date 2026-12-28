import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import {
  type Check,
  type DoctorContext,
  automatic,
  fail,
  instruction,
  manual,
  pass,
  warn,
} from './check';

type Manifest = Partial<{
  name: string;
  version: string;
  workspaces: string[];
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
}>;

type Workspace = Readonly<{ path: string; manifest: Manifest }>;

const INSTALL = automatic(['bun', 'install', '--frozen-lockfile']);
// Ranges, aliases, and workspace dependencies do not equal a version.
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/;
// Entries of a package that its build does not read.
const NOT_BUILD_INPUTS = new Set([
  'dist',
  'node_modules',
  'coverage',
  'test',
  'vitest.config.ts',
  'README.md',
  'CHANGELOG.md',
  'LICENSE',
]);

/** Same major and minor, and at least the pinned patch. */
function isCompatible(running: string, pinned: string) {
  const [major, minor, patch = 0] = running.split('.').map(Number);
  const [pinnedMajor, pinnedMinor, pinnedPatch = 0] = pinned
    .split('.')
    .map(Number);
  return major === pinnedMajor && minor === pinnedMinor && patch >= pinnedPatch;
}

function pinnedVersion(root: string, file: string) {
  return readFileSync(join(root, file), 'utf8').trim();
}

function readManifest(path: string) {
  return JSON.parse(readFileSync(path, 'utf8')) as Manifest;
}

function runCommand({ root, env }: DoctorContext, command: string[]) {
  const [executable = '', ...args] = command;
  return spawnSync(executable, args, {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: 15_000,
  });
}

function commandOutput(context: DoctorContext, command: string[]) {
  const result = runCommand(context, command);
  return result.status === 0 ? result.stdout.trim() : undefined;
}

/** Every workspace, from the `folder/*` patterns in the root package.json. */
async function readWorkspaces(root: string): Promise<Workspace[]> {
  const { workspaces = [] } = readManifest(join(root, 'package.json'));
  const folders = await Promise.all(
    workspaces.map(async pattern => {
      const parent = dirname(pattern);
      const names = await readdir(join(root, parent));
      return names.map(name => join(parent, name));
    })
  );
  return folders
    .flat()
    .filter(path => existsSync(join(root, path, 'package.json')))
    .map(path => ({
      path,
      manifest: readManifest(join(root, path, 'package.json')),
    }));
}

function allDependencies({ dependencies, devDependencies }: Manifest) {
  return { ...dependencies, ...devDependencies };
}

function summarize(items: readonly string[], limit = 3) {
  const more = items.length > limit ? ` +${items.length - limit} more` : '';
  return items.slice(0, limit).join(', ') + more;
}

/** The newest modification time among the files under `path`. */
async function newestFile(path: string): Promise<number> {
  const info = await stat(path).catch(() => undefined);
  if (!info) return 0;
  if (!info.isDirectory()) return info.mtimeMs;
  const entries = await readdir(path);
  const times = await Promise.all(
    entries.map(entry => newestFile(join(path, entry)))
  );
  return Math.max(0, ...times);
}

async function newestBuildInput(path: string) {
  const entries = await readdir(path);
  const times = await Promise.all(
    entries
      .filter(entry => !NOT_BUILD_INPUTS.has(entry))
      .map(entry => newestFile(join(path, entry)))
  );
  return Math.max(0, ...times);
}

/**
 * The workspaces whose source goes into this one's build: itself, and the
 * private modules it bundles, which have no build of their own.
 */
function bundledWorkspaces(
  workspace: Workspace,
  workspaces: readonly Workspace[]
): Workspace[] {
  const dependencies = allDependencies(workspace.manifest);
  const bundled = workspaces.filter(
    ({ manifest }) =>
      manifest.name !== undefined &&
      manifest.name in dependencies &&
      !manifest.scripts?.build
  );
  return [
    workspace,
    ...bundled.flatMap(module => bundledWorkspaces(module, workspaces)),
  ];
}

export const bunCheck: Check = {
  name: 'Bun',
  run({ root, bunVersion }) {
    const pinned = pinnedVersion(root, '.bun-version');
    if (isCompatible(bunVersion, pinned))
      return pass(`Bun ${bunVersion} (.bun-version pins ${pinned})`);
    return warn(
      `Bun ${bunVersion} runs this checkout; .bun-version pins ${pinned}`,
      manual([
        'bash',
        '-c',
        `curl -fsSL https://bun.sh/install | bash -s bun-v${pinned}`,
      ])
    );
  },
};

export const nodeCheck: Check = {
  name: 'Node.js',
  run(context) {
    const pinned = pinnedVersion(context.root, '.node-version');
    const fix = instruction(`install Node.js ${pinned}`);
    const running = commandOutput(context, ['node', '--version'])?.replace(
      /^v/,
      ''
    );
    if (running === undefined)
      return warn(`node is not on PATH; .node-version pins ${pinned}`, fix);
    if (isCompatible(running, pinned))
      return pass(`Node.js ${running} (.node-version pins ${pinned})`);
    return warn(
      `Node.js ${running} is on PATH; .node-version pins ${pinned}`,
      fix
    );
  },
};

export const specCheck: Check = {
  name: 'Analytics spec',
  run(context) {
    const update = ['git', 'submodule', 'update', '--init'];
    const status = runCommand(context, ['git', 'submodule', 'status', 'specs']);
    if (status.status !== 0)
      return fail(
        'could not read the specs submodule',
        instruction('run `git submodule status specs` and fix what it reports')
      );
    if (status.stdout.startsWith('-'))
      return fail(
        'the specs submodule is missing; typechecking and integration tests read it',
        automatic(update)
      );
    // Not automatic: the difference may be a spec update in progress.
    if (!status.stdout.startsWith(' '))
      return warn(
        'the specs submodule is not at the commit this checkout pins',
        manual(update)
      );
    return pass('specs is at the pinned commit');
  },
};

export const dependenciesCheck: Check = {
  name: 'Dependencies',
  async run({ root }) {
    if (!existsSync(join(root, 'node_modules')))
      return fail('node_modules is missing', INSTALL);
    const workspaces = [
      { path: '', manifest: readManifest(join(root, 'package.json')) },
      ...(await readWorkspaces(root)),
    ];
    const outdated = new Set<string>();
    for (const { path, manifest } of workspaces) {
      for (const [name, specifier] of Object.entries(
        allDependencies(manifest)
      )) {
        // Bun installs a version that differs from the root's in the workspace.
        const installed = [join(root, path), root]
          .map(folder => join(folder, 'node_modules', name, 'package.json'))
          .find(existsSync);
        const matches =
          installed !== undefined &&
          (!EXACT_VERSION.test(specifier) ||
            readManifest(installed).version === specifier);
        if (!matches) outdated.add(name);
      }
    }
    if (outdated.size > 0)
      return fail(
        `node_modules is out of sync with package.json: ${summarize([...outdated])}`,
        INSTALL
      );
    return pass('node_modules matches every package.json');
  },
};

export const packageBuildCheck: Check = {
  name: 'Package builds',
  needs: [dependenciesCheck],
  async run({ root }) {
    const workspaces = await readWorkspaces(root);
    const built = workspaces.filter(
      ({ path, manifest }) =>
        dirname(path) === 'packages' && manifest.scripts?.build
    );
    const stale = await Promise.all(
      built.map(async workspace => {
        const output = await newestFile(join(root, workspace.path, 'dist'));
        const inputs = await Promise.all(
          bundledWorkspaces(workspace, workspaces).map(({ path }) =>
            newestBuildInput(join(root, path))
          )
        );
        return Math.max(...inputs) > output ? [basename(workspace.path)] : [];
      })
    );
    const packages = stale.flat();
    if (packages.length > 0)
      return fail(
        `dist is missing or older than its source: ${summarize(packages)}`,
        automatic(['bun', 'run', 'build:packages'])
      );
    return pass(`${built.length} packages are built from current source`);
  },
};

const DOCKER_NEEDED_BY = 'the integration tests need it';

export const dockerCheck: Check = {
  name: 'Docker',
  run(context) {
    const result = runCommand(context, ['docker', 'info']);
    if (result.status === 0) return pass('Docker is running');
    if (result.error)
      return warn(
        `Docker is not installed; ${DOCKER_NEEDED_BY}`,
        instruction('install Docker')
      );
    return warn(
      `Docker is installed but its daemon is not running; ${DOCKER_NEEDED_BY}`,
      instruction(
        context.platform === 'linux'
          ? 'start the daemon: `sudo systemctl start docker`, or run `dockerd &` as root where there is no service manager'
          : 'open Docker Desktop'
      )
    );
  },
};

/** Report order. Checks run concurrently; `needs` decides what waits for what. */
export const checks: readonly Check[] = [
  bunCheck,
  nodeCheck,
  specCheck,
  dependenciesCheck,
  packageBuildCheck,
  dockerCheck,
];
