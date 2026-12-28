import { createKeyBuilder } from './lib/keyBuilder';

const STORAGE_KEY_PREFIX = 'atbl';
export const keyBuilder = createKeyBuilder(STORAGE_KEY_PREFIX, '.');
export const STORAGE_KEY_TEST = keyBuilder('check');

export const PREFIX_SESSION_ID = 'session';
export const PREFIX_ANONYMOUS_ID = 'anonymous';
export const PREFIX_DEVICE_ID = 'device';

const MINUTE_IN_MS = 1_000 * 60;
export const AUTO_CAPTURE_INTERVAL_MS = 100;
export const SESSION_EXPIRATION_TIME_MS = 30 * MINUTE_IN_MS;
export const MAX_QUEUE_SIZE = 1_000;
export const REQUEST_TIMEOUT_MS = 5_000;

/** Default combined buffered event count (all types) before the batcher flushes. */
export const DEFAULT_FLUSH_EVENT_THRESHOLD = 20;
/** Default periodic batch flush interval. */
export const DEFAULT_FLUSH_INTERVAL_MS = 150;
/** Default maximum payloads per HTTP request body (per endpoint). */
export const DEFAULT_MAX_BATCH_SIZE = 20;
/** Base delay (ms) for exponential backoff between HTTP retries. */
export const RETRY_BASE_DELAY_MS = 1_000;
/**
 * Total HTTP attempts per request (initial try + retries).
 * Retries use delays RETRY_BASE_DELAY_MS * 2^0, * 2^1, * 2^2 between attempts.
 */
export const HTTP_REQUEST_MAX_ATTEMPTS = 4;

/** Browsers reject keepalive requests once the pending bodies of a page exceed this size. */
export const KEEPALIVE_MAX_BYTES = 64 * 1_024;

export const EVENT_PAGEVIEW = '$pageview';

export const PROPERTY_REFERER = '$referer';
export const PROPERTY_RELEASE = '$release';
export const PROPERTY_URL = '$url';
export const PROPERTY_VIEWPORT = '$viewport';

/**
 * Available tracking consent states.
 *
 * Use these constants to manage user consent for tracking and analytics.
 *
 * @property GRANTED User has granted consent for tracking
 * @property DENIED User has denied consent for tracking
 * @property PENDING User hasn't made a decision yet
 * @property DISMISSED User dismissed the consent prompt
 *
 * @example
 * ```javascript
 * import { altertable, TrackingConsent } from '@altertable/altertable-js';
 *
 * // Set tracking consent to granted
 * altertable.configure({
 *   trackingConsent: TrackingConsent.GRANTED,
 * });
 *
 * // Check current consent state
 * const consent = altertable.getTrackingConsent();
 * if (consent === TrackingConsent.GRANTED) {
 *   // Tracking is allowed
 * }
 * ```
 */
export const TrackingConsent = {
  DENIED: 'denied',
  DISMISSED: 'dismissed',
  GRANTED: 'granted',
  PENDING: 'pending',
} as const;

export type TrackingConsentType =
  (typeof TrackingConsent)[keyof typeof TrackingConsent];

export const RESERVED_USER_IDS = [
  'anonymous_id',
  'anonymous',
  'distinct_id',
  'distinctid',
  'false',
  'guest',
  'id',
  'not_authenticated',
  'true',
  'undefined',
  'user_id',
  'user',
  'visitor_id',
  'visitor',
];
export const RESERVED_USER_IDS_CASE_SENSITIVE = new Set([
  '[object Object]',
  '0',
  'NaN',
  'none',
  'None',
  'null',
]);
