import type { EventPayload, EventType, ProductPayload } from '../types';
import { assignInsertId } from './insertId';
import { invariant } from './invariant';
import type { StorageApi } from './storage';

type BatcherSendFn = (
  eventType: EventType,
  payloads: EventPayload[],
  signal: AbortSignal
) => Promise<void>;

type FlushTrigger = 'interval' | 'threshold' | 'manual';

export type BatcherConfig = {
  flushEventThreshold: number;
  flushIntervalMs: number;
  /** Maximum payloads per HTTP request per endpoint (chunk size). */
  maxBatchSize: number;
  send: BatcherSendFn;
  /** Coordinate automatic dispatch with runtime delivery preparation. */
  requestFlush?: (trigger: FlushTrigger) => void;
  persistence?: {
    storage: StorageApi;
    storageKey: string;
    maxEventCount?: number;
    maxBytes?: number;
    ttlMs?: number;
  };
  /** Report buffered events that were dropped or could not be persisted. */
  onFallback?: (message: string) => void;
  isOnline?: () => boolean;
};

type BatcherConfigurableKeys =
  | 'flushEventThreshold'
  | 'flushIntervalMs'
  | 'maxBatchSize'
  | 'persistence'
  | 'isOnline';

type ResolvedBatcherPersistence = Required<
  NonNullable<BatcherConfig['persistence']>
>;

/** Configuration after defaults are applied. */
type ResolvedBatcherConfig = Omit<BatcherConfig, 'persistence' | 'isOnline'> & {
  persistence?: ResolvedBatcherPersistence;
  isOnline: () => boolean;
};

/** One buffered occurrence. The same payload object can be buffered twice. */
type BufferedEvent = {
  eventType: EventType;
  payload: EventPayload;
  /** The payload as captured, so persisting the buffer never serializes it again. */
  json: string;
  unloadDispatched: boolean;
};

/** A send that rejected. Its events are buffered again. */
type DeliveryFailure = { error: unknown };

export type BatcherApi = {
  /**
   * Add one payload to the in-memory buffer and persist the updated buffer if configured.
   * Throws without buffering a payload that cannot be serialized.
   */
  add(eventType: EventType, payload: EventPayload): void;
  /**
   * Send buffered payloads now when online; resolves without sending while offline.
   * Draining rejects with the delivery error after one round with a failed send.
   */
  flush(options?: {
    drain?: boolean;
    prepare?: () => Promise<boolean>;
    /** Runs synchronously when events are selected, before preparation starts. */
    onSnapshot?: () => void;
  }): Promise<void>;
  /** Cancel delivery and drop buffered and in-flight payloads, including persisted copies. */
  clear(): void;
  /** Start periodic flushing with the configured interval. */
  start(): void;
  /** Stop periodic flushing without clearing queued payloads. */
  stop(): void;
  /** Cancel delivery and relinquish persistence ownership; in-flight requests may settle. */
  retire(): void;
  /** Best-effort page-unload delivery. Payloads remain persisted until normal send succeeds. */
  flushUnload(
    sendUnload: (eventType: EventType, payloads: EventPayload[]) => void
  ): void;
  /** Apply runtime config changes and immediately persist/flush if those changes require it. */
  updateConfig(
    updates: Partial<Pick<BatcherConfig, BatcherConfigurableKeys>>
  ): void;
};

const EVENT_TYPES: EventType[] = ['track', 'identify', 'alias'];
const PERSISTED_BATCHER_VERSION = 1;
const DEFAULT_MAX_BUFFERED_EVENT_COUNT = 1_000;
const DEFAULT_MAX_PERSISTED_BYTES = 512 * 1_024;
const DEFAULT_PERSISTED_TTL_MS = 7 * 24 * 60 * 60 * 1_000;

/** Settle a flush even when every round of sends brings new events. */
const FLUSH_MAX_DRAIN_ITERATIONS = 100;

function resolveBatcherPersistence(
  persistence: BatcherConfig['persistence']
): ResolvedBatcherPersistence | undefined {
  if (!persistence) {
    return undefined;
  }

  return {
    storage: persistence.storage,
    storageKey: persistence.storageKey,
    maxEventCount: Math.max(
      1,
      persistence.maxEventCount ?? DEFAULT_MAX_BUFFERED_EVENT_COUNT
    ),
    maxBytes: Math.max(1, persistence.maxBytes ?? DEFAULT_MAX_PERSISTED_BYTES),
    ttlMs: Math.max(1, persistence.ttlMs ?? DEFAULT_PERSISTED_TTL_MS),
  };
}

