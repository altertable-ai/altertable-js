import type { Fix } from './check';
import type { Report } from './run';

const STATUS_SYMBOLS = { pass: '✓', warn: '!', fail: '✗', skip: '-' } as const;
const FIX_OUTPUT_LINES = 30;

export function formatReport({ name, status, summary, fix, fixError }: Report) {
  const lines = [`${STATUS_SYMBOLS[status]} ${name}: ${summary}`];
  if (fix && (status === 'warn' || status === 'fail'))
    lines.push(`    fix: ${formatFix(fix)}`);
  if (fixError)
    lines.push(
      '    fix output:',
      ...fixError
        .split('\n')
        .slice(-FIX_OUTPUT_LINES)
        .map(line => `      ${line}`)
    );
  return lines.join('\n');
}

export function formatFix(fix: Fix) {
  if ('instruction' in fix) return fix.instruction;
  return fix.commands.map(formatCommand).join(' && ');
}

function formatCommand(command: readonly string[]) {
  return command
    .map(part => (/^[\w@%+=:,./$-]+$/.test(part) ? part : `'${part}'`))
    .join(' ');
}
