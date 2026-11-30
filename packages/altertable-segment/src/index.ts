import type {
  FunctionSettings,
  SegmentAliasEvent,
  SegmentAnyEvent,
  SegmentContext,
  SegmentDeleteEvent,
  SegmentGroupEvent,
  SegmentIdentifyEvent,
  SegmentPageEvent,
  SegmentScreenEvent,
  SegmentTrackEvent,
} from './types';

type Endpoint = 'track' | 'identify' | 'alias';

type Payload = Record<string, any>;

const DEFAULT_ENDPOINT = 'https://api.altertable.ai';
const DEFAULT_SAMPLING_RATE = 1;
const DEFAULT_SKIP_5XX_ERRORS = false;

/**
 * Context mapping from Segment to Altertable format
 */
const contextMapping: Record<string, string> = {
  ip: '$ip',
  'page.url': '$url',
  'page.referrer': '$referer',
  'os.name': '$os',
  userAgent: '$user_agent',
};

/**
 * Helper to get nested property value
 */
function getNestedValue(obj: any, path: string): any {
  return path.split('.').reduce((current, key) => current?.[key], obj);
}

/**
 * Parse and transform Segment context to Altertable properties
 */
function parseContext(
  context?: SegmentContext,
  channel?: string
): Record<string, any> {
  if (!context) {
    return {};
  }

  const result: Record<string, any> = {};

  // Special handling for campaign data
  if (context.campaign) {
    Object.entries(context.campaign).forEach(([key, value]) => {
      const utmKey = (k => {
        switch (k) {
          case 'name':
          case 'campaign':
            return '$utm_campaign';
          case 'source':
          case 'term':
          case 'content':
          case 'medium':
            return `$utm_${k}`;
          default:
            return `utm_${k}`;
        }
      })(key);
      result[utmKey] = value;
    });
  }

  // Map known context properties to Altertable properties
  Object.entries(contextMapping).forEach(([segmentPath, altertableProp]) => {
    const value = getNestedValue(context, segmentPath);
    if (value !== undefined) {
      result[altertableProp] = value;
    }
  });

  // When channel is "server", we explicitly set $ip to 0 to tell the backend to not use the request IP
  if (channel === 'server' && !('$ip' in result)) {
    result['$ip'] = 0;
  }

  // Special handling for screen size
  const screenWidth = context.screen?.width;
  const screenHeight = context.screen?.height;
  if (screenWidth && screenHeight) {
    result['$viewport'] = `${screenWidth}x${screenHeight}`;
  }

  // Special handling for library data
  if (context.library) {
    result.$lib = context.library.name || 'altertable-segment';
    if (context.library.version) {
      result.$lib_version = context.library.version;
    }
  } else {
    result.$lib = 'altertable-segment';
  }

  return result;
}

/**
 * Send event to Altertable API
 */
async function sendToAltertable(
  endpoint: Endpoint,
  payload: Payload | Payload[],
  settings: FunctionSettings
): Promise<void> {
  const samplingRate = settings.samplingRate ?? DEFAULT_SAMPLING_RATE;
  if (Math.random() > samplingRate) {
    return;
  }

  const url = new URL(`${settings.endpoint || DEFAULT_ENDPOINT}/${endpoint}`);
  url.searchParams.set('apiKey', settings.apiKey);

  let response: Response;

  try {
    response = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    throw new RetryError((error as Error).message);
  }

  const skip5XXErrors = settings.skip5xxErrors ?? DEFAULT_SKIP_5XX_ERRORS;
  if (response.status >= 500 && skip5XXErrors) {
    return;
  }

  if (response.status >= 200 && response.status < 300) {
    return;
  }

  const message = `Failed with ${response.status}: ${await response.text()}`;
  const isRejected = response.status >= 400 && response.status < 500;
  if (isRejected && response.status !== 429) {
    throw new ValidationError(message);
  }
  throw new RetryError(message);
}

function buildTrackPayload(event: SegmentTrackEvent): Payload {
  const contextProps = parseContext(event.context, event.channel);

  const payload: Payload = {
    event: event.event,
    properties: {
      ...contextProps,
      ...event.properties,
    },
    timestamp: event.timestamp,
    distinct_id: event.userId || event.anonymousId,
    device_id: event.context?.device?.id,
    insert_id: event.messageId,
  };

  // Add anonymous_id if user is identified
  if (event.userId && event.anonymousId) {
    payload.anonymous_id = event.anonymousId;
  }

  return payload;
}

