import type {
  AudienceTrackPayload,
  EventPayload,
  ProductPayload,
} from '../types';
import { generateUuid } from './generateId';

/** Audience payloads must not carry an ID. */
export function assignInsertId(
  payload: ProductPayload | AudienceTrackPayload
): EventPayload {
  return 'mode' in payload
    ? payload
    : { ...payload, insert_id: generateUuid() };
}
