import '../../../test-utils/matchers/toRequestApi';
import {
  PROPERTY_LIB,
  PROPERTY_LIB_VERSION,
} from '@altertable/altertable-shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createStorageMock } from '../../../test-utils/mocks/storageMock';
import {
  setupBeaconAvailable,
  setupBeaconUnavailable,
} from '../../../test-utils/networkMode';
import {
  AUTO_CAPTURE_INTERVAL_MS,
  EVENT_PAGEVIEW,
  PREFIX_ANONYMOUS_ID,
  PREFIX_DEVICE_ID,
  PREFIX_SESSION_ID,
  PROPERTY_REFERER,
  PROPERTY_RELEASE,
  PROPERTY_URL,
  PROPERTY_VIEWPORT,
} from '../src/constants';
import { Altertable, type AltertableConfig } from '../src/core';
import * as loggerModule from '../src/lib/debugLogger';
import { ApiError, NetworkError } from '../src/lib/error';
import * as storageModule from '../src/lib/storage';
import { UserId, UserTraits } from '../src/types';

const REGEXP_DATE_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const REGEXP_SESSION_ID = new RegExp(`^${PREFIX_SESSION_ID}-`);
const REGEXP_DEVICE_ID = new RegExp(`^${PREFIX_DEVICE_ID}-`);
const REGEXP_ANONYMOUS_ID = new RegExp(`^${PREFIX_ANONYMOUS_ID}-`);

function createSessionData(overrides: Record<string, any> = {}) {
  return JSON.stringify({
    distinctId: 'anonymous-test-uuid-1-1234567890',
    anonymousId: null,
    sessionId: 'session-test-uuid-2-1234567890',
    deviceId: 'device-test-uuid-3-1234567890',
    lastEventAt: null,
    trackingConsent: 'granted',
    ...overrides,
  });
}

function setupWindow({
  url = 'http://localhost/page',
  referrer = null,
}: { url?: string; referrer?: string | null } = {}) {
  Object.defineProperty(global.window, 'location', {
    value: { href: url },
    writable: true,
    configurable: true,
  });

  Object.defineProperty(global.window.document, 'referrer', {
    value: referrer,
    writable: true,
    configurable: true,
  });
}

