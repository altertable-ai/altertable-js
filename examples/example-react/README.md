# Altertable React Example

A React application demonstrating `@altertable/altertable-react` usage with type-safe funnel tracking.

## Quick Start

From the repository root, install dependencies, build the SDK, and create your environment file:

```bash
bun install
bun run build
cp examples/example-react/.env.development.sample examples/example-react/.env.development
```

Fill in `.env.development`, then start the example:

```bash
bun run --filter @altertable/example-react dev
```

Open `http://localhost:3000` to see the example.

## Build

To build with production credentials, copy `.env.production.sample` to `.env.production` in this folder.

```bash
bun run --filter @altertable/example-react build
```