function buildIdentifyPayload(event: SegmentIdentifyEvent): Payload {
  const contextProps = parseContext(event.context, event.channel);

  const distinctId = event.userId || event.anonymousId;
  const anonymousId =
    event.userId && event.userId !== event.anonymousId
      ? event.anonymousId
      : undefined;

  const payload: Payload = {
    traits: {
      ...event.traits,
    },
    timestamp: event.timestamp,
    distinct_id: distinctId,
    anonymous_id: anonymousId,
    device_id: event.context?.device?.id,
    insert_id: event.messageId,
  };

  // Include context properties in traits
  Object.assign(payload.traits, contextProps);

  return payload;
}

function buildAliasPayload(event: SegmentAliasEvent): Payload {
  return {
    new_user_id: event.userId,
    timestamp: event.timestamp,
    distinct_id: event.previousId,
    device_id: event.context?.device?.id,
    insert_id: event.messageId,
  };
}

/** Map one Segment event to the endpoint and payload that record it. */
function toRequest(event: SegmentAnyEvent): {
  endpoint: Endpoint;
  payload: Payload;
} {
  switch (event.type) {
    case 'track':
      return { endpoint: 'track', payload: buildTrackPayload(event) };
    case 'page':
      return {
        endpoint: 'track',
        payload: buildTrackPayload({
          ...event,
          type: 'track',
          event: '$pageview',
        }),
      };
    case 'screen':
      return {
        endpoint: 'track',
        payload: buildTrackPayload({
          ...event,
          type: 'track',
          event: '$screen',
        }),
      };
    case 'identify':
      return { endpoint: 'identify', payload: buildIdentifyPayload(event) };
    case 'alias':
      return { endpoint: 'alias', payload: buildAliasPayload(event) };
    default:
      throw new EventNotSupported(`event type ${event.type} is not supported`);
  }
}

async function sendEvent(
  event: SegmentAnyEvent,
  settings: FunctionSettings
): Promise<void> {
  const { endpoint, payload } = toRequest(event);
  await sendToAltertable(endpoint, payload, settings);
}

// Segment calls these handlers by name, one per event type.

export async function onTrack(
  event: SegmentTrackEvent,
  settings: FunctionSettings
): Promise<void> {
  await sendEvent(event, settings);
}

export async function onIdentify(
  event: SegmentIdentifyEvent,
  settings: FunctionSettings
): Promise<void> {
  await sendEvent(event, settings);
}

export async function onAlias(
  event: SegmentAliasEvent,
  settings: FunctionSettings
): Promise<void> {
  await sendEvent(event, settings);
}

export async function onPage(
  event: SegmentPageEvent,
  settings: FunctionSettings
): Promise<void> {
  await sendEvent(event, settings);
}

export async function onScreen(
  event: SegmentScreenEvent,
  settings: FunctionSettings
): Promise<void> {
  await sendEvent(event, settings);
}

export async function onGroup(
  _event: SegmentGroupEvent,
  _settings: FunctionSettings
): Promise<void> {
  throw new EventNotSupported('group is not supported');
}

export async function onDelete(
  _event: SegmentDeleteEvent,
  _settings: FunctionSettings
): Promise<void> {
  throw new EventNotSupported('delete is not supported');
}

/**
 * Send a batch as one request per endpoint. Unsupported events are reported after
 * the others are sent, so one of them cannot block a whole batch.
 */
export async function onBatch(
  events: SegmentAnyEvent[],
  settings: FunctionSettings
): Promise<void> {
  const payloadsByEndpoint = new Map<Endpoint, Payload[]>();
  let unsupportedError: unknown;
  for (const event of events) {
    let request: ReturnType<typeof toRequest>;
    try {
      request = toRequest(event);
    } catch (error) {
      if (!(error instanceof EventNotSupported)) throw error;
      unsupportedError ??= error;
      continue;
    }
    const { endpoint, payload } = request;
    const payloads = payloadsByEndpoint.get(endpoint) ?? [];
    payloads.push(payload);
    payloadsByEndpoint.set(endpoint, payloads);
  }

  await Promise.all(
    Array.from(payloadsByEndpoint, ([endpoint, payloads]) =>
      sendToAltertable(endpoint, payloads, settings)
    )
  );

  if (unsupportedError) throw unsupportedError;
}