describe('Altertable', () => {
  let altertable: Altertable;
  const cleanups: (() => void)[] = [];
  const apiKey = 'test-api-key';
  const viewPort = '1024x768';

  function getFetchCallBodyParsed(callIndex: number) {
    const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
    const fetchOptions = mockFetch.mock.calls[callIndex][1];
    const parsed = JSON.parse(fetchOptions.body as string);
    return Array.isArray(parsed) && parsed.length === 1 ? parsed[0] : parsed;
  }

  function setupAltertable(overrides: Partial<AltertableConfig> = {}) {
    return altertable.init(apiKey, {
      baseUrl: 'http://localhost',
      autoCapture: false,
      trackingConsent: 'granted',
      persistence: 'memory',
      // Immediate flush keeps most tests synchronous; batching is covered in dedicated tests.
      flushEventThreshold: 1,
      flushIntervalMs: 86_400_000,
      ...overrides,
    });
  }

  beforeEach(async () => {
    const init = Altertable.prototype.init;
    vi.spyOn(Altertable.prototype, 'init').mockImplementation(function (
      this: Altertable,
      ...args: Parameters<Altertable['init']>
    ) {
      const cleanup = init.apply(this, args);
      cleanups.push(cleanup);
      return cleanup;
    });

    // Mock crypto.randomUUID for deterministic testing
    let idCounter = 0;
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      idCounter++;
      return `test-uuid-${idCounter}-${Date.now()}` as `${string}-${string}-${string}-${string}-${string}`;
    });

    // Mock createDebugLogger noise; keep warn / warnDev real so .toWarnDev() can assert on console.warn
    const realLoggerFactory = (
      await vi.importActual<typeof import('../src/lib/debugLogger')>(
        '../src/lib/debugLogger'
      )
    ).createDebugLogger;
    vi.spyOn(loggerModule, 'createDebugLogger').mockImplementation(
      (...args) => {
        const logger = realLoggerFactory(...args);
        return {
          ...logger,
          log: vi.fn(),
          error: vi.fn(),
          logHeader: vi.fn(),
          logEvent: vi.fn(),
        };
      }
    );

    // Default to beacon available
    setupBeaconAvailable();

    // Default window state for deterministic tests
    setupWindow();
    Object.defineProperty(global.navigator, 'onLine', {
      configurable: true,
      value: true,
    });

    if (altertable?.['_isInitialized']) {
      altertable.reset({ resetDeviceId: true });
    }
    localStorage.clear();
    sessionStorage.clear();
    for (const cookie of document.cookie.split(';')) {
      document.cookie = `${cookie.split('=')[0].trim()}=; Max-Age=0; path=/`;
    }
    altertable = new Altertable();
  });

  afterEach(() => {
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('initialization', () => {
    describe('successful initialization', () => {
      it('sends page event with current URL when auto-capture enabled', () => {
        setupWindow({
          url: 'http://localhost/test-page?foo=bar&baz=qux',
        });

        expect(() => {
          altertable.init(apiKey, {
            baseUrl: 'http://localhost',
            autoCapture: true,
            trackingConsent: 'granted',
            flushEventThreshold: 1,
            flushIntervalMs: 86_400_000,
          });
        }).toRequestApi('/track', {
          apiKey,
          baseUrl: 'http://localhost',
          payload: {
            event: EVENT_PAGEVIEW,
            timestamp: expect.stringMatching(REGEXP_DATE_ISO),
            device_id: expect.stringMatching(REGEXP_DEVICE_ID),
            distinct_id: expect.stringMatching(REGEXP_ANONYMOUS_ID),
            anonymous_id: null,
            session_id: expect.stringMatching(REGEXP_SESSION_ID),
            properties: {
              [PROPERTY_LIB]: 'TEST_LIB_NAME',
              [PROPERTY_LIB_VERSION]: 'TEST_LIB_VERSION',
              [PROPERTY_URL]: 'http://localhost/test-page',
              [PROPERTY_VIEWPORT]: viewPort,
              [PROPERTY_REFERER]: null,
              foo: 'bar',
              baz: 'qux',
            },
          },
        });
      });

      it('uses default base URL when not specified', () => {
        altertable.init(apiKey, {
          autoCapture: false,
          trackingConsent: 'granted',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });

        expect(() => {
          altertable.track('eventName', { foo: 'bar' });
        }).toRequestApi('/track', {
          apiKey,
          baseUrl: 'https://api.altertable.ai',
          payload: {
            event: 'eventName',
            device_id: expect.stringMatching(REGEXP_DEVICE_ID),
            distinct_id: expect.stringMatching(REGEXP_ANONYMOUS_ID),
            timestamp: expect.stringMatching(REGEXP_DATE_ISO),
            anonymous_id: null,
            session_id: expect.stringMatching(REGEXP_SESSION_ID),
            properties: {
              [PROPERTY_LIB]: 'TEST_LIB_NAME',
              [PROPERTY_LIB_VERSION]: 'TEST_LIB_VERSION',
              foo: 'bar',
            },
          },
        });
      });

      it('includes release ID in properties when specified', () => {
        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          release: '04ed05b',
          trackingConsent: 'granted',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });

        expect(() => {
          altertable.track('eventName');
        }).toRequestApi('/track', {
          payload: expect.objectContaining({
            event: 'eventName',
            properties: expect.objectContaining({
              [PROPERTY_RELEASE]: '04ed05b',
            }),
          }),
        });
      });

      it('returns a cleanup that stops scheduled delivery', async () => {
        vi.useFakeTimers();
        const client = new Altertable();
        const cleanup = client.init(apiKey, {
          autoCapture: false,
          persistence: 'memory',
          flushIntervalMs: 1_000,
        });
        client.track('Buffered Before Cleanup');
        cleanup();
        await vi.advanceTimersByTimeAsync(2_000);
        await client.flush();
        expect(fetch).not.toHaveBeenCalled();
      });

      it('does not send page event when auto-capture disabled', () => {
        expect(() => {
          altertable.init(apiKey, {
            baseUrl: 'http://localhost',
            autoCapture: false,
            trackingConsent: 'granted',
            flushEventThreshold: 1,
            flushIntervalMs: 86_400_000,
          });
        }).not.toRequestApi('/track');
      });

      it('detects URL changes and sends page events', () => {
        setupWindow({ url: 'http://localhost/initial-page' });

        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: true,
          trackingConsent: 'granted',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });

        // Simulate URL change and trigger page event directly
        setupWindow({ url: 'http://localhost/changed-page' });

        expect(() => {
          altertable.page('http://localhost/changed-page');
        }).toRequestApi('/track', {
          payload: expect.objectContaining({
            event: EVENT_PAGEVIEW,
            properties: expect.objectContaining({
              [PROPERTY_URL]: 'http://localhost/changed-page',
            }),
          }),
        });
      });

      it('tracks referrer when URL changes', () => {
        vi.useFakeTimers();
        setupWindow({ url: 'http://localhost/initial-page' });

        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: true,
          trackingConsent: 'granted',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });

        setupWindow({ url: 'http://localhost/changed-page' });
        vi.advanceTimersByTime(AUTO_CAPTURE_INTERVAL_MS);

        expect(getFetchCallBodyParsed(1)).toMatchObject({
          event: EVENT_PAGEVIEW,
          properties: { [PROPERTY_REFERER]: 'http://localhost/initial-page' },
        });
      });

      it('includes correct referrer in pageview payload when auto-capture detects URL change', () => {
        vi.useFakeTimers();
        setupWindow({ url: 'http://localhost/page-1' });

        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: true,
          trackingConsent: 'granted',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });

        // Navigate to page-2
        setupWindow({ url: 'http://localhost/page-2' });
        expect(() => {
          vi.advanceTimersByTime(AUTO_CAPTURE_INTERVAL_MS);
        }).toRequestApi('/track', {
          payload: expect.objectContaining({
            event: EVENT_PAGEVIEW,
            properties: expect.objectContaining({
              [PROPERTY_URL]: 'http://localhost/page-2',
              [PROPERTY_REFERER]: 'http://localhost/page-1',
            }),
          }),
        });

        // Navigate to page-3
        setupWindow({ url: 'http://localhost/page-3' });
        expect(() => {
          vi.advanceTimersByTime(AUTO_CAPTURE_INTERVAL_MS);
        }).toRequestApi('/track', {
          payload: expect.objectContaining({
            event: EVENT_PAGEVIEW,
            properties: expect.objectContaining({
              [PROPERTY_URL]: 'http://localhost/page-3',
              [PROPERTY_REFERER]: 'http://localhost/page-2',
            }),
          }),
        });
      });

      it('properly cleans up auto-capture listeners', () => {
        const addEventListenerSpy = vi.spyOn(global.window, 'addEventListener');
        const removeEventListenerSpy = vi.spyOn(
          global.window,
          'removeEventListener'
        );
        const clearIntervalSpy = vi.spyOn(global, 'clearInterval');

        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: true,
          trackingConsent: 'granted',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });

        expect(addEventListenerSpy).toHaveBeenCalledWith(
          'popstate',
          expect.any(Function)
        );
        expect(addEventListenerSpy).toHaveBeenCalledWith(
          'hashchange',
          expect.any(Function)
        );

        altertable.configure({ autoCapture: false });

        expect(removeEventListenerSpy).toHaveBeenCalledWith(
          'popstate',
          expect.any(Function)
        );
        expect(removeEventListenerSpy).toHaveBeenCalledWith(
          'hashchange',
          expect.any(Function)
        );
        expect(clearIntervalSpy).toHaveBeenCalled();
      });
    });

    describe('error handling', () => {
      it('throws when API key is empty', () => {
        expect(() => {
          altertable.init('', { baseUrl: 'http://localhost' });
        }).toThrow('[Altertable] Missing API key');
      });

      it('throws when API key is null', () => {
        expect(() => {
          altertable.init(null as any, { baseUrl: 'http://localhost' });
        }).toThrow('[Altertable] Missing API key');
      });

      it('throws when API key is undefined', () => {
        expect(() => {
          altertable.init(undefined as any, { baseUrl: 'http://localhost' });
        }).toThrow('[Altertable] Missing API key');
      });
    });

    describe('re-initialization', () => {
      it('clears command queue on re-init so queued items do not replay under new API key', () => {
        const otherApiKey = 'other-api-key';

        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          trackingConsent: 'pending',
          persistence: 'memory',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });

        altertable.track('stale-event', { stale: true });
        altertable.track('stale-event-2', { stale: true });
        expect(altertable['_queue'].getSize()).toBe(2);

        const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
        mockFetch.mockClear();

        altertable.init(otherApiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          trackingConsent: 'granted',
          persistence: 'memory',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });

        expect(altertable['_queue'].getSize()).toBe(0);

        const bodies = mockFetch.mock.calls.map(call =>
          String(call[1]?.body ?? '')
        );
        expect(bodies.some(body => body.includes('stale-event'))).toBe(false);

        altertable.track('fresh-after-reinit', { fresh: true });
        expect(mockFetch).toHaveBeenCalled();
        const lastCall = mockFetch.mock.calls.at(-1)!;
        expect(String(lastCall[1].body)).toContain('fresh-after-reinit');
        expect(String(lastCall[0])).toContain(
          `apiKey=${encodeURIComponent(otherApiKey)}`
        );
      });
    });
  });

  describe('tracking', () => {
    describe('transformEvent', () => {
      it('transforms automatically captured page views after the payload is constructed', () => {
        setupWindow({ url: 'http://localhost/articles/analytics?source=rss' });
        const transformEvent = vi.fn(event => ({
          ...event,
          properties: {
            ...event.properties,
            article_title: 'Analytics without friction',
            tags: ['analytics', 'sdk'],
          },
        }));

        expect(() => {
          setupAltertable({ autoCapture: true, transformEvent });
        }).toRequestApi('/track', {
          payload: expect.objectContaining({
            event: EVENT_PAGEVIEW,
            properties: expect.objectContaining({
              [PROPERTY_URL]: 'http://localhost/articles/analytics',
              source: 'rss',
              article_title: 'Analytics without friction',
              tags: ['analytics', 'sdk'],
            }),
          }),
        });

        expect(transformEvent).toHaveBeenCalledTimes(1);
        expect(transformEvent).toHaveBeenCalledWith({
          event: EVENT_PAGEVIEW,
          timestamp: expect.stringMatching(REGEXP_DATE_ISO),
          device_id: expect.stringMatching(REGEXP_DEVICE_ID),
          distinct_id: expect.stringMatching(REGEXP_ANONYMOUS_ID),
          anonymous_id: null,
          session_id: expect.stringMatching(REGEXP_SESSION_ID),
          properties: expect.objectContaining({
            [PROPERTY_LIB]: 'TEST_LIB_NAME',
            [PROPERTY_LIB_VERSION]: 'TEST_LIB_VERSION',
            [PROPERTY_URL]: 'http://localhost/articles/analytics',
            [PROPERTY_VIEWPORT]: viewPort,
            [PROPERTY_REFERER]: null,
            source: 'rss',
          }),
        });
      });

      it('transforms manually tracked events', () => {
        setupAltertable({
          transformEvent: event => ({
            ...event,
            event: `Web: ${event.event}`,
            properties: {
              ...event.properties,
              application: 'dashboard',
            },
          }),
        });

        expect(() => {
          altertable.track('Button Clicked', { button: 'save' });
        }).toRequestApi('/track', {
          payload: expect.objectContaining({
            event: 'Web: Button Clicked',
            properties: expect.objectContaining({
              button: 'save',
              application: 'dashboard',
            }),
          }),
        });
      });

      it('discards an event when the transformer returns null', () => {
        setupAltertable({ transformEvent: () => null });
        const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
        mockFetch.mockClear();

        altertable.track('Sensitive Event');

        expect(mockFetch).not.toHaveBeenCalled();
        expect(altertable['_queue'].getSize()).toBe(0);
      });

      it('uses the transformer configured after initialization', () => {
        setupAltertable();
        altertable.configure({
          transformEvent: event => ({
            ...event,
            properties: { ...event.properties, configured: true },
          }),
        });

        expect(() => {
          altertable.track('Configured Event');
        }).toRequestApi('/track', {
          payload: expect.objectContaining({
            properties: expect.objectContaining({ configured: true }),
          }),
        });
      });

      it('allows disabling a configured transformer', () => {
        setupAltertable({ transformEvent: () => null });
        altertable.configure({ transformEvent: undefined });

        expect(() => {
          altertable.track('Untransformed Event');
        }).toRequestApi('/track', {
          payload: expect.objectContaining({ event: 'Untransformed Event' }),
        });
      });

      it('applies the configured transformer when replaying pre-init events', () => {
        const client = new Altertable();
        client.track('Queued Event', { queued: true });

        expect(() => {
          client.init(apiKey, {
            baseUrl: 'http://localhost',
            autoCapture: false,
            trackingConsent: 'granted',
            persistence: 'memory',
            flushEventThreshold: 1,
            flushIntervalMs: 86_400_000,
            transformEvent: event => ({
              ...event,
              properties: { ...event.properties, transformed: true },
            }),
          });
        }).toRequestApi('/track', {
          payload: expect.objectContaining({
            event: 'Queued Event',
            properties: expect.objectContaining({
              queued: true,
              transformed: true,
            }),
          }),
        });
      });

      it('transforms consent-pending events once before replay', () => {
        const transformEvent = vi.fn(event => ({
          ...event,
          properties: { ...event.properties, transformed: true },
        }));
        setupAltertable({ trackingConsent: 'pending', transformEvent });
        const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
        mockFetch.mockClear();

        altertable.track('Pending Event');

        expect(mockFetch).not.toHaveBeenCalled();
        expect(transformEvent).toHaveBeenCalledOnce();

        expect(() => {
          altertable.configure({ trackingConsent: 'granted' });
        }).toRequestApi('/track', {
          payload: expect.objectContaining({
            event: 'Pending Event',
            properties: expect.objectContaining({ transformed: true }),
          }),
        });
        expect(transformEvent).toHaveBeenCalledOnce();
      });

      it('does not transform identity or alias payloads', () => {
        const transformEvent = vi.fn(event => event);
        setupAltertable({ transformEvent });

        altertable.identify('user-123', { plan: 'pro' });
        altertable.updateTraits({ role: 'admin' });
        altertable.alias('merged-user-123');

        expect(transformEvent).not.toHaveBeenCalled();
      });

      it('drops the event and reports transformer errors', () => {
        const transformError = new Error('Could not redact event');
        const onError = vi.fn();
        setupAltertable({
          onError,
          transformEvent: () => {
            throw transformError;
          },
        });
        const errorSpy = vi.spyOn(altertable['_logger'], 'error');
        const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
        mockFetch.mockClear();

        altertable.track('Sensitive Event', { secret: 'redact-me' });

        expect(mockFetch).not.toHaveBeenCalled();
        expect(onError).toHaveBeenCalledOnce();
        expect(onError).toHaveBeenCalledWith(transformError);
        expect(errorSpy).toHaveBeenCalledWith('Failed to transform event', {
          error: transformError,
        });
        expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('redact-me');
      });

      it('normalizes non-Error values thrown by the transformer', () => {
        const onError = vi.fn();
        const throwUnknown = (value: unknown): never => {
          throw value;
        };
        setupAltertable({
          onError,
          transformEvent: () => throwUnknown('transform failed'),
        });

        altertable.track('Broken Event');

        expect(onError).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'transform failed' })
        );
      });

      it('logs the transformed payload in debug mode', () => {
        setupAltertable({
          debug: true,
          transformEvent: event => ({
            ...event,
            properties: { ...event.properties, transformed: true },
          }),
        });
        const logEventSpy = vi.spyOn(altertable['_logger'], 'logEvent');

        altertable.track('Debug Event');

        expect(logEventSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            properties: expect.objectContaining({ transformed: true }),
          }),
          { trackingConsent: 'granted' }
        );
      });
    });

    describe('track() method', () => {
      it('reports an event that cannot be serialized and keeps tracking', async () => {
        const onError = vi.fn();
        const circular: Record<string, unknown> = {};
        circular.self = circular;
        altertable.track('Queued Circular', circular);
        altertable.track('Queued');
        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          trackingConsent: 'pending',
          onError,
        });
        altertable.track('Pending');
        altertable.configure({ trackingConsent: 'granted' });
        altertable.track('Circular', circular);
        altertable.track('Valid');
        await altertable.flush();

        expect(onError).toHaveBeenCalledTimes(2);
        const sentEvents = vi
          .mocked(fetch)
          .mock.calls.flatMap(([, options]) =>
            JSON.parse(options!.body as string)
          )
          .map(({ event }: { event: string }) => event);
        expect(sentEvents).toEqual(['Queued', 'Pending', 'Valid']);
      });

      it('sends track event with custom properties', () => {
        setupAltertable();

        expect(() => {
          altertable.track('eventName', { foo: 'bar' });
        }).toRequestApi('/track', {
          payload: expect.objectContaining({
            event: 'eventName',
            properties: expect.objectContaining({
              foo: 'bar',
            }),
          }),
        });
      });

      it('delivers events queued before initialization', async () => {
        const client = new Altertable();
        client.track('test-event', { foo: 'bar' });
        expect(fetch).not.toHaveBeenCalled();
        const cleanup = client.init(apiKey, {
          persistence: 'memory',
          autoCapture: false,
        });
        try {
          await client.flush();
          expect(getFetchCallBodyParsed(0)).toMatchObject({
            event: 'test-event',
            properties: expect.objectContaining({ foo: 'bar' }),
          });
        } finally {
          cleanup();
        }
      });

      it('always includes current URL in track events', () => {
        setupWindow({ url: 'http://localhost/test-page?param=value' });
        setupAltertable();

        expect(() => {
          altertable.track('eventName', { foo: 'bar' });
        }).toRequestApi('/track', {
          payload: expect.objectContaining({
            event: 'eventName',
            properties: expect.objectContaining({
              [PROPERTY_URL]: 'http://localhost/test-page',
              foo: 'bar',
            }),
          }),
        });
      });

      it('handles malformed URLs gracefully', () => {
        setupWindow({ url: 'not-a-valid-url' });
        setupAltertable();

        expect(() => {
          altertable.track('eventName');
        }).toRequestApi('/track', {
          payload: expect.objectContaining({
            event: 'eventName',
            properties: expect.objectContaining({
              [PROPERTY_URL]: 'not-a-valid-url',
            }),
          }),
        });
      });

      it('works when no URL is available', () => {
        // Mock window to be undefined to simulate SSR environment
        const originalWindow = global.window;
        delete (global as any).window;

        setupAltertable();

        expect(() => {
          altertable.track('eventName', { foo: 'bar' });
        }).toRequestApi('/track', {
          payload: expect.objectContaining({
            event: 'eventName',
            properties: expect.objectContaining({
              foo: 'bar',
              [PROPERTY_URL]: null,
            }),
          }),
        });

        // Restore window
        global.window = originalWindow;
      });
    });

    describe('page() method', () => {
      it('sends page event with specified URL', () => {
        setupAltertable();

        expect(() => {
          altertable.page('http://localhost/test-page');
        }).toRequestApi('/track', {
          payload: expect.objectContaining({
            event: EVENT_PAGEVIEW,
            properties: expect.objectContaining({
              [PROPERTY_URL]: 'http://localhost/test-page',
            }),
          }),
        });
      });

      it('delivers events queued before initialization', async () => {
        const client = new Altertable();
        client.page('http://localhost/test');
        expect(fetch).not.toHaveBeenCalled();
        const cleanup = client.init(apiKey, {
          persistence: 'memory',
          autoCapture: false,
        });
        try {
          await client.flush();
          expect(getFetchCallBodyParsed(0)).toMatchObject({
            event: EVENT_PAGEVIEW,
            properties: expect.objectContaining({
              [PROPERTY_URL]: 'http://localhost/test',
            }),
          });
        } finally {
          cleanup();
        }
      });
    });
  });

  describe('configuration', () => {
    describe('configure() method', () => {
      it('throws when called before initialization', () => {
        expect(() => {
          altertable.configure({ debug: true });
        }).toThrow(
          '[Altertable] The client must be initialized with init() before configuring.'
        );
      });

      it('updates single configuration option', () => {
        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          debug: false,
          trackingConsent: 'granted',
        });

        altertable.configure({ debug: true });

        const logEventSpy = vi.spyOn(altertable['_logger'], 'logEvent');
        altertable.track('test-event', { foo: 'bar' });

        expect(logEventSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            event: 'test-event',
            properties: expect.objectContaining({
              foo: 'bar',
            }),
          }),
          { trackingConsent: 'granted' }
        );
      });

      it('updates multiple configuration options at once', () => {
        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          debug: false,
          environment: 'production',
          trackingConsent: 'granted',
        });

        altertable.configure({
          debug: true,
          environment: 'staging',
          release: 'v1.0.0',
        });

        const logEventSpy = vi.spyOn(altertable['_logger'], 'logEvent');
        altertable.track('test-event', { foo: 'bar' });

        expect(logEventSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            event: 'test-event',
            properties: expect.objectContaining({
              [PROPERTY_RELEASE]: 'v1.0.0',
              foo: 'bar',
            }),
          }),
          { trackingConsent: 'granted' }
        );
      });
    });

    describe('debug logging', () => {
      it('calls logHeader when debug enabled on init', () => {
        const logHeaderSpy = vi.spyOn(altertable['_logger'], 'logHeader');

        altertable.init('TEST_API_KEY', {
          debug: true,
          autoCapture: false,
          trackingConsent: 'granted',
        });

        expect(logHeaderSpy).toHaveBeenCalledTimes(1);
      });

      it('does not call logHeader when debug disabled on init', () => {
        const logHeaderSpy = vi.spyOn(altertable['_logger'], 'logHeader');

        altertable.init('TEST_API_KEY', {
          debug: false,
          autoCapture: false,
          trackingConsent: 'granted',
        });

        expect(logHeaderSpy).toHaveBeenCalledTimes(0);
      });

      it('calls logEvent when debug enabled and track called', () => {
        const logEventSpy = vi.spyOn(altertable['_logger'], 'logEvent');

        altertable.init('TEST_API_KEY', {
          debug: true,
          autoCapture: false,
          trackingConsent: 'granted',
        });

        altertable.track('test-event', { foo: 'bar' });

        expect(logEventSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            event: 'test-event',
            properties: expect.objectContaining({
              foo: 'bar',
            }),
          }),
          { trackingConsent: 'granted' }
        );
      });

      it('does not call logEvent when debug disabled and track called', () => {
        const logEventSpy = vi.spyOn(altertable['_logger'], 'logEvent');

        altertable.init('TEST_API_KEY', {
          debug: false,
          autoCapture: false,
        });

        altertable.track('test-event', { foo: 'bar' });

        expect(logEventSpy).toHaveBeenCalledTimes(0);
      });
    });
  });

  describe('persistence configuration', () => {
    it('uses localStorage+cookie as default persistence strategy', () => {
      const selectStorageSpy = vi
        .spyOn(storageModule, 'selectStorage')
        .mockReturnValue(createStorageMock());

      altertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
      });

      expect(selectStorageSpy).toHaveBeenCalledWith('localStorage+cookie', {
        onFallback: expect.any(Function),
        onError: expect.any(Function),
      });
    });

    it('uses custom persistence strategy when provided', () => {
      const selectStorageSpy = vi
        .spyOn(storageModule, 'selectStorage')
        .mockReturnValue(createStorageMock());

      altertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        persistence: 'memory',
      });

      expect(selectStorageSpy).toHaveBeenCalledWith('memory', {
        onFallback: expect.any(Function),
        onError: expect.any(Function),
      });
    });

    it('uses persistence as the default event persistence strategy', () => {
      vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
        createStorageMock()
      );
      const selectEventStorageSpy = vi
        .spyOn(storageModule, 'selectEventStorage')
        .mockReturnValue(createStorageMock());

      altertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        persistence: 'memory',
      });

      expect(selectEventStorageSpy).toHaveBeenCalledWith('memory', {
        onFallback: expect.any(Function),
        onError: expect.any(Function),
      });
    });

    it('allows disabling durable event persistence', () => {
      vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
        createStorageMock()
      );
      const selectEventStorageSpy = vi.spyOn(
        storageModule,
        'selectEventStorage'
      );

      altertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        flushEventThreshold: 20,
        eventPersistence: false,
      });
      altertable.track('memory-only-event');

      expect(selectEventStorageSpy).not.toHaveBeenCalled();
    });

    it('warns when storage fallback occurs', () => {
      vi.spyOn(storageModule, 'selectStorage').mockImplementation(
        (_type, { onFallback }) => {
          onFallback('localStorage not supported, falling back to memory.');
          return createStorageMock();
        }
      );

      expect(() => {
        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          persistence: 'localStorage',
        });
      }).toWarnDev(
        '[Altertable] localStorage not supported, falling back to memory.'
      );
    });
  });

  describe('user identification', () => {
    describe('identify() method', () => {
      it('identifies user with valid user ID and empty traits', () => {
        setupAltertable();
        const userId: UserId = 'user123';

        expect(() => {
          altertable.identify(userId);
        }).toRequestApi('/identify', {
          payload: {
            device_id: expect.stringMatching(REGEXP_DEVICE_ID),
            traits: {},
            distinct_id: userId,
            anonymous_id: expect.stringMatching(REGEXP_ANONYMOUS_ID),
          },
        });
      });

      it('identifies user with valid user ID and traits', () => {
        setupAltertable();
        const userId: UserId = 'user123';
        const traits: UserTraits = { email: 'user@example.com' };

        expect(() => {
          altertable.identify(userId, traits);
        }).toRequestApi('/identify', {
          payload: {
            device_id: expect.stringMatching(REGEXP_DEVICE_ID),
            traits,
            distinct_id: userId,
            anonymous_id: expect.stringMatching(REGEXP_ANONYMOUS_ID),
          },
        });
      });

      it('throws error for reserved user ID', () => {
        setupAltertable();
        expect(() => {
          altertable.identify('anonymous_id');
        }).toThrow(
          '[Altertable] User ID "anonymous_id" is a reserved identifier and cannot be used.'
        );
      });

      it('throws error for empty user ID', () => {
        setupAltertable();
        expect(() => {
          altertable.identify('');
        }).toThrow(
          '[Altertable] User ID cannot be empty or contain only whitespace.'
        );
      });

      it('throws error for null user ID', () => {
        setupAltertable();
        expect(() => {
          // @ts-expect-error Deliberately invalid JavaScript input must still fail at runtime.
          altertable.identify(null);
        }).toThrow(
          '[Altertable] User ID cannot be empty or contain only whitespace.'
        );
      });

      it('throws error for undefined user ID', () => {
        setupAltertable();
        expect(() => {
          // @ts-expect-error Deliberately invalid JavaScript input must still fail at runtime.
          altertable.identify(undefined);
        }).toThrow(
          '[Altertable] User ID cannot be empty or contain only whitespace.'
        );
      });

      it('warns and resets when calling identify on an already identified user', () => {
        setupAltertable();
        altertable.identify('user123', { email: 'user@example.com' });
        const originalSessionId = altertable['_sessionManager'].getSessionId();

        expect(() => {
          altertable.identify('user124', { email: 'user2@example.com' });
        }).toWarnDev(
          '[Altertable] User "user124" is already identified as "user123".\n\nThe session has been automatically reset. Use alias() to link the new ID to the existing one if intentional.'
        );

        // Should now be the new user after auto-reset
        expect(altertable['_sessionManager'].getDistinctId()).toBe('user124');
        // Session ID should be reset
        expect(altertable['_sessionManager'].getSessionId()).not.toBe(
          originalSessionId
        );
      });

      it('queues when called before initialization', () => {
        const uninitializedAltertable = new Altertable();
        expect(() => {
          uninitializedAltertable.identify('user123', {
            email: 'test@example.com',
          });
        }).not.toThrow();
        expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(1);
        expect(uninitializedAltertable['_queue'].getAll()[0]).toEqual({
          type: 'command',
          method: 'identify',
          args: ['user123', { email: 'test@example.com' }],
        });
      });

      it('logs identify events when debug mode is enabled', () => {
        const consoleSpy = vi
          .spyOn(console, 'groupCollapsed')
          .mockImplementation(() => {});
        const consoleLogSpy = vi
          .spyOn(console, 'log')
          .mockImplementation(() => {});
        const consoleTableSpy = vi
          .spyOn(console, 'table')
          .mockImplementation(() => {});
        const consoleGroupEndSpy = vi
          .spyOn(console, 'groupEnd')
          .mockImplementation(() => {});

        setupAltertable({ debug: true });
        altertable.identify('user123', { email: 'user@example.com' });

        expect(consoleSpy).toHaveBeenCalledWith(
          '[Altertable] %cIdentify%c user123 %c',
          'background: #a855f7; color: #ffffff; padding: 2px 8px; border-radius: 6px; font-weight: 400;',
          'font-weight: 600;',
          ''
        );

        expect(consoleLogSpy).toHaveBeenCalledWith(
          '%cDistinct ID %cuser123',
          expect.any(String),
          expect.any(String)
        );

        expect(consoleTableSpy).toHaveBeenCalledWith({
          email: 'user@example.com',
        });

        expect(consoleGroupEndSpy).toHaveBeenCalled();
        consoleSpy.mockRestore();
        consoleLogSpy.mockRestore();
        consoleTableSpy.mockRestore();
        consoleGroupEndSpy.mockRestore();
      });

      it('should accept a user ID that is the same as the current distinct ID', () => {
        setupAltertable();
        const userId: UserId = 'user123';

        expect(() =>
          altertable.identify(userId, { email: 'user@example.com' })
        ).toRequestApi('/identify', {
          payload: {
            device_id: expect.stringMatching(REGEXP_DEVICE_ID),
            traits: { email: 'user@example.com' },
            distinct_id: userId,
            anonymous_id: expect.stringMatching(REGEXP_ANONYMOUS_ID),
          },
        });

        expect(() =>
          altertable.identify(userId, { email: 'user@example.com' })
        ).toRequestApi('/identify', {
          payload: {
            device_id: expect.stringMatching(REGEXP_DEVICE_ID),
            traits: { email: 'user@example.com' },
            distinct_id: userId,
            anonymous_id: expect.stringMatching(REGEXP_ANONYMOUS_ID),
          },
        });
      });

      it('should not persist to storage when identify() is called again with the same user ID', () => {
        const storageMock = createStorageMock();
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(storageMock);

        expect(storageMock.setItem).toHaveBeenCalledTimes(0);

        setupAltertable();
        const sessionStorageCalls = () =>
          storageMock.setItem.mock.calls.filter(
            ([key]) => key === 'atbl.v2.test-api-key.session'
          );
        expect(sessionStorageCalls()).toHaveLength(1);

        altertable.identify('user123', { email: 'user@example.com' });
        expect(sessionStorageCalls()).toHaveLength(2);
        expect(storageMock.setItem).toHaveBeenCalledWith(
          'atbl.v2.test-api-key.session',
          expect.stringContaining('"distinctId":"user123"')
        );

        altertable.identify('user123', { email: 'user@example.com' });
        expect(sessionStorageCalls()).toHaveLength(2);
      });
    });

    describe('updateTraits() method', () => {
      it('updates traits for identified user', () => {
        setupAltertable();
        altertable.identify('user123', { email: 'user@example.com' });

        const newTraits = { name: 'John Doe', plan: 'premium' };
        expect(() => {
          altertable.updateTraits(newTraits);
        }).toRequestApi('/identify', {
          payload: {
            device_id: expect.stringMatching(REGEXP_DEVICE_ID),
            traits: newTraits,
            distinct_id: 'user123',
            anonymous_id: expect.stringMatching(REGEXP_ANONYMOUS_ID),
            session_id: expect.stringMatching(REGEXP_SESSION_ID),
          },
        });
      });

      it('warns and skips when called without identifying user', () => {
        setupAltertable();

        expect(() => {
          altertable.updateTraits({ email: 'user@example.com' });
        }).toWarnDev(
          '[Altertable] User must be identified with identify() before updating traits.'
        );
      });

      it('logs updateTraits events when debug mode is enabled', () => {
        const consoleSpy = vi
          .spyOn(console, 'groupCollapsed')
          .mockImplementation(() => {});
        const consoleLogSpy = vi
          .spyOn(console, 'log')
          .mockImplementation(() => {});
        const consoleTableSpy = vi
          .spyOn(console, 'table')
          .mockImplementation(() => {});
        const consoleGroupEndSpy = vi
          .spyOn(console, 'groupEnd')
          .mockImplementation(() => {});

        setupAltertable({ debug: true });
        altertable.identify('user123', { email: 'user@example.com' });

        // Clear previous calls
        consoleSpy.mockClear();
        consoleLogSpy.mockClear();
        consoleTableSpy.mockClear();
        consoleGroupEndSpy.mockClear();

        altertable.updateTraits({ name: 'John Doe', plan: 'premium' });

        expect(consoleSpy).toHaveBeenCalledWith(
          '[Altertable] %cIdentify%c user123 %c',
          'background: #a855f7; color: #ffffff; padding: 2px 8px; border-radius: 6px; font-weight: 400;',
          'font-weight: 600;',
          ''
        );

        expect(consoleLogSpy).toHaveBeenCalledWith(
          '%cDistinct ID %cuser123',
          expect.any(String),
          expect.any(String)
        );

        expect(consoleTableSpy).toHaveBeenCalledWith({
          name: 'John Doe',
          plan: 'premium',
        });

        expect(consoleGroupEndSpy).toHaveBeenCalled();
        consoleSpy.mockRestore();
        consoleLogSpy.mockRestore();
        consoleTableSpy.mockRestore();
        consoleGroupEndSpy.mockRestore();
      });
    });
  });

  describe('alias() method', () => {
    it('aliases user to a new ID', () => {
      setupAltertable();
      altertable.alias('user456');
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('/alias?'),
        expect.objectContaining({ method: 'POST' })
      );
      expect(getFetchCallBodyParsed(0)).toMatchObject({
        device_id: expect.stringMatching(REGEXP_DEVICE_ID),
        new_user_id: 'user456',
        distinct_id: expect.stringMatching(REGEXP_ANONYMOUS_ID),
        anonymous_id: null,
      });
    });

    it('logs alias when debug is enabled', () => {
      setupAltertable({ debug: true });
      const logAliasSpy = vi
        .spyOn(altertable['_logger'], 'logAlias')
        .mockImplementation(() => {});

      altertable.alias('user456');

      expect(logAliasSpy).toHaveBeenCalledTimes(1);
      logAliasSpy.mockRestore();
    });

    it('throws error for reserved new user ID', () => {
      setupAltertable();
      expect(() => {
        altertable.alias('anonymous_id');
      }).toThrow(
        '[Altertable] User ID "anonymous_id" is a reserved identifier and cannot be used.'
      );
    });

    it('throws error for empty new user ID', () => {
      setupAltertable();
      expect(() => {
        altertable.alias('');
      }).toThrow(
        '[Altertable] User ID cannot be empty or contain only whitespace.'
      );
    });

    it('throws error for null new user ID', () => {
      setupAltertable();
      expect(() => {
        // @ts-expect-error Deliberately invalid JavaScript input must still fail at runtime.
        altertable.alias(null);
      }).toThrow(
        '[Altertable] User ID cannot be empty or contain only whitespace.'
      );
    });

    it('throws error for undefined new user ID', () => {
      setupAltertable();
      expect(() => {
        // @ts-expect-error Deliberately invalid JavaScript input must still fail at runtime.
        altertable.alias(undefined);
      }).toThrow(
        '[Altertable] User ID cannot be empty or contain only whitespace.'
      );
    });

    it('can call alias before identifying the user', () => {
      setupAltertable();

      expect(() => {
        altertable.alias('user456');
      }).toRequestApi('/alias', {
        payload: expect.objectContaining({
          new_user_id: 'user456',
          distinct_id: expect.stringMatching(REGEXP_ANONYMOUS_ID),
          anonymous_id: null,
        }),
      });

      expect(() => {
        altertable.identify('user123', { email: 'user@example.com' });
      }).toRequestApi('/identify');
    });

    it('can call alias after identifying the user', () => {
      setupAltertable();

      altertable.identify('user123', { email: 'user@example.com' });

      expect(() => {
        altertable.alias('user456');
      }).toRequestApi('/alias', {
        payload: expect.objectContaining({
          new_user_id: 'user456',
          distinct_id: 'user123',
          anonymous_id: expect.stringMatching(REGEXP_ANONYMOUS_ID),
        }),
      });
    });
  });

  describe('session management', () => {
    describe('session ID generation', () => {
      it('generates new session ID on initialization', () => {
        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
        });

        const sessionId = altertable['_sessionManager'].getSessionId();
        expect(sessionId).toMatch(REGEXP_SESSION_ID);
      });

      it('persists session ID across page reloads', () => {
        const testAnonymousId = 'anonymous-test-uuid-1-1234567890';
        const testSessionId = 'session-test-uuid-2-1234567890';
        const existingSessionData = createSessionData({
          anonymousId: testAnonymousId,
          sessionId: testSessionId,
        });

        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock({
            getItem: vi
              .fn()
              .mockImplementation(key =>
                key === 'atbl.v2.test-api-key.session'
                  ? existingSessionData
                  : null
              ),
          })
        );

        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
        });

        const sessionId = altertable['_sessionManager'].getSessionId();
        expect(sessionId).toBe(testSessionId);
      });
    });

    describe('session renewal', () => {
      it('regenerates session ID when event sent after 30 minutes', () => {
        vi.useFakeTimers();
        const testAnonymousId = 'anonymous-test-uuid-3-1234567890';
        const testSessionId = 'session-test-uuid-4-1234567890';
        const thirtyMinutesAgo = new Date(
          Date.now() - 30 * 60 * 1000 - 1000
        ).toISOString();
        const existingSessionData = createSessionData({
          anonymousId: testAnonymousId,
          sessionId: testSessionId,
          lastEventAt: thirtyMinutesAgo,
        });

        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock({
            getItem: vi
              .fn()
              .mockImplementation(key =>
                key === 'atbl.v2.test-api-key.session'
                  ? existingSessionData
                  : null
              ),
          })
        );

        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });

        const initialSessionId = altertable['_sessionManager'].getSessionId();
        expect(initialSessionId).toBe(testSessionId);

        expect(() => {
          altertable.track('test-event', { foo: 'bar' });
        }).toRequestApi('/track', {
          payload: expect.objectContaining({
            event: 'test-event',
            session_id: expect.stringMatching(REGEXP_SESSION_ID),
            properties: expect.objectContaining({
              foo: 'bar',
            }),
          }),
        });

        const newSessionId = altertable['_sessionManager'].getSessionId();
        expect(newSessionId).not.toBe(testSessionId);
        expect(newSessionId).toMatch(REGEXP_SESSION_ID);

        vi.useRealTimers();
      });

      it('does not regenerate session ID when event sent within 30 minutes', () => {
        vi.useFakeTimers();
        const testAnonymousId = 'anonymous-test-uuid-5-1234567890';
        const testSessionId = 'session-test-uuid-6-1234567890';
        const twentyNineMinutesAgo = new Date(
          Date.now() - 29 * 60 * 1000
        ).toISOString();
        const existingSessionData = createSessionData({
          anonymousId: testAnonymousId,
          sessionId: testSessionId,
          lastEventAt: twentyNineMinutesAgo,
        });

        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock({
            getItem: vi
              .fn()
              .mockImplementation(key =>
                key === 'atbl.v2.test-api-key.session'
                  ? existingSessionData
                  : null
              ),
          })
        );

        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });

        const initialSessionId = altertable['_sessionManager'].getSessionId();
        expect(initialSessionId).toBe(testSessionId);

        expect(() => {
          altertable.track('test-event', { foo: 'bar' });
        }).toRequestApi('/track', {
          payload: expect.objectContaining({
            event: 'test-event',
            session_id: testSessionId,
            properties: expect.objectContaining({
              foo: 'bar',
            }),
          }),
        });

        const currentSessionId = altertable['_sessionManager'].getSessionId();
        expect(currentSessionId).toBe(testSessionId);

        vi.useRealTimers();
      });
    });

    describe('reset() method', () => {
      it('resets user ID when called', () => {
        setupAltertable();
        altertable.identify('user123', { email: 'user@example.com' });

        const originalUserId = altertable['_sessionManager'].getDistinctId();
        expect(originalUserId).toBe('user123');

        altertable.reset();
        const distinctId = altertable['_sessionManager'].getDistinctId();
        expect(distinctId).toMatch(REGEXP_ANONYMOUS_ID);
        const anonymousId = altertable['_sessionManager'].getAnonymousId();
        expect(anonymousId).toBeNull();
      });

      it('resets session ID when called with default parameters', () => {
        setupAltertable();
        altertable.identify('user123', { email: 'user@example.com' });

        const originalSessionId = altertable['_sessionManager'].getSessionId();
        const originalUserId = altertable['_sessionManager'].getDistinctId();

        expect(originalUserId).toBe('user123');

        altertable.reset();

        const newSessionId = altertable['_sessionManager'].getSessionId();
        expect(newSessionId).not.toEqual(originalSessionId);
        expect(newSessionId).toMatch(REGEXP_SESSION_ID);

        const newDistinctId = altertable['_sessionManager'].getDistinctId();
        expect(newDistinctId).toMatch(REGEXP_ANONYMOUS_ID);
        const newAnonymousId = altertable['_sessionManager'].getAnonymousId();
        expect(newAnonymousId).toBeNull();
      });

      it('resets device ID when called with resetDeviceId', () => {
        setupAltertable();
        altertable.identify('user123', { email: 'user@example.com' });

        const originalDeviceId = altertable['_sessionManager'].getDeviceId();

        altertable.reset({ resetDeviceId: true });

        const newDeviceId = altertable['_sessionManager'].getDeviceId();
        expect(newDeviceId).not.toEqual(originalDeviceId);
        expect(newDeviceId).toMatch(REGEXP_DEVICE_ID);
      });

      it('clears pre-init queue when called before initialization', () => {
        const uninitializedAltertable = new Altertable();
        uninitializedAltertable.track('queued-event', { foo: 'bar' });
        expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(1);

        uninitializedAltertable.reset();
        expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(0);
      });
    });
  });

  describe('storage system', () => {
    describe('data persistence', () => {
      it('saves user data to storage when identify called', () => {
        const storageMock = createStorageMock();

        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(storageMock);

        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          trackingConsent: 'granted',
        });
        altertable.identify('user123', { email: 'user@example.com' });

        expect(storageMock.setItem).toHaveBeenCalledWith(
          'atbl.v2.test-api-key.session',
          expect.stringContaining('"distinctId":"user123"')
        );

        const sessionStorageCalls = storageMock.setItem.mock.calls.filter(
          ([key]) => key === 'atbl.v2.test-api-key.session'
        );
        const storedData = JSON.parse(sessionStorageCalls.at(-1)![1]);
        expect(storedData).toMatchObject({
          anonymousId: expect.stringMatching(REGEXP_ANONYMOUS_ID),
          sessionId: expect.stringMatching(REGEXP_SESSION_ID),
          distinctId: 'user123',
          lastEventAt: null,
        });
      });

      it('recovers storage data on initialization', () => {
        const testAnonymousId = 'anonymous-test-uuid-3-1234567890';
        const testSessionId = 'session-test-uuid-4-1234567890';
        const existingData = createSessionData({
          anonymousId: testAnonymousId,
          sessionId: testSessionId,
          distinctId: 'user123',
          lastEventAt: '2023-01-01T00:00:00.000Z',
        });

        const storageMock = createStorageMock({
          getItem: vi
            .fn()
            .mockImplementation(key =>
              key === 'atbl.v2.test-api-key.session' ? existingData : null
            ),
        });

        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(storageMock);

        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          trackingConsent: 'granted',
        });

        const anonymousId = altertable['_sessionManager'].getAnonymousId();
        const sessionId = altertable['_sessionManager'].getSessionId();
        const distinctId = altertable['_sessionManager'].getDistinctId();
        const lastEventAt = altertable['_sessionManager'].getLastEventAt();
        expect(anonymousId).toBe(testAnonymousId);
        expect(sessionId).toBe(testSessionId);
        expect(distinctId).toBe('user123');
        expect(lastEventAt).toBe('2023-01-01T00:00:00.000Z');
      });

      it('handles corrupted storage data gracefully', () => {
        const storageMock = createStorageMock({
          getItem: vi
            .fn()
            .mockImplementation(key =>
              key === 'atbl.v2.test-api-key.session' ? 'invalid-json' : null
            ),
        });

        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(storageMock);

        expect(() => {
          altertable.init(apiKey, {
            baseUrl: 'http://localhost',
            autoCapture: false,
            trackingConsent: 'granted',
          });
        }).toWarnDev(
          '[Altertable] Failed to parse storage data. Resetting session data.'
        );

        const distinctId = altertable['_sessionManager'].getDistinctId();
        const sessionId = altertable['_sessionManager'].getSessionId();
        const anonymousId = altertable['_sessionManager'].getAnonymousId();
        expect(distinctId).toMatch(REGEXP_ANONYMOUS_ID);
        expect(sessionId).toMatch(REGEXP_SESSION_ID);
        expect(anonymousId).toBeNull();
      });
    });

    describe('storage key construction', () => {
      it('constructs storage key from the API key', () => {
        const storageMock = createStorageMock();

        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(storageMock);

        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          trackingConsent: 'granted',
        });

        expect(storageMock.setItem).toHaveBeenCalledWith(
          'atbl.v2.test-api-key.session',
          expect.anything()
        );
      });

      it('ignores the deprecated environment when constructing storage keys', () => {
        const storageMock = createStorageMock();

        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(storageMock);

        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          environment: 'development',
          trackingConsent: 'granted',
        });

        expect(storageMock.setItem).toHaveBeenCalledWith(
          'atbl.v2.test-api-key.session',
          expect.anything()
        );
      });
    });

    describe('storage migration', () => {
      it('migrates data when persistence strategy changes', () => {
        const initialStorageMock = createStorageMock();
        const newStorageMock = createStorageMock();
        const initialEventStorageMock = createStorageMock();
        const newEventStorageMock = createStorageMock();
        const migrateSpy = vi.fn();
        const eventMigrateSpy = vi.fn();

        newStorageMock.migrate = migrateSpy;
        newEventStorageMock.migrate = eventMigrateSpy;

        vi.spyOn(storageModule, 'selectStorage')
          .mockReturnValueOnce(initialStorageMock)
          .mockReturnValueOnce(newStorageMock);
        vi.spyOn(storageModule, 'selectEventStorage')
          .mockReturnValueOnce(initialEventStorageMock)
          .mockReturnValueOnce(newEventStorageMock);

        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          persistence: 'localStorage+cookie',
          trackingConsent: 'granted',
        });

        altertable.configure({ persistence: 'memory' });

        expect(migrateSpy).toHaveBeenCalledWith(initialStorageMock, [
          'atbl.v2.test-api-key.session',
        ]);
        expect(eventMigrateSpy).toHaveBeenCalledWith(initialEventStorageMock, [
          'atbl.v2.test-api-key.events',
        ]);
      });

      it('wires logger.warn as selectStorage onFallback when configure changes persistence', () => {
        setupAltertable({ persistence: 'memory' });
        const storageMock = createStorageMock();

        vi.spyOn(storageModule, 'selectStorage').mockImplementation(
          (_type, { onFallback }) => {
            onFallback('persistence fallback during configure');
            return storageMock;
          }
        );

        expect(() => {
          altertable.configure({ persistence: 'localStorage' });
        }).toWarnDev('[Altertable] persistence fallback during configure');

        expect(storageMock.migrate).toHaveBeenCalled();
      });

      it('wires logger.warn as selectEventStorage onFallback when configure changes persistence', () => {
        setupAltertable({ persistence: 'memory' });
        const storageMock = createStorageMock();
        const eventStorageMock = createStorageMock();

        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(storageMock);
        vi.spyOn(storageModule, 'selectEventStorage').mockImplementation(
          (_type, { onFallback }) => {
            onFallback('event persistence fallback during configure');
            return eventStorageMock;
          }
        );

        expect(() => {
          altertable.configure({ persistence: 'localStorage' });
        }).toWarnDev(
          '[Altertable] event persistence fallback during configure'
        );

        expect(eventStorageMock.migrate).toHaveBeenCalled();
      });

      it('uses migrated event storage warnings after configure changes persistence', () => {
        setupAltertable({ persistence: 'memory' });
        const storageMock = createStorageMock();
        const eventStorageMock = createStorageMock({
          setItem: vi.fn().mockReturnValue(false),
        });

        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(storageMock);
        vi.spyOn(storageModule, 'selectEventStorage').mockReturnValue(
          eventStorageMock
        );

        altertable.configure({ persistence: 'localStorage' });

        expect(() => {
          altertable.track('post-configure-persistence-warning');
        }).toWarnDev(
          '[Altertable] Unable to persist event buffer. Offline delivery will continue in memory only.'
        );
      });

      it('clears event storage when eventPersistence is disabled', () => {
        setupAltertable({ persistence: 'memory' });
        const eventStorageMock = createStorageMock();

        vi.spyOn(storageModule, 'selectEventStorage').mockReturnValue(
          eventStorageMock
        );

        altertable.configure({ eventPersistence: 'localStorage' });
        altertable.configure({ eventPersistence: false });

        expect(eventStorageMock.removeItem).toHaveBeenCalledWith(
          'atbl.v2.test-api-key.events'
        );
      });

      it('warns when event buffer persistence fails', () => {
        const storageMock = createStorageMock();
        const eventStorageMock = createStorageMock({
          setItem: vi.fn().mockReturnValue(false),
        });

        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(storageMock);
        vi.spyOn(storageModule, 'selectEventStorage').mockReturnValue(
          eventStorageMock
        );

        setupAltertable({ flushEventThreshold: 20 });

        expect(() => {
          altertable.track('offline-persistence-warning');
        }).toWarnDev(
          '[Altertable] Unable to persist event buffer. Offline delivery will continue in memory only.'
        );
      });

      it('preserves data during migration', () => {
        const initialStorageMock = createStorageMock();
        const newStorageMock = createStorageMock();
        const migrateSpy = vi.fn();

        newStorageMock.migrate = migrateSpy;

        vi.spyOn(storageModule, 'selectStorage')
          .mockReturnValueOnce(initialStorageMock)
          .mockReturnValueOnce(newStorageMock);

        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          persistence: 'localStorage+cookie',
          trackingConsent: 'granted',
        });

        altertable.identify('user123', { email: 'user@example.com' });

        altertable.configure({ persistence: 'memory' });

        expect(migrateSpy).toHaveBeenCalled();
        expect(altertable['_sessionManager'].getDistinctId()).toBe('user123');
      });
    });
  });

  describe('tracking consent', () => {
    describe('consent states', () => {
      it('defaults to granted consent when not specified', () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        altertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });

        expect(altertable.getTrackingConsent()).toBe('granted');
        expect(() => {
          altertable.track('test-event', { foo: 'bar' });
        }).toRequestApi('/track');
      });

      it('sends events immediately when consent is granted', () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        setupAltertable({ trackingConsent: 'granted' });

        expect(() => {
          altertable.track('test-event', { foo: 'bar' });
        }).toRequestApi('/track');
      });

      it('queues events when consent is pending', () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        setupAltertable({ trackingConsent: 'pending' });

        expect(() => {
          altertable.track('test-event-1', { foo: 'bar' });
          altertable.track('test-event-2', { baz: 'qux' });
        }).not.toRequestApi('/track');

        expect(altertable['_queue'].getSize()).toBe(2);
      });

      it('queues events when consent is dismissed', () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        setupAltertable({ trackingConsent: 'dismissed' });

        expect(() => {
          altertable.track('test-event', { foo: 'bar' });
        }).not.toRequestApi('/track');

        expect(altertable['_queue'].getSize()).toBe(1);
      });

      it('does not collect or send events when consent is denied', () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        setupAltertable({ trackingConsent: 'denied' });

        expect(() => {
          altertable.track('test-event', { foo: 'bar' });
        }).not.toRequestApi('/track');

        expect(altertable['_queue'].getSize()).toBe(0);
      });
    });

    describe('consent transitions', () => {
      it('flushes queued events when consent changes from pending to granted', () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        setupAltertable({ trackingConsent: 'pending' });

        altertable.track('test-event-1', { foo: 'bar' });
        altertable.track('test-event-2', { baz: 'qux' });

        expect(altertable['_queue'].getSize()).toBe(2);

        expect(() => {
          altertable.configure({ trackingConsent: 'granted' });
        }).toRequestApi('/track', { callCount: 2 });

        expect(altertable['_queue'].getSize()).toBe(0);
      });

      it('flushes queued events when consent changes from dismissed to granted', () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        setupAltertable({ trackingConsent: 'dismissed' });

        altertable.track('test-event-1', { foo: 'bar' });
        altertable.track('test-event-2', { baz: 'qux' });

        expect(altertable['_queue'].getSize()).toBe(2);

        expect(() => {
          altertable.configure({ trackingConsent: 'granted' });
        }).toRequestApi('/track', { callCount: 2 });

        expect(altertable['_queue'].getSize()).toBe(0);
      });

      it('clears queued events when consent changes to denied', () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        setupAltertable({ trackingConsent: 'pending' });

        altertable.track('test-event-1', { foo: 'bar' });
        altertable.track('test-event-2', { baz: 'qux' });

        expect(altertable['_queue'].getSize()).toBe(2);

        altertable.configure({ trackingConsent: 'denied' });

        expect(altertable['_queue'].getSize()).toBe(0);
      });

      it('drops batcher buffer when consent changes from granted to denied', async () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        setupAltertable({
          trackingConsent: 'granted',
          flushEventThreshold: 20,
          flushIntervalMs: 86_400_000,
        });

        const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
        mockFetch.mockClear();

        altertable.track('buffered-before-deny', { case: 'batch' });
        expect(mockFetch).not.toHaveBeenCalled();

        altertable.configure({ trackingConsent: 'denied' });
        await altertable.flush();
        expect(mockFetch).not.toHaveBeenCalled();

        altertable.track('after-deny', { case: 'noop' });
        await altertable.flush();
        expect(mockFetch).not.toHaveBeenCalled();
      });

      it('sends events again after consent denied then granted', async () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        setupAltertable({
          trackingConsent: 'granted',
          flushEventThreshold: 20,
          flushIntervalMs: 86_400_000,
        });

        altertable.track('before-deny', {});
        altertable.configure({ trackingConsent: 'denied' });

        const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
        mockFetch.mockClear();

        altertable.configure({
          trackingConsent: 'granted',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });
        altertable.track('after-regrant', { case: 'resume' });

        await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
        const [, options] = mockFetch.mock.calls[0];
        const body = JSON.parse(options.body as string);
        const rows = Array.isArray(body) ? body : [body];
        expect(rows.some(row => row.event === 'after-regrant')).toBe(true);
      });

      it('does not flush events when consent changes from granted to pending', () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        setupAltertable({ trackingConsent: 'granted' });

        expect(() => {
          altertable.track('test-event-1', { foo: 'bar' });
        }).toRequestApi('/track');

        altertable.configure({ trackingConsent: 'pending' });

        expect(() => {
          altertable.track('test-event-2', { foo: 'bar' });
        }).not.toRequestApi('/track');
      });
    });

    describe('consent state management', () => {
      it('gets current tracking consent state', () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        setupAltertable({ trackingConsent: 'pending' });

        expect(altertable.getTrackingConsent()).toBe('pending');

        altertable.configure({ trackingConsent: 'granted' });
        expect(altertable.getTrackingConsent()).toBe('granted');
      });
    });

    describe('event handling with different consent states', () => {
      it('handles page events with different consent states', () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        setupAltertable({ trackingConsent: 'pending' });

        expect(() => {
          altertable.page('http://localhost/test-page');
        }).not.toRequestApi('/track');

        expect(altertable['_queue'].getSize()).toBe(1);

        expect(() => {
          altertable.configure({ trackingConsent: 'granted' });
        }).toRequestApi('/track');
      });

      it('handles identify events with different consent states', () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        setupAltertable({ trackingConsent: 'pending' });

        expect(() => {
          altertable.identify('user123', { email: 'user@example.com' });
        }).not.toRequestApi('/identify');

        expect(altertable['_sessionManager'].getDistinctId()).toBe('user123');

        expect(() => {
          altertable.configure({ trackingConsent: 'granted' });
        }).toRequestApi('/identify');
      });

      it('handles updateTraits with different consent states', () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        setupAltertable({ trackingConsent: 'pending' });

        altertable.identify('user123', { email: 'user@example.com' });

        expect(() => {
          altertable.updateTraits({ name: 'John Doe' });
        }).not.toRequestApi('/identify');

        expect(() => {
          altertable.configure({ trackingConsent: 'granted' });
        }).toRequestApi('/identify', { callCount: 2 });
      });

      it('handles auto-capture with different consent states', () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        expect(() => {
          setupAltertable({
            autoCapture: true,
            trackingConsent: 'pending',
          });
        }).not.toRequestApi('/track');

        expect(altertable['_queue'].getSize()).toBe(1);

        expect(() => {
          altertable.configure({ trackingConsent: 'granted' });
        }).toRequestApi('/track');
      });

      it('handles debug logging with different consent states', () => {
        vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
          createStorageMock()
        );

        setupAltertable({
          debug: true,
          trackingConsent: 'pending',
        });

        const logEventSpy = vi.spyOn(altertable['_logger'], 'logEvent');

        altertable.track('test-event', { foo: 'bar' });

        expect(logEventSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            event: 'test-event',
            properties: expect.objectContaining({
              foo: 'bar',
            }),
          }),
          { trackingConsent: 'pending' }
        );
      });
    });
  });

  describe('integration scenarios', () => {
    it('should handle complete user journey with consent flow', () => {
      const storageMock = createStorageMock({
        getItem: vi.fn().mockReturnValue(null),
      });
      vi.spyOn(storageModule, 'selectStorage').mockReturnValue(storageMock);

      // 1. Initialize with pending consent
      altertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'pending',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      expect(altertable.getTrackingConsent()).toBe('pending');

      // 2. Track events (should queue)
      altertable.track('event-1', { step: 'initial' });
      altertable.track('event-2', { step: 'browsing' });
      expect(altertable['_queue'].getSize()).toBe(2);

      // 3. Identify user (should queue)
      altertable.identify('user123', { email: 'user@example.com' });
      expect(altertable['_queue'].getSize()).toBe(3);

      // 4. Grant consent (should flush queue: 2 track + 1 identify)
      expect(() => {
        altertable.configure({ trackingConsent: 'granted' });
      }).not.toThrow();

      expect(altertable['_queue'].getSize()).toBe(0);

      const mockFetchAfterConsent = global.fetch as ReturnType<typeof vi.fn>;
      const trackCalls = mockFetchAfterConsent.mock.calls.filter(call =>
        String(call[0]).includes('/track')
      );
      const identifyCalls = mockFetchAfterConsent.mock.calls.filter(call =>
        String(call[0]).includes('/identify')
      );
      expect(identifyCalls.length).toBe(1);
      expect(trackCalls.length).toBe(2);
      for (const call of trackCalls) {
        const body = JSON.parse(call[1].body as string);
        expect(Array.isArray(body)).toBe(true);
        expect(body.length).toBe(1);
      }

      // 5. Track more events (should send immediately with flushEventThreshold default)
      altertable.configure({
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });
      expect(() => {
        altertable.track('event-3', { step: 'converted' });
      }).toRequestApi('/track');

      // 6. Reset (should clear state)
      altertable.reset();
      expect(altertable['_sessionManager'].getDistinctId()).toMatch(
        REGEXP_ANONYMOUS_ID
      );
      expect(altertable['_sessionManager'].getAnonymousId()).toBeNull();
      expect(altertable['_sessionManager'].getSessionId()).toMatch(
        REGEXP_SESSION_ID
      );
    });

    it('should handle session renewal during user activity', () => {
      vi.useFakeTimers();

      altertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'granted',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      const initialSessionId = altertable['_sessionManager'].getSessionId();

      // Simulate 31 minutes passing (beyond session expiration)
      vi.advanceTimersByTime(31 * 60 * 1000);

      expect(() => {
        altertable.track('event-after-timeout', { foo: 'bar' });
      }).toRequestApi('/track', {
        payload: expect.objectContaining({
          event: 'event-after-timeout',
          session_id: expect.stringMatching(REGEXP_SESSION_ID),
          properties: expect.objectContaining({
            foo: 'bar',
          }),
        }),
      });

      const newSessionId = altertable['_sessionManager'].getSessionId();
      expect(newSessionId).not.toBe(initialSessionId);
      expect(newSessionId).toMatch(REGEXP_SESSION_ID);

      vi.useRealTimers();
    });

    it('should handle rapid configuration changes without memory leaks', () => {
      altertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'granted',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      const configureSpy = vi.spyOn(altertable, 'configure');

      // Rapid configuration changes
      for (let i = 0; i < 10; i++) {
        altertable.configure({
          debug: i % 2 === 0,
        });
      }

      expect(configureSpy).toHaveBeenCalledTimes(10);

      expect(() => {
        altertable.track('test-event', { foo: 'bar' });
      }).toRequestApi('/track');
    });
  });

  describe('multiple init() calls', () => {
    it('updates configuration when calling init() again', () => {
      altertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        debug: true,
        trackingConsent: 'granted',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      const logEventSpy = vi.spyOn(altertable['_logger'], 'logEvent');

      altertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        debug: false,
        trackingConsent: 'granted',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      altertable.track('test-event', { foo: 'bar' });
      expect(logEventSpy).not.toHaveBeenCalled();
    });

    it('updates the API key when calling init() with a new key', () => {
      altertable.init('api-key-1', {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'granted',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      altertable.init('api-key-2', {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'granted',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      expect(() => {
        altertable.track('test-event', { foo: 'bar' });
      }).toRequestApi('/track', {
        apiKey: 'api-key-2',
        payload: expect.objectContaining({
          event: 'test-event',
          properties: expect.objectContaining({
            foo: 'bar',
          }),
        }),
      });
    });
  });

  describe('browser compatibility', () => {
    it('should work when localStorage is not available', () => {
      const originalLocalStorage = global.localStorage;
      delete (global as any).localStorage;

      const selectStorageSpy = vi.spyOn(storageModule, 'selectStorage');

      altertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        persistence: 'localStorage',
        trackingConsent: 'granted',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      expect(selectStorageSpy).toHaveBeenCalledWith('localStorage', {
        onFallback: expect.any(Function),
        onError: expect.any(Function),
      });

      global.localStorage = originalLocalStorage;
    });

    it('should work when sendBeacon is not available', () => {
      setupBeaconUnavailable();

      altertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'granted',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      expect(() => {
        altertable.track('test-event', { foo: 'bar' });
      }).toRequestApi('/track', {
        method: 'fetch',
        payload: expect.objectContaining({
          event: 'test-event',
          properties: expect.objectContaining({
            foo: 'bar',
          }),
        }),
      });
    });

    it('should work in SSR environments', () => {
      const originalWindow = global.window;
      try {
        delete (global as any).window;

        expect(() => {
          altertable.init(apiKey, {
            baseUrl: 'http://localhost',
            autoCapture: false,
            trackingConsent: 'granted',
            flushEventThreshold: 1,
            flushIntervalMs: 86_400_000,
          });
        }).not.toThrow();

        expect(() => {
          altertable.track('test-event', { foo: 'bar' });
        }).toRequestApi('/track');
      } finally {
        global.window = originalWindow;
      }
    });

    it('should handle missing navigator gracefully', () => {
      const originalNavigator = global.navigator;
      try {
        delete (global as any).navigator;

        expect(() => {
          altertable.init(apiKey, {
            baseUrl: 'http://localhost',
            autoCapture: false,
            trackingConsent: 'granted',
            flushEventThreshold: 1,
            flushIntervalMs: 86_400_000,
          });
        }).not.toThrow();

        expect(() => {
          altertable.track('test-event', { foo: 'bar' });
        }).toRequestApi('/track');
      } finally {
        global.navigator = originalNavigator;
      }
    });
  });

  describe('configuration validation', () => {
    it('ignores deprecated custom environment values', () => {
      setupAltertable({ environment: 'custom-env' });

      expect(() => {
        altertable.track('test-event', { foo: 'bar' });
      }).toRequestApi('/track', {
        payload: expect.objectContaining({
          event: 'test-event',
          properties: expect.objectContaining({
            foo: 'bar',
          }),
        }),
      });
    });

    it('should handle malformed URLs gracefully', () => {
      expect(() => {
        setupAltertable({ baseUrl: 'not-a-valid-url' });
      }).not.toThrow();

      expect(() => {
        altertable.track('test-event', { foo: 'bar' });
      }).toRequestApi('/track');
    });

    it('should handle empty baseUrl gracefully', () => {
      expect(() => {
        setupAltertable({ baseUrl: '' });
      }).not.toThrow();

      expect(() => {
        altertable.track('test-event', { foo: 'bar' });
      }).toRequestApi('/track');
    });
  });

  describe('network method selection', () => {
    it('uses fetch with keepalive for batched sends when beacon is available', () => {
      setupBeaconAvailable();

      setupAltertable();

      expect(() => {
        altertable.track('test-event', { foo: 'bar' });
      }).toRequestApi('/track', {
        method: 'fetch',
        payload: expect.objectContaining({
          event: 'test-event',
          properties: expect.objectContaining({
            foo: 'bar',
          }),
        }),
      });
    });

    it('uses fetch when beacon is unavailable', () => {
      setupBeaconUnavailable();

      setupAltertable();

      expect(() => {
        altertable.track('test-event', { foo: 'bar' });
      }).toRequestApi('/track', {
        method: 'fetch',
        payload: expect.objectContaining({
          event: 'test-event',
          properties: expect.objectContaining({
            foo: 'bar',
          }),
        }),
      });
    });
  });

  describe('network failure handling', () => {
    it('handles network failures gracefully', () => {
      setupAltertable();

      const errorSpy = vi.spyOn(altertable['_logger'], 'error');

      const originalSendBatch = altertable['_requester'].sendBatch;
      altertable['_requester'].sendBatch = vi.fn().mockImplementation(() => {
        throw new Error('Network error');
      });

      altertable.track('test-event', { foo: 'bar' });

      expect(errorSpy).toHaveBeenCalledWith('Failed to send event', {
        error: expect.any(Error),
        eventType: 'track',
        payload: expect.arrayContaining([
          expect.objectContaining({
            event: 'test-event',
          }),
        ]),
      });

      altertable['_requester'].sendBatch = originalSendBatch;
    });

    it('continues to function after network failures', () => {
      setupAltertable();

      const errorSpy = vi.spyOn(altertable['_logger'], 'error');

      const originalSendBatch = altertable['_requester'].sendBatch;
      altertable['_requester'].sendBatch = vi.fn().mockImplementation(() => {
        throw new Error('Network error');
      });

      expect(() => {
        altertable.track('test-event-1', { foo: 'bar' });
        altertable.track('test-event-2', { baz: 'qux' });
      }).not.toThrow();

      expect(errorSpy).toHaveBeenCalledTimes(2);

      altertable['_requester'].sendBatch = originalSendBatch;
    });

    it('reports legacy environment errors through generic API error handling', () => {
      setupAltertable({ environment: 'staging' });

      const errorSpy = vi.spyOn(altertable['_logger'], 'error');

      const originalSendBatch = altertable['_requester'].sendBatch;
      altertable['_requester'].sendBatch = vi.fn().mockImplementation(() => {
        throw new ApiError(400, 'Bad Request', 'environment-not-found', {
          error_code: 'environment-not-found',
        });
      });

      expect(() => {
        altertable.track('test-event', { foo: 'bar' });
      }).not.toWarnDev();
      expect(errorSpy).toHaveBeenCalledWith(
        'Failed to send event',
        expect.objectContaining({ error: expect.any(ApiError) })
      );

      altertable['_requester'].sendBatch = originalSendBatch;
    });

    it('reports legacy environment errors without assuming a default environment', () => {
      setupAltertable();

      const errorSpy = vi.spyOn(altertable['_logger'], 'error');

      const originalSendBatch = altertable['_requester'].sendBatch;
      altertable['_requester'].sendBatch = vi.fn().mockImplementation(() => {
        throw new ApiError(400, 'Bad Request', 'environment-not-found', {
          error_code: 'environment-not-found',
        });
      });

      expect(() => {
        altertable.track('test-event', { foo: 'bar' });
      }).not.toWarnDev();
      expect(errorSpy).toHaveBeenCalledWith(
        'Failed to send event',
        expect.objectContaining({ error: expect.any(ApiError) })
      );

      altertable['_requester'].sendBatch = originalSendBatch;
    });

    it('uses generic error handling for non-retryable ApiErrors', () => {
      setupAltertable();

      const errorSpy = vi.spyOn(altertable['_logger'], 'error');

      const originalSendBatch = altertable['_requester'].sendBatch;
      altertable['_requester'].sendBatch = vi.fn().mockImplementation(() => {
        throw new ApiError(422, 'Unprocessable Entity', 'invalid-payload', {
          error_code: 'invalid-payload',
        });
      });

      expect(() => {
        altertable.track('test-event', { foo: 'bar' });
      }).not.toWarnDev();
      expect(errorSpy).toHaveBeenCalledWith('Failed to send event', {
        error: expect.any(ApiError),
        eventType: 'track',
        payload: expect.arrayContaining([
          expect.objectContaining({
            event: 'test-event',
          }),
        ]),
      });

      altertable['_requester'].sendBatch = originalSendBatch;
    });

    it('handles environment-not-found error for identify events', () => {
      setupAltertable({ environment: 'development' });

      const errorSpy = vi.spyOn(altertable['_logger'], 'error');

      const originalSendBatch = altertable['_requester'].sendBatch;
      altertable['_requester'].sendBatch = vi.fn().mockImplementation(() => {
        throw new ApiError(400, 'Bad Request', 'environment-not-found', {
          error_code: 'environment-not-found',
        });
      });

      expect(() => {
        altertable.identify('user123', { email: 'user@example.com' });
      }).not.toWarnDev();
      expect(errorSpy).toHaveBeenCalledWith(
        'Failed to send event',
        expect.objectContaining({ error: expect.any(ApiError) })
      );

      altertable['_requester'].sendBatch = originalSendBatch;
    });

    it('calls onError handler when provided', () => {
      const onErrorSpy = vi.fn();
      setupAltertable({ onError: onErrorSpy });

      const originalSendBatch = altertable['_requester'].sendBatch;
      const testError = new ApiError(
        500,
        'Internal Server Error',
        undefined,
        undefined
      );
      altertable['_requester'].sendBatch = vi.fn().mockImplementation(() => {
        throw testError;
      });

      altertable.track('test-event', { foo: 'bar' });

      expect(onErrorSpy).toHaveBeenCalledTimes(1);
      expect(onErrorSpy).toHaveBeenCalledWith(testError);

      altertable['_requester'].sendBatch = originalSendBatch;
    });

    it('calls onError handler for NetworkError', () => {
      const onErrorSpy = vi.fn();
      setupAltertable({ onError: onErrorSpy });

      const originalSendBatch = altertable['_requester'].sendBatch;
      const testError = new NetworkError('Network connection failed');
      altertable['_requester'].sendBatch = vi.fn().mockImplementation(() => {
        throw testError;
      });

      altertable.track('test-event', { foo: 'bar' });

      expect(onErrorSpy).toHaveBeenCalledTimes(1);
      expect(onErrorSpy).toHaveBeenCalledWith(testError);

      altertable['_requester'].sendBatch = originalSendBatch;
    });

    it('handles NetworkError with specific error message', () => {
      setupAltertable();

      const errorSpy = vi.spyOn(altertable['_logger'], 'error');

      const originalSendBatch = altertable['_requester'].sendBatch;
      const testError = new NetworkError(
        'Connection timeout',
        new Error('Timeout')
      );
      altertable['_requester'].sendBatch = vi.fn().mockImplementation(() => {
        throw testError;
      });

      altertable.track('test-event', { foo: 'bar' });

      expect(errorSpy).toHaveBeenCalledWith(
        'Network error while sending event',
        {
          error: 'Connection timeout',
          cause: expect.any(Error),
          eventType: 'track',
        }
      );

      altertable['_requester'].sendBatch = originalSendBatch;
    });
  });

  describe('pre-init queue', () => {
    it('alias() queues when called before init()', () => {
      const uninitializedAltertable = new Altertable();
      expect(() => {
        uninitializedAltertable.alias('user456');
      }).not.toThrow();
      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(1);
      expect(uninitializedAltertable['_queue'].getAll()[0]).toEqual({
        type: 'command',
        method: 'alias',
        args: ['user456'],
      });
    });

    it('updateTraits() queues when called before init()', () => {
      const uninitializedAltertable = new Altertable();
      expect(() => {
        uninitializedAltertable.updateTraits({ plan: 'premium' });
      }).not.toThrow();
      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(1);
      expect(uninitializedAltertable['_queue'].getAll()[0]).toEqual({
        type: 'command',
        method: 'updateTraits',
        args: [{ plan: 'premium' }],
      });
    });

    it('init() flushes queued identify()', () => {
      const uninitializedAltertable = new Altertable();
      uninitializedAltertable.identify('user123', {
        email: 'test@example.com',
      });

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(1);

      expect(() => {
        uninitializedAltertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          trackingConsent: 'granted',
          persistence: 'memory',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });
      }).toRequestApi('/identify', {
        payload: expect.objectContaining({
          distinct_id: 'user123',
          traits: { email: 'test@example.com' },
        }),
      });

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(0);
    });

    it('logs warnDev when a queued command throws during init replay', () => {
      const uninitializedAltertable = new Altertable();
      uninitializedAltertable.identify('user123', {
        email: 'test@example.com',
      });
      const warnDevSpy = vi.spyOn(
        uninitializedAltertable['_logger'],
        'warnDev'
      );
      vi.spyOn(uninitializedAltertable, 'identify').mockImplementation(() => {
        throw new Error('identify failed');
      });

      uninitializedAltertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'granted',
        persistence: 'memory',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      expect(warnDevSpy).toHaveBeenCalledWith(
        'Failed to process queued identify() command:\nidentify failed'
      );
    });

    it('init() flushes queued track()', () => {
      const uninitializedAltertable = new Altertable();
      uninitializedAltertable.track('test-event', { foo: 'bar' });

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(1);

      expect(() => {
        uninitializedAltertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          trackingConsent: 'granted',
          persistence: 'memory',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });
      }).toRequestApi('/track', {
        payload: expect.objectContaining({
          event: 'test-event',
          properties: expect.objectContaining({
            foo: 'bar',
          }),
        }),
      });

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(0);
    });

    it('init() processes queue in order', () => {
      const uninitializedAltertable = new Altertable();

      uninitializedAltertable.identify('user123', {
        email: 'test@example.com',
      });
      uninitializedAltertable.track('event-1', { step: 1 });
      uninitializedAltertable.track('event-2', { step: 2 });

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(3);

      expect(() => {
        uninitializedAltertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          trackingConsent: 'granted',
          persistence: 'memory',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });
      }).toRequestApi('/identify');

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(0);
    });

    it('queued identify sets distinct_id for subsequent track', async () => {
      const uninitializedAltertable = new Altertable();

      uninitializedAltertable.identify('user123');
      uninitializedAltertable.track('post-identify-event', { foo: 'bar' });

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(2);

      uninitializedAltertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'granted',
        persistence: 'memory',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(0);

      const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls[0][0]).toContain('/identify');
      expect(mockFetch.mock.calls[1][0]).toContain('/track');

      const trackPayload = getFetchCallBodyParsed(1);
      expect(trackPayload.distinct_id).toBe('user123');
      expect(trackPayload.event).toBe('post-identify-event');
    });

    it('multiple inits do not replay queue twice', () => {
      const uninitializedAltertable = new Altertable();
      uninitializedAltertable.track('test-event', { foo: 'bar' });

      uninitializedAltertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'granted',
        persistence: 'memory',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(0);

      // Second init should not replay anything
      expect(() => {
        uninitializedAltertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          trackingConsent: 'granted',
          persistence: 'memory',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });
      }).not.toRequestApi('/track');
    });

    it('configure() still throws before init()', () => {
      const uninitializedAltertable = new Altertable();
      expect(() => {
        uninitializedAltertable.configure({ debug: true });
      }).toThrow(
        '[Altertable] The client must be initialized with init() before configuring.'
      );
    });

    it('reset() clears queue before init()', () => {
      const uninitializedAltertable = new Altertable();
      uninitializedAltertable.identify('user123');
      uninitializedAltertable.track('test-event', { foo: 'bar' });

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(2);

      uninitializedAltertable.reset();

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(0);
    });

    it('init() clears queue when consent is denied', () => {
      const uninitializedAltertable = new Altertable();
      uninitializedAltertable.identify('user123');
      uninitializedAltertable.track('test-event', { foo: 'bar' });

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(2);

      expect(() => {
        uninitializedAltertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          trackingConsent: 'denied',
          persistence: 'memory',
        });
      }).not.toRequestApi('/track');

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(0);
    });

    it('resumes sending after init denied then configure granted', async () => {
      vi.spyOn(storageModule, 'selectStorage').mockReturnValue(
        createStorageMock()
      );

      altertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'denied',
        persistence: 'memory',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
      mockFetch.mockClear();

      altertable.configure({ trackingConsent: 'granted' });
      altertable.track('post-denied-init', {});

      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    });

    it('reset() clears consent-pending queue after init()', () => {
      altertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'pending',
        persistence: 'memory',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      altertable.track('event-before-reset', { foo: 'bar' });
      altertable.identify('user123');

      expect(altertable['_queue'].getAll()).toHaveLength(2);

      altertable.reset();

      expect(altertable['_queue'].getAll()).toHaveLength(0);

      // After granting consent, no queued events should be sent
      expect(() => {
        altertable.configure({ trackingConsent: 'granted' });
      }).not.toRequestApi('/track');
    });

    it('validation errors still throw before init', () => {
      const uninitializedAltertable = new Altertable();

      expect(() => {
        uninitializedAltertable.identify('');
      }).toThrow(
        '[Altertable] User ID cannot be empty or contain only whitespace.'
      );

      expect(() => {
        uninitializedAltertable.identify('anonymous_id');
      }).toThrow(
        '[Altertable] User ID "anonymous_id" is a reserved identifier and cannot be used.'
      );

      expect(() => {
        uninitializedAltertable.alias('');
      }).toThrow(
        '[Altertable] User ID cannot be empty or contain only whitespace.'
      );

      // Queue should be empty since all calls threw
      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(0);
    });

    it('init() flushes queued page()', () => {
      const uninitializedAltertable = new Altertable();
      uninitializedAltertable.page('http://localhost/queued-page');

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(1);

      expect(() => {
        uninitializedAltertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          trackingConsent: 'granted',
          persistence: 'memory',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });
      }).toRequestApi('/track', {
        payload: expect.objectContaining({
          event: EVENT_PAGEVIEW,
          properties: expect.objectContaining({
            [PROPERTY_URL]: 'http://localhost/queued-page',
          }),
        }),
      });

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(0);
    });

    it('init() flushes queued alias()', () => {
      const uninitializedAltertable = new Altertable();
      uninitializedAltertable.alias('new-user-id');

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(1);

      expect(() => {
        uninitializedAltertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          trackingConsent: 'granted',
          persistence: 'memory',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });
      }).toRequestApi('/alias', {
        payload: expect.objectContaining({
          new_user_id: 'new-user-id',
        }),
      });

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(0);
    });

    it('init() flushes queued updateTraits() after identify()', async () => {
      const uninitializedAltertable = new Altertable();
      uninitializedAltertable.identify('user123');
      uninitializedAltertable.updateTraits({ plan: 'premium' });

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(2);

      uninitializedAltertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'granted',
        persistence: 'memory',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(0);

      const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls[0][0]).toContain('/identify');
      expect(mockFetch.mock.calls[1][0]).toContain('/identify');

      const secondPayload = getFetchCallBodyParsed(1);
      expect(secondPayload.traits).toEqual({ plan: 'premium' });
    });

    it('getTrackingConsent() returns pending before init()', () => {
      const uninitializedAltertable = new Altertable();
      expect(uninitializedAltertable.getTrackingConsent()).toBe('pending');
    });

    it('continues processing queue when a command warns', () => {
      const uninitializedAltertable = new Altertable();

      // Queue: updateTraits (will warn - no identify yet), then track
      uninitializedAltertable.updateTraits({ plan: 'premium' }); // Will warn and skip
      uninitializedAltertable.track('should-still-process', { foo: 'bar' });

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(2);

      // updateTraits will warn (not throw) and track should still process
      expect(() => {
        uninitializedAltertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          trackingConsent: 'granted',
          persistence: 'memory',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });
      }).toWarnDev(
        '[Altertable] User must be identified with identify() before updating traits.'
      );

      const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0][0]).toContain('/track');
    });

    it('logs debug message when flushing queue with debug enabled', () => {
      const uninitializedAltertable = new Altertable();
      uninitializedAltertable.track('test-event', { foo: 'bar' });
      uninitializedAltertable.track('another-event', { baz: 'qux' });

      const logSpy = vi.spyOn(uninitializedAltertable['_logger'], 'log');

      uninitializedAltertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'granted',
        persistence: 'memory',
        debug: true,
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      expect(logSpy).toHaveBeenCalledWith('Processing 2 queued items.');
    });

    it('does not log debug message when queue is empty', () => {
      const uninitializedAltertable = new Altertable();

      const logSpy = vi.spyOn(uninitializedAltertable['_logger'], 'log');

      uninitializedAltertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'granted',
        persistence: 'memory',
        debug: true,
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      expect(logSpy).not.toHaveBeenCalledWith(
        expect.stringContaining('queued item')
      );
    });

    it('captures timestamp at call time for queued track events', async () => {
      vi.useFakeTimers();
      const callTime = new Date('2025-01-07T10:00:00.000Z');
      vi.setSystemTime(callTime);

      const uninitializedAltertable = new Altertable();
      uninitializedAltertable.track('test-event', { foo: 'bar' });

      // Arbitrary delay before init (not tied to flushIntervalMs); proves timestamp is from track().
      vi.advanceTimersByTime(5_000);

      uninitializedAltertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'granted',
        persistence: 'memory',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const payload = getFetchCallBodyParsed(0);

      // Timestamp should be from call time, not init time
      expect(payload.timestamp).toBe('2025-01-07T10:00:00.000Z');

      vi.useRealTimers();
    });

    it('drops oldest command when queue reaches size limit', () => {
      const uninitializedAltertable = new Altertable();

      // Fill the queue to the limit (1000)
      expect(() => {
        for (let i = 0; i < 1000; i++) {
          uninitializedAltertable.track(`event-${i}`, {});
        }
      }).not.toWarnDev();

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(1000);

      // Next command drops the oldest (event-0)
      expect(() => {
        uninitializedAltertable.track('new-event', {});
      }).toWarnDev(
        '[Altertable] Queue is full (1,000 items). Dropping track() call.'
      );

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(1000);
    });

    it('drops oldest command when adding identify to full queue', () => {
      const uninitializedAltertable = new Altertable();

      // Fill the queue
      for (let i = 0; i < 1000; i++) {
        uninitializedAltertable.track(`event-${i}`, {});
      }

      // Adding identify drops the oldest (event-0)
      expect(() => {
        uninitializedAltertable.identify('user123');
      }).toWarnDev(
        '[Altertable] Queue is full (1,000 items). Dropping track() call.'
      );

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(1000);
    });

    it('pre-init commands stay queued when init is called with pending consent', () => {
      const uninitializedAltertable = new Altertable();
      uninitializedAltertable.track('queued-event', { foo: 'bar' });
      uninitializedAltertable.identify('user123');

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(2);

      // Init with pending consent should NOT flush the queue
      expect(() => {
        uninitializedAltertable.init(apiKey, {
          baseUrl: 'http://localhost',
          autoCapture: false,
          trackingConsent: 'pending',
          persistence: 'memory',
          flushEventThreshold: 1,
          flushIntervalMs: 86_400_000,
        });
      }).not.toRequestApi('/track');

      // Commands should still be queued
      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(2);

      // Granting consent should flush the queue
      expect(() => {
        uninitializedAltertable.configure({ trackingConsent: 'granted' });
      }).toRequestApi('/track');

      expect(uninitializedAltertable['_queue'].getAll()).toHaveLength(0);
    });

    it('preserves original session_id when consent is granted after session expiration', async () => {
      vi.useFakeTimers();

      altertable.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'pending',
        persistence: 'memory',
        flushEventThreshold: 1,
        flushIntervalMs: 86_400_000,
      });

      // Track an event (will be queued since consent is pending)
      altertable.track('queued-event', { foo: 'bar' });

      // Verify event is queued as a payload (not a command)
      expect(altertable['_queue'].getAll()).toHaveLength(1);
      const queuedItem = altertable['_queue'].getAll()[0];
      expect(queuedItem.type).toBe('event');

      // Capture the session_id from the queued payload (call-time session)
      let callTimeSessionId: string | undefined;
      if (queuedItem.type === 'event') {
        callTimeSessionId = (queuedItem.payload as { session_id: string })
          .session_id;
      }
      expect(callTimeSessionId).toBeDefined();

      // Advance past session expiration (35 min > 30 min expiration)
      vi.advanceTimersByTime(35 * 60 * 1000);

      // Grant consent - this flushes the queue
      altertable.configure({ trackingConsent: 'granted' });

      const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
      expect(mockFetch).toHaveBeenCalledTimes(1);

      // Track a NEW event after consent - this should trigger session renewal
      altertable.track('new-event', { baz: 'qux' });
      expect(mockFetch).toHaveBeenCalledTimes(2);

      const queuedPayload = getFetchCallBodyParsed(0);
      const newPayload = getFetchCallBodyParsed(1);

      // Queued event should have the ORIGINAL session_id from call time
      expect(queuedPayload.session_id).toBe(callTimeSessionId);
      expect(queuedPayload.event).toBe('queued-event');

      // New event should have a DIFFERENT session_id (session was renewed)
      expect(newPayload.event).toBe('new-event');
      expect(newPayload.session_id).not.toBe(callTimeSessionId);

      vi.useRealTimers();
    });
  });

  describe('batching and flush()', () => {
    const eventStorageKey = 'atbl.v2.test-api-key.events';

    function initPersistentClient(client: Altertable): () => void {
      return client.init(apiKey, {
        baseUrl: 'http://localhost',
        autoCapture: false,
        trackingConsent: 'granted',
        persistence: 'localStorage',
        flushEventThreshold: 20,
        flushIntervalMs: 86_400_000,
      });
    }

    function getFetchPayloadsForPath(path: string): any[] {
      const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
      return mockFetch.mock.calls
        .filter(([url]) => String(url).startsWith(`http://localhost${path}?`))
        .flatMap(([, options]) => JSON.parse(options.body as string));
    }

    it('exposes flush() that returns a promise', async () => {
      setupAltertable({ flushEventThreshold: 20, flushIntervalMs: 86_400_000 });
      altertable.track('a', {});
      await altertable.flush();
      const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
      expect(mockFetch).toHaveBeenCalled();
    });

    it('respects custom flushEventThreshold by batching until threshold', async () => {
      setupAltertable({ flushEventThreshold: 3, flushIntervalMs: 86_400_000 });
      altertable.track('e1', {});
      altertable.track('e2', {});
      expect(global.fetch).not.toHaveBeenCalled();
      altertable.track('e3', {});
      await vi.waitFor(() =>
        expect(
          (global.fetch as ReturnType<typeof vi.fn>).mock.calls.length
        ).toBe(1)
      );
      const [, options] = (global.fetch as ReturnType<typeof vi.fn>).mock
        .calls[0];
      const body = JSON.parse(options.body as string);
      expect(Array.isArray(body)).toBe(true);
      expect(body.length).toBe(3);
    });

    it('flushes when configure lowers flushEventThreshold to at or below buffered count', async () => {
      setupAltertable({ flushEventThreshold: 20, flushIntervalMs: 86_400_000 });
      altertable.track('lower-a', {});
      altertable.track('lower-b', {});
      altertable.track('lower-c', {});
      expect(global.fetch).not.toHaveBeenCalled();

      altertable.configure({ flushEventThreshold: 3 });
      await vi.waitFor(() =>
        expect(
          (global.fetch as ReturnType<typeof vi.fn>).mock.calls.length
        ).toBe(1)
      );
      const [, options] = (global.fetch as ReturnType<typeof vi.fn>).mock
        .calls[0];
      const body = JSON.parse(options.body as string);
      expect(Array.isArray(body)).toBe(true);
      expect(body.length).toBe(3);
    });

    it('flushUnload runs on visibilitychange when hidden', () => {
      setupAltertable({ flushEventThreshold: 20, flushIntervalMs: 86_400_000 });
      altertable.track('unload-test', {});
      const beaconMock = navigator.sendBeacon as ReturnType<typeof vi.fn>;
      beaconMock.mockClear();

      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));

      expect(beaconMock).toHaveBeenCalled();
    });

    it('does not flushUnload on visibilitychange when document stays visible', () => {
      setupAltertable({ flushEventThreshold: 20, flushIntervalMs: 86_400_000 });
      altertable.track('unload-test', {});
      const beaconMock = navigator.sendBeacon as ReturnType<typeof vi.fn>;
      beaconMock.mockClear();

      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'visible',
      });
      document.dispatchEvent(new Event('visibilitychange'));

      expect(beaconMock).not.toHaveBeenCalled();
    });

    it('flushUnload runs on pagehide', () => {
      setupAltertable({ flushEventThreshold: 20, flushIntervalMs: 86_400_000 });
      altertable.track('unload-test', {});
      const beaconMock = navigator.sendBeacon as ReturnType<typeof vi.fn>;
      beaconMock.mockClear();

      window.dispatchEvent(new Event('pagehide'));

      expect(beaconMock).toHaveBeenCalled();
    });

    it('does not repeat unload delivery across visibilitychange and pagehide', () => {
      setupAltertable({ flushEventThreshold: 20, flushIntervalMs: 86_400_000 });
      altertable.track('unload-test', {});
      const beaconMock = navigator.sendBeacon as ReturnType<typeof vi.fn>;
      beaconMock.mockClear();

      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pagehide'));

      expect(beaconMock).toHaveBeenCalledTimes(1);
    });

    it('keeps events queued while offline and flushes them on online', async () => {
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        value: false,
      });
      setupAltertable({ flushEventThreshold: 1, flushIntervalMs: 86_400_000 });

      altertable.track('offline-test', {});

      const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
      expect(mockFetch).not.toHaveBeenCalled();
      mockFetch.mockClear();

      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        value: true,
      });
      window.dispatchEvent(new Event('online'));

      await vi.waitFor(() =>
        expect(
          mockFetch.mock.calls.some(call =>
            String(call[1].body).includes('offline-test')
          )
        ).toBe(true)
      );
    });

    it('recovers a long-lived offline session after reload and flushes on online', async () => {
      window.localStorage.clear();
      vi.spyOn(Date, 'now').mockReturnValue(
        Date.parse('2026-01-01T00:00:00.000Z')
      );
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        value: false,
      });

      const firstClient = new Altertable();
      const cleanupFirstClient = initPersistentClient(firstClient);

      firstClient.track('offline-long-track', { day: 0 });
      firstClient.identify('offline-user', { plan: 'pro' });
      firstClient.alias('offline-user-linked');
      await firstClient.flush();

      const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
      expect(mockFetch).not.toHaveBeenCalled();
      expect(window.localStorage.getItem(eventStorageKey)).toContain(
        'offline-long-track'
      );
      cleanupFirstClient();

      vi.spyOn(Date, 'now').mockReturnValue(
        Date.parse('2026-01-06T00:00:00.000Z')
      );

      const secondClient = new Altertable();
      const cleanupSecondClient = initPersistentClient(secondClient);

      await secondClient.flush();
      expect(mockFetch).not.toHaveBeenCalled();

      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        value: true,
      });
      window.dispatchEvent(new Event('online'));

      await vi.waitFor(() => {
        expect(getFetchPayloadsForPath('/track')).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ event: 'offline-long-track' }),
          ])
        );
        expect(getFetchPayloadsForPath('/identify')).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              distinct_id: 'offline-user',
              traits: expect.objectContaining({ plan: 'pro' }),
            }),
          ])
        );
        expect(getFetchPayloadsForPath('/alias')).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ new_user_id: 'offline-user-linked' }),
          ])
        );
      });
      await vi.waitFor(() =>
        expect(window.localStorage.getItem(eventStorageKey)).toBeNull()
      );

      cleanupSecondClient();
    });

    it('clears expired offline events on reload instead of replaying them', async () => {
      window.localStorage.clear();
      vi.spyOn(Date, 'now').mockReturnValue(
        Date.parse('2026-01-01T00:00:00.000Z')
      );
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        value: false,
      });

      const firstClient = new Altertable();
      const cleanupFirstClient = initPersistentClient(firstClient);

      firstClient.track('offline-expired-track', {});
      await firstClient.flush();
      expect(window.localStorage.getItem(eventStorageKey)).toContain(
        'offline-expired-track'
      );
      cleanupFirstClient();

      vi.spyOn(Date, 'now').mockReturnValue(
        Date.parse('2026-01-09T00:00:00.000Z')
      );
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        value: true,
      });

      const secondClient = new Altertable();
      const cleanupSecondClient = initPersistentClient(secondClient);
      await secondClient.flush();

      const mockFetch = global.fetch as ReturnType<typeof vi.fn>;
      expect(
        mockFetch.mock.calls.some(call =>
          String(call[1].body).includes('offline-expired-track')
        )
      ).toBe(false);
      await vi.waitFor(() =>
        expect(window.localStorage.getItem(eventStorageKey)).toBeNull()
      );

      cleanupSecondClient();
    });

    it('does not run unload delivery while offline', () => {
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        value: false,
      });
      setupAltertable({ flushEventThreshold: 20, flushIntervalMs: 86_400_000 });
      altertable.track('offline-unload-test', {});
      const beaconMock = navigator.sendBeacon as ReturnType<typeof vi.fn>;
      beaconMock.mockClear();

      window.dispatchEvent(new Event('pagehide'));

      expect(beaconMock).not.toHaveBeenCalled();
    });
  });
});
