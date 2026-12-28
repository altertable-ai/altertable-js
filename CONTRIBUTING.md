# Contributing to the Altertable JavaScript SDKs

## Development Setup

1. Fork and clone the repository
2. Use Bun 1.5.0 and Node 24.18.0 (see `.bun-version` and `.node-version`)
3. Prepare the checkout: `bun run setup`. It installs dependencies, fetches the analytics spec, and builds missing or stale packages
4. Run tests: `bun run test`. They use the sources, so they need no build

Run `setup` again in each new worktree, or when a command reports missing or
stale packages. `bun run doctor` checks the checkout without changing it; add
`--json` for structured output. `setup` is `doctor --fix`: it only applies fixes
inside the checkout, and prints the others, such as starting Docker.

In a cloud session, setup is automatic. See [cloud environments](scripts/cloud/README.md)
to configure one, run the integration tests, or allow a site that the network refuses.

## Making Changes

1. Create a branch from `main`
2. Make your changes
3. Add or update tests
4. Run the main CI checks: `bun run check`. It builds first, which `bun run typecheck` needs
5. Commit using [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, etc.)
6. Open a pull request with a Conventional Commits title

## Code Style

This project uses `bun lint` for linting and `bun fmt` for formatting. Run `bun run lint` before committing; use `bun run lint:fix` to apply available lint fixes and `bun run format` to format.

## Tests

- Unit tests are required for all new functionality
- Run every unit test with `bun run test`, or one file from its package: `cd packages/altertable-js && bunx vitest run test/batcher.test.ts`
- Integration tests send requests from the built SDKs to a mock API, which needs Docker but no credentials. Start it with `bun run mock`, then run `bun run test:integration` in another terminal

## Pull Requests

- Keep PRs focused on a single change
- Leave `CHANGELOG.md` and versions alone: release-please updates them from commit messages
- Ensure CI passes before requesting review

## Workspace tooling

`bun run build` builds workspaces in dependency order, including the React and
Expo examples. `bun run dev` builds once before starting all watchers; use
`dev:packages` or `dev:examples` to select a subset. `bun run test` exits after
running tests; `bun run test:watch` keeps watching.

`bun run check` runs formatting, builds, typechecking, linting, Knip, tests, and
`check:package`. Workspace dependency installation stays separate. `check:package` preserves
the gzip budgets, parses the snippet as ES5, executes the browser global, and
qualifies packed core/React consumers with React 16.14 and current React, using
maintained type definitions for each React major. Each consumer checks Node
imports, browser ESM bundling, and TypeScript NodeNext/Bundler resolution from
an isolated installation. Node selects the core/React SDK CJS builds for React
16.14 interoperability and a shared singleton;
browser bundlers select ESM. Native packed-consumer checks remain separate:

```bash
bun run check:react-native minimum
bun run check:react-native current
```

Declaration generation uses TypeScript 7.0.2. Package scripts
typecheck with `bun check`; source-only build configs keep test helpers out of declarations.
tsdown currently labels its TypeScript 7 API experimental; packed-consumer checks
verify the emitted declarations. The local TypeScript and Vitest base configs
hold shared defaults; native platform settings remain in their package.

Strict checking is enabled in the shared TypeScript base and retained by each
platform overlay. The root project also checks scripts and integration tests.
Type-aware lint rules run with strict null checking enabled.
Tests that deliberately exercise malformed JavaScript inputs mark only those
specific invalid arguments with `@ts-expect-error`, preserving the public types.

SDK and Segment builds use upstream tsdown directly, with explicit targets and
output names. The snippet uses the SWC CLI directly because tsdown/Rolldown
reject ES5 targets. Its config preserves the IIFE boundary to avoid global names.
Preserve all public formats, global filenames, platform exports, and runtime
limits when revisiting that exception.

`bun run knip` checks unused files, exports, and dependencies across the SDK
workspaces, examples, tests, and scripts. Its built-in tsdown, Vitest, Vite, SWC,
and Expo plugins discover normal entry points and preserve package entry exports.
`knip.jsonc` adds the native fixture copied into temporary installations and
records its dynamically installed runtime plus the Expo plugin's optional OTA
updates assumption.

## Pinned analytics spec checks

The integration suite loads the v0.14.0 audience,
URL-reduction and environment-deprecation fixtures from that pin and exercises
the built public client against an ephemeral loopback HTTP server. It needs no
mock API. Run it alone with
`bun run --filter @altertable/altertable-js build` followed by
`bunx vitest run --config scripts/integration/vitest.config.ts scripts/integration/spec-fixtures.integration.test.ts`.

These checks cover Node fetch delivery, redirects and retries, not a browser's
ambient cookie jar or live backend key routing/persistence. Browser transport
option and storage-isolation tests remain in the core unit suite.
