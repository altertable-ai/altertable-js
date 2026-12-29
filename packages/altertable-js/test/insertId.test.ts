import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  Altertable,
  getStorageKeys,
  type AltertableConfig,
  TrackingConsent,
} from '../src';

const REGEXP_UUID =
  /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

type SentRecord = {
  event?: string;
  distinct_id: string;
  insert_id: string;
};

const cleanups: Array<() => void> = [];
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
let beaconMock: ReturnType<typeof vi.fn<typeof navigator.sendBeacon>>;

beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'));
  beaconMock = vi.fn<typeof navigator.sendBeacon>().mockReturnValue(true);
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: beaconMock,
  });
});

afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function start(config: AltertableConfig = {}) {
  const client = new Altertable();
  cleanups.push(
    client.init('key', {
      autoCapture: false,
      persistence: 'localStorage',
      flushIntervalMs: 1_000_000,
      flushEventThreshold: 1_000,
      ...config,
    })
  );
  return client;
}

/** The records of each request, in order. */
function requests(): SentRecord[][] {
  return fetchMock.mock.calls.map(([, options]) =>
    JSON.parse(options!.body as string)
  );
}

async function beaconRecords(): Promise<SentRecord[]> {
  const bodies = await Promise.all(
    beaconMock.mock.calls.map(([, body]) => readBlob(body as Blob))
  );
  return bodies.flatMap(body => JSON.parse(body));
}

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

function insertIds(records: SentRecord[]) {
  return records.map(record => record.insert_id);
}

it('gives every record its own ID, including identical calls', async () => {
  const client = start();
  client.track('Same', { a: 1 });
  client.track('Same', { a: 1 });
  client.identify('u_1');
  client.updateTraits({ plan: 'pro' });
  client.alias('u_2');
  await client.flush();

  const ids = insertIds(requests().flat());
  expect(ids).toHaveLength(5);
  expect(new Set(ids).size).toBe(5);
  for (const id of ids) expect(id).toMatch(REGEXP_UUID);
});

it('creates UUIDs where crypto.randomUUID is missing', async () => {
  vi.stubGlobal('crypto', undefined);
  const client = start();
  for (let index = 0; index < 50; index += 1) client.track('Event');
  await client.flush();

  const ids = insertIds(requests().flat());
  expect(new Set(ids).size).toBe(50);
  for (const id of ids) expect(id).toMatch(REGEXP_UUID);
});

it('does not let a transform choose the ID', async () => {
  const client = start({
    transformEvent: event => ({ ...event, insert_id: 'fixed' }),
  });
  client.track('Event');
  await client.flush();
  expect(requests()[0]![0]!.insert_id).toMatch(REGEXP_UUID);
});

it('reuses the IDs when a request is retried and when its batch is resent', async () => {
  vi.useFakeTimers();
  fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
  const client = start();
  client.track('First');
  client.track('Second');
  const failed = expect(client.flush()).rejects.toThrow();
  await vi.runOnlyPendingTimersAsync();
  await vi.runOnlyPendingTimersAsync();
  await failed;

  fetchMock.mockResolvedValue(new Response('{}'));
  await client.flush();

  const [first, ...repeats] = requests().map(insertIds);
  expect(new Set(first).size).toBe(2);
  expect(repeats.length).toBeGreaterThanOrEqual(2);
  for (const repeat of repeats) expect(repeat).toEqual(first);
});

it('reuses the ID after an unload send and after a restart', async () => {
  start().track('Event');
  window.dispatchEvent(new Event('pagehide'));
  const [unloaded] = await beaconRecords();
  cleanups.splice(0).forEach(cleanup => cleanup());

  await start().flush();

  expect(unloaded!.insert_id).toMatch(REGEXP_UUID);
  expect(insertIds(requests().flat())).toEqual([unloaded!.insert_id]);
});

it('keeps the ID of an event that waited for consent', async () => {
  const client = start({ trackingConsent: TrackingConsent.PENDING });
  client.track('Event');
  client.configure({ trackingConsent: TrackingConsent.GRANTED });
  await client.flush();
  expect(insertIds(requests().flat())).toEqual([
    expect.stringMatching(REGEXP_UUID),
  ]);
});

it('assigns a lasting ID to events stored by an older SDK version', async () => {
  localStorage.setItem(
    getStorageKeys('key').events,
    JSON.stringify({
      version: 1,
      expiresAt: Date.now() + 60_000,
      order: [{ eventType: 'track', index: 0 }],
      buffers: {
        track: [
          {
            event: 'Stored',
            timestamp: '2026-01-01T00:00:00.000Z',
            distinct_id: 'u_1',
            anonymous_id: null,
            properties: {},
          },
        ],
        identify: [],
        alias: [],
      },
    })
  );
  start();
  // Unload delivery does not save the buffer, so the ID must already be stored.
  window.dispatchEvent(new Event('pagehide'));
  const [unloaded] = await beaconRecords();
  cleanups.splice(0).forEach(cleanup => cleanup());

  await start().flush();

  expect(unloaded).toMatchObject({ event: 'Stored', distinct_id: 'u_1' });
  expect(unloaded!.insert_id).toMatch(REGEXP_UUID);
  expect(insertIds(requests().flat())).toEqual([unloaded!.insert_id]);
});