function resolveBatcherConfig(config: BatcherConfig): ResolvedBatcherConfig {
  return {
    ...config,
    flushEventThreshold: Math.max(1, config.flushEventThreshold),
    flushIntervalMs: Math.max(1, config.flushIntervalMs),
    maxBatchSize: Math.max(1, config.maxBatchSize),
    persistence: resolveBatcherPersistence(config.persistence),
    isOnline: config.isOnline ?? (() => true),
  };
}

function isEventType(value: unknown): value is EventType {
  return EVENT_TYPES.includes(value as EventType);
}

function createBufferedEvent(
  eventType: EventType,
  payload: EventPayload
): BufferedEvent {
  return {
    eventType,
    payload,
    json: JSON.stringify(payload),
    unloadDispatched: false,
  };
}

/** Older SDK versions stored payloads without an `insert_id`. */
type StoredPayload = EventPayload | ProductPayload;

function readPersistedEvents({
  persistence,
  onFallback,
}: ResolvedBatcherConfig): BufferedEvent[] {
  const storedValue = persistence?.storage.getItem(persistence.storageKey);
  if (!persistence || !storedValue) {
    return [];
  }

  try {
    const parsed = JSON.parse(storedValue) as {
      expiresAt?: number;
      buffers?: Partial<Record<EventType, StoredPayload[]>>;
      order?: Array<{ eventType?: unknown; index?: unknown }>;
    };
    if (
      typeof parsed.expiresAt === 'number' &&
      parsed.expiresAt <= Date.now()
    ) {
      persistence.storage.removeItem(persistence.storageKey);
      return [];
    }

    // Take each payload out as it is placed, so a repeated reference is ignored
    // and payloads missing from `order` are left to append at the end.
    const unplaced = new Map(
      EVENT_TYPES.map(eventType => {
        const items = parsed.buffers?.[eventType];
        return [
          eventType,
          new Map(Array.isArray(items) ? items.entries() : []),
        ] as const;
      })
    );
    const stored: Array<{ eventType: EventType; payload: StoredPayload }> = [];

    for (const { eventType, index } of Array.isArray(parsed.order)
      ? parsed.order
      : []) {
      if (!isEventType(eventType) || typeof index !== 'number') {
        continue;
      }
      const payload = unplaced.get(eventType)?.get(index);
      if (payload) {
        unplaced.get(eventType)?.delete(index);
        stored.push({ eventType, payload });
      }
    }
    for (const [eventType, payloads] of unplaced) {
      for (const payload of payloads.values()) {
        if (payload) {
          stored.push({ eventType, payload });
        }
      }
    }

    const events = stored.map(({ eventType, payload }) =>
      createBufferedEvent(
        eventType,
        'insert_id' in payload ? payload : assignInsertId(payload)
      )
    );
    // Save new IDs before the first send, so that a send after a restart reuses them.
    if (stored.some(({ payload }) => !('insert_id' in payload))) {
      persistence.storage.setItem(
        persistence.storageKey,
        serializeEvents(events, persistence.ttlMs)
      );
    }
    return events;
  } catch {
    persistence.storage.removeItem(persistence.storageKey);
    onFallback?.('Persisted event buffer was unreadable and has been cleared.');
    return [];
  }
}

/** Keep this format stable: other SDK versions read the same storage key. */
function serializeEvents(events: BufferedEvent[], ttlMs: number): string {
  const buffers: Record<EventType, string[]> = {
    track: [],
    identify: [],
    alias: [],
  };
  const order = events.map(({ eventType, json }) => ({
    eventType,
    index: buffers[eventType].push(json) - 1,
  }));
  const header = JSON.stringify({
    version: PERSISTED_BATCHER_VERSION,
    expiresAt: Date.now() + ttlMs,
    order,
  });
  const lists = EVENT_TYPES.map(
    eventType => `"${eventType}":[${buffers[eventType].join(',')}]`
  );

  return `${header.slice(0, -1)},"buffers":{${lists.join(',')}}}`;
}

