import { exportHomeServer, importHomeServer, cancelHomeTransfer } from './home-migration.ts';

const data = process.argv[2], action = process.argv[3], path = process.argv[4];
async function run() {
  if (!data) throw new Error('Choose an Ada data folder.');
  const result = action === 'export' && path ? await exportHomeServer(data, path) :
    action === 'import' && path ? await importHomeServer(data, path) :
    action === 'cancel' ? await cancelHomeTransfer(data) : undefined;
  if (!result) throw new Error('Choose a supported home transfer action.');
  process.stdout.write(JSON.stringify(result));
}
void run().catch(error => { process.stderr.write(error instanceof Error ? error.message : 'The home transfer failed.'); process.exitCode = 1; });
