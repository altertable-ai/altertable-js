export type DoctorContext = Readonly<{
  root: string;
  bunVersion: string;
  platform: NodeJS.Platform;
  /** Environment for commands that checks run, such as `node` and `docker`. */
  env: Readonly<Record<string, string | undefined>>;
}>;

/**
 * `setup` runs `automatic` fixes unattended, so they must not change anything
 * outside this checkout. It only prints the others.
 */
export type Fix = Readonly<
  | { commands: readonly (readonly string[])[]; automatic: boolean }
  | { instruction: string; automatic: false }
>;

/** `warn` leaves the checkout usable; `fail` blocks building or testing it. */
export type CheckResult = Readonly<{
  status: 'pass' | 'warn' | 'fail';
  summary: string;
  fix?: Fix;
}>;

/** Add each check to `checks.ts` and list it in `checks`. */
export type Check = Readonly<{
  name: string;
  /**
   * Checks run concurrently. List every check whose result this check or its
   * fix depends on, and put them first in `checks`. If one fails, this check is
   * skipped.
   */
  needs?: readonly Check[];
  run: (context: DoctorContext) => CheckResult | Promise<CheckResult>;
}>;

export function pass(summary: string): CheckResult {
  return { status: 'pass', summary };
}

export function warn(summary: string, fix?: Fix): CheckResult {
  return { status: 'warn', summary, fix };
}

export function fail(summary: string, fix: Fix): CheckResult {
  return { status: 'fail', summary, fix };
}

export function automatic(...commands: (readonly string[])[]): Fix {
  return { commands, automatic: true };
}

export function manual(...commands: (readonly string[])[]): Fix {
  return { commands, automatic: false };
}

/** A manual fix that no command in this checkout can apply. */
export function instruction(text: string): Fix {
  return { instruction: text, automatic: false };
}
