# Altertable JavaScript SDK

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

A modern, type-safe analytics SDK for capturing and sending events to Altertable. Built with TypeScript, featuring React integration and comprehensive developer tooling.

## Packages

| Package                                                                     | Description                                                                      | NPM                                                                                                                             |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| [`@altertable/altertable-js`](./packages/altertable-js)                     | Core JavaScript SDK for capturing and sending analytics events                   | [![npm](https://img.shields.io/npm/v/@altertable/altertable-js)](https://www.npmjs.com/package/@altertable/altertable-js)       |
| [`@altertable/altertable-react`](./packages/altertable-react)               | React SDK with hooks and type-safe funnel tracking                               | [![npm](https://img.shields.io/npm/v/@altertable/altertable-react)](https://www.npmjs.com/package/@altertable/altertable-react) |
| [`@altertable/altertable-react-native`](./packages/altertable-react-native) | React Native SDK with persistent identity, offline delivery, and screen tracking | –                                                                                                                               |
| [`@altertable/altertable-snippet`](./packages/altertable-snippet)           | ES5-compatible snippet for legacy browser support                                | –                                                                                                                               |

## Examples

| Example                                                   | Description                                                | Port   | Framework                        |
| --------------------------------------------------------- | ---------------------------------------------------------- | ------ | -------------------------------- |
| [`example-react`](./examples/example-react)               | React application showcasing funnel tracking               | `3000` | React + Vite + TypeScript        |
| [`example-react-native`](./examples/example-react-native) | Native identity, offline delivery, and navigation tracking | `8081` | Expo + React Native + TypeScript |

## Quick Start

For detailed installation and usage instructions, see the package-specific documentation:

- **[Core JavaScript SDK](./packages/altertable-js/README.md)** – Installation, API reference, and examples
- **[React SDK](./packages/altertable-react/README.md)** – React hooks, providers, and type-safe funnel tracking
- **[React Native SDK](./packages/altertable-react-native/README.md)** – AsyncStorage, app lifecycle, and screen tracking

## Development

### Prerequisites

- Install Node.js (see [`.node-version`](./.node-version))
- Install Bun (see [`.bun-version`](./.bun-version))

### Setup

```bash
# Install dependencies, fetch the analytics spec, and build the packages
bun run setup

# Run tests
bun run test
```

### Scripts

| Script             | Description                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------- |
| `setup`            | Prepare a fresh clone or worktree, or repair a stale one                                    |
| `doctor`           | Report what `setup` would repair, without changing anything                                 |
| `dev`              | Build, then watch all packages and examples                                                 |
| `dev:packages`     | Watch packages only                                                                         |
| `dev:examples`     | Watch examples only                                                                         |
| `test`             | Run unit tests across all packages and scripts                                              |
| `test:watch`       | Run unit tests in watch mode                                                                |
| `test:integration` | Build the core and React Native SDKs, then test them against a mock API. Start `mock` first |
| `mock`             | Run the mock API with Docker                                                                |
| `build`            | Build all packages and examples                                                             |
| `build:packages`   | Build packages only                                                                         |
| `typecheck`        | Check types. Run `build` first                                                              |
| `lint`, `lint:fix` | Report or fix lint issues                                                                   |
| `format`           | Format the code                                                                             |
| `check`            | Run everything CI requires, except the integration tests and `check:react-native`           |
| `clean`            | Delete build output                                                                         |

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the workflow, single-file tests, and tooling details.

## Releasing

Releases are automated with [release-please](https://github.com/googleapis/release-please):

1. Merge conventional commits into `main` (`fix:` for patch, `feat:` for minor, `feat!:` for major)
2. release-please opens/updates a release PR, such as `chore: release v1.7.0`, with version and changelog updates
3. Merge the release PR
4. The `release-please.yml` workflow publishes the SDK packages to npm through trusted publishing

`@altertable/altertable-js`, `@altertable/altertable-react`, and `@altertable/altertable-react-native` share one version and are published together. The workflow fails before publishing if their versions differ or if GitHub OIDC is unavailable. It does not use an `NPM_TOKEN`.

Configure the npm trusted publisher for all three packages with the GitHub organization `altertable-ai`, repository `altertable-js`, workflow filename `release-please.yml`, and the `npm publish` action. The React Native package requires its initial npm package and trusted publisher setup before its first automated release. To recover an existing release, manually run the **Release Please** workflow from `main`. Recovery is retry-safe: versions already present on npm are skipped before each package is attempted.

## Documentation

- [Core SDK Documentation](./packages/altertable-js/README.md)
- [React SDK Documentation](./packages/altertable-react/README.md)
- [React Native SDK Documentation](./packages/altertable-react-native/README.md)
- [API Reference](./packages/altertable-js/README.md#api-reference)

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

[MIT](./LICENSE)

## Links

- [Website](https://altertable.ai)
- [GitHub Repository](https://github.com/altertable-ai/altertable-js)
