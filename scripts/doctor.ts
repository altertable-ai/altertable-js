import { checks } from './doctor/checks';
import { formatFix, formatReport } from './doctor/format';
import { runDoctor } from './doctor/run';

const flags = new Set(process.argv.slice(2));
const repair = flags.has('--fix');
const json = flags.has('--json');

const reports = await runDoctor(
  checks,
  {
    root: process.cwd(),
    bunVersion: Bun.version,
    platform: process.platform,
    env: process.env,
  },
  {
    repair,
    ...(!json && {
      onFix: (name, fix) => console.info(`→ ${name}: ${formatFix(fix)}`),
      onReport: report => console.info(formatReport(report)),
    }),
  }
);

const failed = reports.filter(report => report.status === 'fail').length;

if (json)
  console.info(JSON.stringify({ ready: failed === 0, reports }, null, 2));
else if (failed === 0) console.info('\nCheckout is ready.');
else if (repair)
  console.error(
    `\n${failed} check(s) still fail. Run their fixes above, then \`bun run doctor\`.`
  );
else
  console.error(
    `\n${failed} check(s) fail. \`bun run setup\` applies the automatic fixes.`
  );

if (failed > 0) process.exitCode = 1;
