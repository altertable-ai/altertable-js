import { createServer, type IncomingHttpHeaders } from 'node:http';

import { afterEach, beforeEach, expect, it } from 'vitest';

import {
  Altertable,
  type AltertableConfig,
} from '../../packages/altertable-js/dist/index.js';
import audience from '../../specs/product-analytics/fixtures/audience_track_basic.json';
import urls from '../../specs/product-analytics/fixtures/audience_urls.json';
import environment from '../../specs/product-analytics/fixtures/environment_deprecation.json';

type Capture = {
  url: string;
  headers: IncomingHttpHeaders;
  payloads: Array<Record<string, unknown>>;
};

let captures: Capture[];
let endpoint: string;
let cleanup: (() => void) | undefined;
let replyStatus: number;
const server = createServer(async (request, response) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  captures.push({
    url: request.url!,
    headers: request.headers,
    payloads: JSON.parse(Buffer.concat(chunks).toString()),
  });
  // Exercise an actual redirect hop and a retryable response, not a fetch mock.
  if (captures.length === 1 && replyStatus === 307) {
    response.writeHead(307, {
      Location: '/redirected?apiKey=fixture-key',
      'Set-Cookie': 'server_identity=private; Path=/',
    });
  } else {
    response.writeHead(
      replyStatus === 503 && captures.length === 1 ? 503 : 200,
      {
        'Content-Type': 'application/json',
        'Set-Cookie': 'server_identity=private; Path=/',
      }
    );
  }
  response.end('{}');
});

beforeEach(async () => {
  captures = [];
  replyStatus = 200;
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No HTTP port');
  endpoint = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  cleanup?.();
  cleanup = undefined;
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close(error => (error ? reject(error) : resolve()));
  });
});

function start(config: AltertableConfig = {}) {
  const client = new Altertable({ getContext: () => ({}) });
  cleanup = client.init('fixture-key', {
    baseUrl: endpoint,
    mode: 'audience',
    autoCapture: false,
    persistence: 'memory',
    flushIntervalMs: 1_000_000,
    flushEventThreshold: 1_000,
    ...config,
  });
  return client;
}

it('delivers the pinned audience fixture without mutating caller properties', async () => {
  const input = structuredClone(audience.input);
  const client = start();
  client.track(input.event, input.properties);
  await client.flush();
  expect(captures).toHaveLength(1);
  const payload = captures[0]!.payloads[0]!;
  expect(new Date(payload.timestamp as string).toISOString()).toBe(
    payload.timestamp
  );
  expect(Date.now() - Date.parse(payload.timestamp as string)).toBeLessThan(
    5_000
  );
  expect({ ...payload, timestamp: input.timestamp }).toEqual(
    audience.output.payload
  );
  expect(input).toEqual(audience.input);
});

it.each(urls.cases)(
  'reduces fixture context at the HTTP boundary: $input',
  async fixture => {
    const client = start();
    client.track('URL Fixture', {
      $url: fixture.input,
      $referer: fixture.input,
      $viewport: '1234x987',
      environment: 'business-value',
    });
    await client.flush();
    expect(captures[0]!.payloads[0]).toMatchObject({
      mode: 'audience',
      properties: {
        $url: fixture.url,
        $referer: fixture.referer,
        environment: 'business-value',
      },
    });
    expect(captures[0]!.payloads[0]!.properties).not.toHaveProperty(
      '$viewport'
    );
  }
);

it.each(['product', 'audience'] as const)(
  'omits fixture routing injected by a transform in %s mode',
  async mode => {
    const input = structuredClone(environment.input);
    const client = start({
      mode,
      environment: input.environment,
      transformEvent: payload => ({ ...payload, ...input }),
    });
    client.track(input.event, input.properties);
    await client.flush();
    const payload = captures[0]!.payloads[0]!;
    expect(payload).not.toHaveProperty('environment');
    expect(payload.properties).toMatchObject(input.properties);
    expect(payload.event).toBe(environment.output.payload.event);
    expect(payload.timestamp).toBe(environment.output.payload.timestamp);
    if (mode === 'product') {
      expect(payload.distinct_id).toBe(environment.output.payload.distinct_id);
      // The SDK owns the ID, so a transform cannot supply the fixture's.
      expect(payload.insert_id).toMatch(
        /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/
      );
      expect(payload.insert_id).not.toBe(input.insert_id);
    } else {
      expect(payload).toHaveProperty('mode', 'audience');
      expect(payload).not.toHaveProperty('distinct_id');
      expect(payload).not.toHaveProperty('insert_id');
    }
    expect(input).toEqual(environment.input);
  }
);

it.each([200, 307, 503])(
  'uses real HTTP for repeated audience delivery after response %s',
  async status => {
    replyStatus = status;
    const client = start();
    client.track('First');
    await client.flush();
    client.track('Second');
    await client.flush();
    expect(captures).toHaveLength(status === 200 ? 2 : 3);
    for (const capture of captures) {
      expect(capture.url).toContain('apiKey=fixture-key');
      expect(capture.headers).not.toHaveProperty('cookie');
      expect(capture.headers).not.toHaveProperty('cookie2');
      expect(capture.headers).not.toHaveProperty('authorization');
      for (const payload of capture.payloads) {
        expect(payload).toHaveProperty('mode', 'audience');
        for (const key of [
          'distinct_id',
          'anonymous_id',
          'device_id',
          'session_id',
          'insert_id',
        ]) {
          expect(payload).not.toHaveProperty(key);
        }
      }
    }
    if (status === 307) expect(captures[1]!.url).toContain('/redirected?');
  }
);
