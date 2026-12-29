export type StringWithAutocomplete<T> = T | (string & {});

export type EventType = 'track' | 'identify' | 'alias';

export type EventProperties = Record<string, unknown>;

/** Collection intent; audience measurement requests restricted backend processing. */
export type TrackingMode = 'product' | 'audience';

export type UserId = string;
export type DistinctId = StringWithAutocomplete<AnonymousId>;
export type DeviceId = `device-${string}`;
export type AnonymousId = `anonymous-${string}`;
export type SessionId = `session-${string}`;
export type Environment = StringWithAutocomplete<
  'production' | 'development' | 'staging'
>;

export interface UserTraits extends Record<string, unknown> {
  email?: string;
}

export type AltertableContext = {
  /** @deprecated The environment is determined by the API key. The SDK no longer sets this field. */
  environment?: Environment;
  device_id: DeviceId;
  distinct_id: DistinctId;
  anonymous_id: AnonymousId | null;
  session_id: SessionId;
};

/** @internal Product analytics payload before it receives its `insert_id`. */
export type ProductPayload =
  | TrackPayload
  | AdapterTrackPayload
  | IdentifyPayload
  | AliasPayload;

/**
 * Payload ready to be sent. The API drops a product payload whose `insert_id` it
 * already stored, so every send of one payload must reuse its ID.
 */
export type EventPayload =
  | (ProductPayload & { insert_id: string })
  | AudienceTrackPayload;

/** @internal Shared wire context for Altertable and adapter delivery. */
export type EventContext = {
  /** @deprecated The environment is determined by the API key. The SDK no longer sets this field. */
  environment?: Environment;
  distinct_id: string;
  device_id?: string;
  anonymous_id: string | null;
  session_id?: string;
};

/** @internal Normalized track payload received from an analytics adapter. */
export type AdapterTrackPayload = EventContext & {
  event: string;
  properties: EventProperties;
  timestamp: string;
};

export type TrackPayload = AltertableContext & {
  event: string;
  properties: EventProperties;
  timestamp: string;
};

/** Audience processing request. Identity fields must be absent, never a shared placeholder. */
export type AudienceTrackPayload = Pick<
  TrackPayload,
  'event' | 'properties' | 'timestamp'
> & {
  mode: 'audience';
  environment?: never;
  device_id?: never;
  distinct_id?: never;
  anonymous_id?: never;
  session_id?: never;
  insert_id?: never;
};

/**
 * Transforms a fully constructed Altertable track event before it is queued or sent.
 * Return `null` to discard the event.
 */
export type TransformEvent = (event: TrackPayload) => TrackPayload | null;

export type IdentifyPayload = Omit<EventContext, 'session_id'> & {
  timestamp?: string;
  traits: UserTraits;
};

export type AliasPayload = Omit<EventContext, 'session_id'> & {
  timestamp?: string;
  new_user_id: DistinctId;
};
