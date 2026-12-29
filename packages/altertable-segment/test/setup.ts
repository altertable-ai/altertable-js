// redefine global classes available in the global Segment scope
class RetryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RetryError';
  }
}

class EventNotSupported extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EventNotSupported';
  }
}

class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

(global as any).RetryError = RetryError;
(global as any).EventNotSupported = EventNotSupported;
(global as any).ValidationError = ValidationError;

// Declare global types for TypeScript
declare global {
  var RetryError: {
    new (message: string): RetryError;
  };
  var EventNotSupported: {
    new (message: string): EventNotSupported;
  };
  var ValidationError: {
    new (message: string): ValidationError;
  };
}