/** Split events into requests: one endpoint each, at most `maxBatchSize` payloads. */
function chunkByEndpoint(
  events: readonly BufferedEvent[],
  maxBatchSize: number
): Array<{ eventType: EventType; events: BufferedEvent[] }> {
  return EVENT_TYPES.flatMap(eventType => {
    const matching = events.filter(event => event.eventType === eventType);
    const chunks: Array<{ eventType: EventType; events: BufferedEvent[] }> = [];
    for (let index = 0; index < matching.length; index += maxBatchSize) {
      chunks.push({
        eventType,
        events: matching.slice(index, index + maxBatchSize),
      });
    }
    return chunks;
  });
}

/**
 * Buffers outbound analytics payloads per endpoint type, flushes when the
 * combined queue reaches `flushEventThreshold`, on an interval, or when `flush()` is called.
 * Each send uses chunks of at most `maxBatchSize` payloads per endpoint.
 *
 * Without a preparation coordinator, threshold dispatch starts requests in the
 * same turn. A coordinator can defer dispatch until the platform is ready.
 */
export function createBatcher(initialConfig: BatcherConfig): BatcherApi {
  let config = resolveBatcherConfig(initialConfig);
  /** Events waiting for delivery, oldest first. */
  let buffered = readPersistedEvents(config);
  /** Events in unsettled requests. They stay persisted until delivery succeeds. */
  let inFlight: BufferedEvent[] = [];
  let intervalId: ReturnType<typeof setInterval> | undefined;
  let retired = false;
  let deliveryController = new AbortController();
  /** Clear and retirement revoke the generation so stale failures cannot requeue. */
  let deliveryGeneration = 0;
  /** Explicit flushes wait for manual and threshold sends, but not periodic sends. */
  const pendingDrainSends = new Set<Promise<unknown>>();

  /** Only waiting events can be dropped; in-flight events stay until they settle. */
  function limitBufferedCount(): void {
    const maxEventCount =
      config.persistence?.maxEventCount ??
      Math.max(DEFAULT_MAX_BUFFERED_EVENT_COUNT, config.flushEventThreshold);
    const excess = Math.min(
      buffered.length,
      buffered.length + inFlight.length - maxEventCount
    );
    for (let dropped = 0; dropped < excess; dropped += 1) {
      buffered.shift();
      config.onFallback?.(
        `Event buffer is full (${maxEventCount} events). Dropping the oldest buffered event.`
      );
    }
  }

  function persistBuffers(): void {
    if (retired) return;
    limitBufferedCount();
    if (!config.persistence) return;
    const { storage, storageKey, maxBytes, ttlMs } = config.persistence;

    let serialized = serializeEvents([...inFlight, ...buffered], ttlMs);
    while (buffered.length > 0 && serialized.length > maxBytes) {
      buffered.shift();
      config.onFallback?.(
        `Persisted event buffer exceeds ${maxBytes} bytes. Dropping the oldest buffered event.`
      );
      serialized = serializeEvents([...inFlight, ...buffered], ttlMs);
    }

    if (buffered.length + inFlight.length === 0) {
      storage.removeItem(storageKey);
    } else if (storage.setItem(storageKey, serialized) === false) {
      config.onFallback?.(
        'Unable to persist event buffer. Offline delivery will continue in memory only.'
      );
    }
  }

  /**
   * Move selected occurrences into flight, leaving later arrivals buffered.
   * Settle when every chunk in the selected snapshot finishes, with the first failure.
   */
  function dispatchFlushFromBuffer(
    trigger: FlushTrigger,
    selected: readonly BufferedEvent[] = buffered
  ): Promise<DeliveryFailure | undefined> {
    if (retired || !config.isOnline()) return Promise.resolve(undefined);

    const selectedEvents = new Set(selected);
    const snapshot = buffered.filter(event => selectedEvents.has(event));
    if (snapshot.length === 0) return Promise.resolve(undefined);

    const dispatchGeneration = deliveryGeneration;
    const signal = deliveryController.signal;
    buffered = buffered.filter(event => !selectedEvents.has(event));
    inFlight.push(...snapshot);

    const sendPromises = chunkByEndpoint(snapshot, config.maxBatchSize).map(
      ({ eventType, events }) => {
        const settle = (failure?: DeliveryFailure) => {
          const settled = new Set(events);
          inFlight = inFlight.filter(event => !settled.has(event));
          const requeue = failure && dispatchGeneration === deliveryGeneration;
          if (requeue) buffered = [...events, ...buffered];
          persistBuffers();
          return requeue ? failure : undefined;
        };
        const chunkPromise = config
          .send(
            eventType,
            events.map(event => event.payload),
            signal
          )
          .then(
            () => settle(),
            (error: unknown) => settle({ error })
          );
        if (trigger !== 'interval') {
          pendingDrainSends.add(chunkPromise);
          void chunkPromise.finally(() =>
            pendingDrainSends.delete(chunkPromise)
          );
        }
        return chunkPromise;
      }
    );
    persistBuffers();
    return Promise.all(sendPromises).then(failures =>
      failures.find(failure => failure !== undefined)
    );
  }

  function startInterval() {
    intervalId = setInterval(() => {
      requestFlush('interval');
    }, config.flushIntervalMs);
  }

  function stopInterval() {
    clearInterval(intervalId);
    intervalId = undefined;
  }

  function requestFlush(trigger: FlushTrigger) {
    if (config.requestFlush) {
      config.requestFlush(trigger);
    } else {
      void dispatchFlushFromBuffer(trigger);
    }
  }

  /** Resolves with false when nothing could be sent. */
  async function flushSnapshot(
    prepare?: () => Promise<boolean>,
    onSnapshot?: () => void
  ): Promise<DeliveryFailure | undefined | false> {
    if (retired || !config.isOnline()) return false;
    const generation = deliveryGeneration;
    // Keep these events buffered and persisted while preparing. Later arrivals
    // belong to another snapshot, even if they arrive in a promise continuation.
    const selected = [...buffered];
    onSnapshot?.();
    if (prepare && !(await prepare())) return false;
    if (generation !== deliveryGeneration) return false;
    return dispatchFlushFromBuffer('manual', selected);
  }

  async function flushUntilDrained(
    prepare?: () => Promise<boolean>
  ): Promise<void> {
    if (retired || !config.isOnline()) {
      return;
    }

    for (
      let iteration = 0;
      iteration < FLUSH_MAX_DRAIN_ITERATIONS;
      iteration += 1
    ) {
      // A failure here is an earlier send's: its events are part of the next snapshot.
      await Promise.all(pendingDrainSends);
      const failure = await flushSnapshot(prepare);
      if (failure === false) return;
      if (failure) throw failure.error;
      if (retired || !config.isOnline()) {
        return;
      }
      if (buffered.length === 0 && pendingDrainSends.size === 0) {
        return;
      }
    }
    invariant(
      false,
      `Batcher flush exceeded ${FLUSH_MAX_DRAIN_ITERATIONS} drain iterations because new events kept arriving.`
    );
  }

  return {
    add(eventType: EventType, payload: EventPayload): void {
      if (retired) return;
      buffered.push(createBufferedEvent(eventType, payload));
      persistBuffers();
      if (buffered.length >= config.flushEventThreshold) {
        requestFlush('threshold');
      }
    },

    flush({ drain = true, prepare, onSnapshot } = {}): Promise<void> {
      return drain
        ? flushUntilDrained(prepare)
        : flushSnapshot(prepare, onSnapshot).then((): void => undefined);
    },

    clear(): void {
      deliveryGeneration += 1;
      const cancelledDelivery = deliveryController;
      deliveryController = new AbortController();
      buffered = [];
      inFlight = [];
      cancelledDelivery.abort();
      persistBuffers();
    },

    start(): void {
      if (retired || intervalId !== undefined) {
        return;
      }
      startInterval();
    },

    stop: stopInterval,

    retire(): void {
      retired = true;
      deliveryGeneration += 1;
      deliveryController.abort();
      stopInterval();
    },

    flushUnload(
      sendUnload: (eventType: EventType, payloads: EventPayload[]) => void
    ): void {
      if (retired || !config.isOnline()) {
        return;
      }
      const unsent = buffered.filter(event => !event.unloadDispatched);
      for (const event of unsent) {
        event.unloadDispatched = true;
      }
      for (const { eventType, events } of chunkByEndpoint(
        unsent,
        config.maxBatchSize
      )) {
        sendUnload(
          eventType,
          events.map(event => event.payload)
        );
      }
    },

    updateConfig(
      updates: Partial<Pick<BatcherConfig, BatcherConfigurableKeys>>
    ): void {
      if (retired) return;
      config = resolveBatcherConfig({ ...config, ...updates });
      if ('persistence' in updates) {
        persistBuffers();
      }
      if (updates.flushIntervalMs !== undefined && intervalId !== undefined) {
        stopInterval();
        startInterval();
      }
      if (
        updates.flushEventThreshold !== undefined &&
        buffered.length >= config.flushEventThreshold
      ) {
        requestFlush('threshold');
      }
    },
  };
}
