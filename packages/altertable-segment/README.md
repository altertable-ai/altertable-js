# @altertable/altertable-segment

Segment destination for Altertable. This package lets you forward events from Segment to your Altertable instance.

## Installation

This package is designed to be used within [Segment's Functions environment](https://www.twilio.com/docs/segment/connections/functions/environment). It's not meant to be installed directly in your application.

## Usage

In Segment, create a new Destination Function and copy/paste the content of `dist/index.mjs` file into the editor body.

Segment does not update deployed functions: to upgrade, paste the new `dist/index.mjs` into the existing function.

## Configuration

The destination requires the following settings:

- **apiKey** (required): Your environment-bound Product Analytics API key
- **environment** (deprecated): Ignored and omitted from payloads. The API key determines the environment; replace legacy keys with one bound to the target environment, then remove this setting.
- **endpoint** (optional): Custom Altertable API endpoint (defaults to `https://api.altertable.ai`)
- **samplingRate** (optional): Sampling rate for events (defaults to `1`)
- **skip5xxErrors** (optional): Skip 5xx errors (defaults to `false`)

## Unsupported Events

The following events throw `EventNotSupported` errors:

- **Group**: Group events are not supported
- **Delete**: Delete events are not supported

In a batch, the supported events are sent before the error is thrown.

## Error Handling

The destination implements automatic retry logic:

- **Network errors**: Throws `RetryError` for connection failures
- **5xx errors**: Throws `RetryError` for server errors, unless `skip5xxErrors` is enabled
- **429 errors**: Throws `RetryError` for rate limits
- **Other 4xx errors**: Throws `ValidationError`, as retrying a rejected payload fails the same way

Segment will automatically retry `RetryError`s based on your function settings.

## Deduplication

Each event's Segment `messageId` is sent as `insert_id`. Altertable drops events whose `insert_id` was already received in the last 7 days, so Segment retries and batch redeliveries are not ingested twice.

## Development

```bash
# Build the package
bun run build

# Watch mode for development
bun run dev

# Type check
bun run typecheck
```

## License

MIT
