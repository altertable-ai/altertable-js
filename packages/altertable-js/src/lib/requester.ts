import {
  HTTP_REQUEST_MAX_ATTEMPTS,
  KEEPALIVE_MAX_BYTES,
  RETRY_BASE_DELAY_MS,
} from '../constants';
import type { DeliveryOptions, ExitRequest } from '../platform/types';
import type { EventPayload } from '../types';
import {
  ApiError,
  ApiErrorResponse,
  isRetryableHttpDeliveryError,
  NetworkError,
} from './error';

export type RequesterConfig = {
  baseUrl: string;
  apiKey: string;
  requestTimeout: number;
  /** Applied to normal, retry, and exit delivery. */
  requestOptions?: DeliveryOptions;
  /** @internal Override for tests — defaults to {@link HTTP_REQUEST_MAX_ATTEMPTS}; clamped to at least 1. */
  maxHttpAttempts?: number;
  /** @internal Override for tests — defaults to {@link RETRY_BASE_DELAY_MS}. */
  retryBaseDelayMs?: number;
};

/** Every transport sends the same body, without the deprecated environment. */
function serializePayloads(payloads: EventPayload[]): string {
  return JSON.stringify(
    payloads.map(({ environment: _environment, ...payload }) => payload)
  );
}

function waitForRetry(durationMs: number, signal?: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    const timeoutId = setTimeout(finish, durationMs);
    signal?.addEventListener('abort', finish, { once: true });
    if (signal?.aborted) finish();
  });
}

function getRetryDelayMs(baseDelayMs: number, attemptIndex: number): number {
  const exponentialMs = baseDelayMs * 2 ** attemptIndex;
  return exponentialMs * (0.5 + Math.random());
}

/** Bodies of pending keepalive requests. Browsers share one limit across a page. */
let pendingKeepaliveBytes = 0;

/**
 * Reserve room for a keepalive request, which can outlive the page. Returns its
 * release function, or undefined when the browser would reject the request.
 */
function reserveKeepalive(body: string): (() => void) | undefined {
  // A character outside ASCII takes at most three bytes. Some runtimes lack TextEncoder.
  const bytes = body.replace(/[\u0080-\uffff]/g, '...').length;
  if (pendingKeepaliveBytes + bytes > KEEPALIVE_MAX_BYTES) {
    return undefined;
  }
  pendingKeepaliveBytes += bytes;
  return () => {
    pendingKeepaliveBytes -= bytes;
  };
}

/** Browsers count a request as pending until its response is read to the end. */
async function finishResponse(response: Response): Promise<void> {
  try {
    await response.text();
  } catch {
    // The event was accepted, so an unreadable response must not cause a retry.
  }
}

export class Requester<TPayload extends EventPayload> {
  private _config: Required<Omit<RequesterConfig, 'requestOptions'>>;
  private readonly _requestOptions: DeliveryOptions;

  constructor(config: RequesterConfig) {
    const { requestOptions, ...options } = config;
    this._config = {
      ...options,
      maxHttpAttempts: Math.max(
        1,
        config.maxHttpAttempts ?? HTTP_REQUEST_MAX_ATTEMPTS
      ),
      retryBaseDelayMs: config.retryBaseDelayMs ?? RETRY_BASE_DELAY_MS,
    };
    this._requestOptions = { ...requestOptions };
  }

  /** Apply to future sends; ongoing batches keep their captured URL across retries. */
  setBaseUrl(baseUrl: string): void {
    this._config.baseUrl = baseUrl;
  }

  private _constructUrl(path: string): string {
    return `${this._config.baseUrl}${path}?apiKey=${encodeURIComponent(this._config.apiKey)}`;
  }

  /**
   * Sends a batch (JSON array body) with fetch (keepalive when small enough) and retries transient failures.
   * Cancellation aborts the current attempt, clears backoff, and resolves without retrying.
   */
  async sendBatch(
    path: string,
    payloads: TPayload[],
    signal?: AbortSignal
  ): Promise<void> {
    if (payloads.length === 0) {
      return;
    }
    await this._sendWithFetchRetry(path, serializePayloads(payloads), signal);
  }

  /** Format a request for a platform-owned best-effort exit transport. */
  sendUnload(
    path: string,
    payloads: TPayload[],
    send: (request: ExitRequest) => void
  ): void {
    if (payloads.length > 0) {
      send({
        ...this._requestOptions,
        url: this._constructUrl(path),
        body: serializePayloads(payloads),
      });
    }
  }

  private async _sendWithFetchRetry(
    path: string,
    body: string,
    signal?: AbortSignal
  ): Promise<void> {
    const url = this._constructUrl(path);
    const { maxHttpAttempts, retryBaseDelayMs } = this._config;

    for (let attempt = 1; !signal?.aborted; attempt++) {
      try {
        await this._sendOnceWithFetch(url, body, signal);
        return;
      } catch (error) {
        if (signal?.aborted) return;
        if (
          attempt >= maxHttpAttempts ||
          !isRetryableHttpDeliveryError(error)
        ) {
          throw error;
        }
      }
      await waitForRetry(
        getRetryDelayMs(retryBaseDelayMs, attempt - 1),
        signal
      );
    }
  }

  private async _sendOnceWithFetch(
    url: string,
    body: string,
    signal?: AbortSignal
  ): Promise<void> {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timeoutId = setTimeout(
      () => controller.abort(),
      this._config.requestTimeout
    );
    const releaseKeepalive = reserveKeepalive(body);
    let accepted: Response | undefined;

    try {
      const response = await fetch(url, {
        ...this._requestOptions,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body,
        keepalive: releaseKeepalive !== undefined,
        signal: controller.signal,
      });

      if (!response.ok) {
        let errorResponse: ApiErrorResponse | undefined;

        try {
          errorResponse = await response.json();
        } catch {
          // If parsing fails, continue without parsed response
        }

        throw new ApiError(
          response.status,
          response.statusText,
          errorResponse?.error_code,
          errorResponse,
          {
            url,
            method: 'POST',
            payload: JSON.parse(body) as unknown,
          }
        );
      }
      accepted = response;
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }

      throw new NetworkError(
        error instanceof Error ? error.message : 'Network request failed',
        error
      );
    } finally {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', abort);
      if (accepted) {
        // Delivery is confirmed: do not make the caller wait for the body.
        void finishResponse(accepted).then(releaseKeepalive);
      } else {
        releaseKeepalive?.();
      }
    }
  }
}
