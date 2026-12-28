import { spawn } from 'node:child_process';

import type { Check, CheckResult, DoctorContext, Fix } from './check';

export type Report = Readonly<{
  name: string;
  status: CheckResult['status'] | 'skip';
  summary: string;
  fix?: Fix;
  fixError?: string;
}>;

export type DoctorOptions = Readonly<{
  /** Applies automatic fixes, then checks again (`bun run setup`). */
  repair?: boolean;
  onFix?: (name: string, fix: Fix) => void;
  onReport?: (report: Report) => void;
}>;

/**
 * Runs every check as soon as the checks it needs settle, so independent checks
 * and fixes overlap. Reports still arrive in list order.
 */
export async function runDoctor(
  checks: readonly Check[],
  context: DoctorContext,
  { repair = false, onFix, onReport }: DoctorOptions = {}
): Promise<Report[]> {
  const pending = new Map<Check, Promise<Report>>();

  async function settle(check: Check): Promise<Report> {
    for (const need of check.needs ?? []) {
      const blocker = await pending.get(need);
      // A skipped need already names the check that caused it.
      if (blocker?.status === 'skip') return { ...blocker, name: check.name };
      if (blocker?.status === 'fail')
        return {
          name: check.name,
          status: 'skip',
          summary: `skipped until ${need.name} passes`,
        };
    }
    const result = await runCheck(check, context);
    if (!repair || result.status === 'pass' || !result.fix?.automatic)
      return { name: check.name, ...result };
    onFix?.(check.name, result.fix);
    const fixError = await applyFix(context, result.fix);
    return { name: check.name, ...(await runCheck(check, context)), fixError };
  }

  // Needs come first in the list, so each is already pending here.
  for (const check of checks) pending.set(check, settle(check));

  const reports: Report[] = [];
  for (const pendingReport of pending.values()) {
    const report = await pendingReport;
    onReport?.(report);
    reports.push(report);
  }
  return reports;
}

/** Reports an error as a failed check, so it cannot hide or block the others. */
async function runCheck(
  check: Check,
  context: DoctorContext
): Promise<CheckResult> {
  try {
    return await check.run(context);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { status: 'fail', summary: `could not run this check: ${reason}` };
  }
}

async function applyFix({ root, env }: DoctorContext, fix: Fix) {
  if ('instruction' in fix) return fix.instruction;
  for (const [command = '', ...args] of fix.commands) {
    const failure = await new Promise<string | undefined>(resolve => {
      const output: Buffer[] = [];
      const child = spawn(command, args, {
        cwd: root,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...env, FORCE_COLOR: '0' },
      });
      child.stdout.on('data', (chunk: Buffer) => output.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => output.push(chunk));
      child.once('error', error => resolve(error.message));
      child.once('close', code =>
        resolve(
          code === 0
            ? undefined
            : Buffer.concat(output).toString('utf8').trim() ||
                `${command} exited with code ${code}`
        )
      );
    });
    if (failure !== undefined) return failure;
  }
  return undefined;
}
