import { activateDataProtection } from './security/data-protection.ts';

const directory = process.argv[2];
if (!directory) throw new Error('Choose an Ada data directory.');
activateDataProtection(directory, phase => process.stdout.write(JSON.stringify({ phase }) + '\n')).catch(error => {
  process.stderr.write(error instanceof Error ? error.message : 'Data encryption could not finish. Existing data was preserved.');
  process.exitCode = 1;
});
