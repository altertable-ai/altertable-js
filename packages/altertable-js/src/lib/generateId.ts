export function generateId<T extends string>(prefix: T): `${T}-${string}` {
  return `${prefix}-${generateUuid()}`;
}

export function generateUuid(): string {
  try {
    return globalThis.crypto.randomUUID();
  } catch {
    // Missing in React Native and on insecure pages, or blocked by the platform.
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, digit =>
      digit === 'y'
        ? (8 + Math.floor(Math.random() * 4)).toString(16)
        : Math.floor(Math.random() * 16).toString(16)
    );
  }
}
