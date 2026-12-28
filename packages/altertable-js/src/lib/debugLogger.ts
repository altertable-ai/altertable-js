/* oxlint-disable no-console */

import { createLogger, loggerCache } from '@altertable/altertable-shared';

import {
  EVENT_PAGEVIEW,
  PROPERTY_URL,
  TrackingConsent,
  type TrackingConsentType,
} from '../constants';
import type {
  AdapterTrackPayload,
  AliasPayload,
  AudienceTrackPayload,
  IdentifyPayload,
  TrackPayload,
} from '../types';

/** Text and the CSS that styles it in the console. */
type StyledText = [text: string, style: string];

type LogOptions = { trackingConsent: TrackingConsentType };

/**
 * Extends the shared logger with the debug output that the core package prints
 * for each event when `debug` is enabled.
 */
export function createDebugLogger(prefix: string) {
  function logGroup({
    badge,
    title,
    details,
    ids,
    table,
  }: {
    badge: keyof typeof BADGE_COLORS;
    title: string;
    details: StyledText[];
    ids: Array<[label: string, value: string | null | undefined]>;
    table?: Record<string, unknown>;
  }) {
    const detailLabels = details.map(([text]) => ` %c${text}`).join('');
    console.groupCollapsed(
      `[${prefix}] %c${badge}%c ${title}${detailLabels}`,
      `background: ${BADGE_COLORS[badge]}; color: #ffffff; padding: 2px 8px; border-radius: 6px; font-weight: 400;`,
      'font-weight: 600;',
      ...details.map(([, style]) => style)
    );
    for (const [label, value] of ids) {
      console.log(
        `%c${label} %c${value ?? 'Not set'}`,
        'color: #64748b; font-size: 11px;',
        'background: #f8fafc; color: #1e293b; padding: 2px 8px; border: 1px solid #e2e8f0; border-radius: 6px; font-family: "SF Mono", "Monaco", monospace; font-size: 11px;'
      );
    }
    if (table) {
      console.table(table);
    }
    console.groupEnd();
  }

  return {
    ...createLogger(prefix),
    logHeader: () => {
      const header = `Altertable v${__LIB_VERSION__} %c• Debug mode enabled`;
      if (!loggerCache.has(header)) {
        loggerCache.add(header);
        console.log(header, 'color: #64748b;');
      }
    },
    logEvent: (
      payload: TrackPayload | AudienceTrackPayload | AdapterTrackPayload,
      { trackingConsent }: LogOptions
    ) => {
      const isPage = payload.event === EVENT_PAGEVIEW;
      logGroup({
        badge: isPage ? 'Page' : 'Track',
        title: isPage
          ? // oxlint-disable-next-line typescript/no-base-to-string -- Debug output intentionally stringifies arbitrary event properties.
            String(payload.properties[PROPERTY_URL])
          : payload.event,
        details: [
          [
            formatEventTime(payload.timestamp),
            'color: #64748b; font-weight: 400;',
          ],
          getConsentBadge(trackingConsent),
        ],
        ids: [
          ['User ID', payload.distinct_id],
          ['Anonymous ID', payload.anonymous_id],
          ['Session ID', payload.session_id],
        ],
        table: payload.properties,
      });
    },
    logIdentify: (
      payload: IdentifyPayload,
      { trackingConsent }: LogOptions
    ) => {
      logGroup({
        badge: 'Identify',
        title: payload.distinct_id,
        details: [getConsentBadge(trackingConsent)],
        ids: [
          ['Distinct ID', payload.distinct_id],
          ['Anonymous ID', payload.anonymous_id],
        ],
        table: payload.traits,
      });
    },
    logAlias: (payload: AliasPayload, { trackingConsent }: LogOptions) => {
      logGroup({
        badge: 'Alias',
        title: payload.distinct_id,
        details: [getConsentBadge(trackingConsent)],
        ids: [
          ['Distinct ID', payload.distinct_id],
          ['New User ID', payload.new_user_id],
        ],
      });
    },
  };
}

const BADGE_COLORS = {
  Page: '#64748b',
  Track: '#10b981',
  Identify: '#a855f7',
  Alias: '#1e293b',
};

function formatEventTime(timestamp: string) {
  return new Date(timestamp).toLocaleTimeString('en-US', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getConsentBadge(trackingConsent: TrackingConsentType): StyledText {
  switch (trackingConsent) {
    case TrackingConsent.GRANTED:
      return ['', ''];
    case TrackingConsent.DENIED:
      return [
        'DENIED',
        'background: #ef4444; color: #ffffff; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 600;',
      ];
    case TrackingConsent.PENDING:
    case TrackingConsent.DISMISSED:
      return [
        'PENDING',
        'background: #f59e0b; color: #ffffff; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 600;',
      ];
    default:
      return [
        'UNKNOWN',
        'background: #6b7280; color: #ffffff; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 600;',
      ];
  }
}
