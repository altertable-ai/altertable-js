import {
  RESERVED_USER_IDS,
  RESERVED_USER_IDS_CASE_SENSITIVE,
} from '../constants';
import { invariant } from './invariant';

const reservedIdentifiersList = [
  ...RESERVED_USER_IDS,
  ...RESERVED_USER_IDS_CASE_SENSITIVE,
]
  .map(id => `- "${id}"`)
  .join('\n');
const reservedIdentifiersInfo = `List of reserved identifiers:\n${reservedIdentifiersList}`;

export function validateUserId(userId: string): void {
  invariant(
    userId && userId.trim() !== '',
    'User ID cannot be empty or contain only whitespace.'
  );
  invariant(
    !RESERVED_USER_IDS.includes(userId.toLowerCase()) &&
      !RESERVED_USER_IDS_CASE_SENSITIVE.has(userId),
    () =>
      `User ID "${userId}" is a reserved identifier and cannot be used.\n\n${reservedIdentifiersInfo}`
  );
}
