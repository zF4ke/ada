import { exportHomeServer, importHomeServer, cancelHomeTransfer } from './home-migration.ts';

const data = process.argv[2], action = process.argv[3], path = process.argv[4];
async function run() {
  if (!data) throw new Error('Choose an Ada data folder.');
  let input = Buffer.alloc(0);
  for await (const chunk of process.stdin) { input = Buffer.concat([input, chunk]); if (input.length > 4096) throw new Error('The private transfer request is too large.'); }
  let request: { password?: string };
  try { request = input.length ? JSON.parse(input.toString()) as { password?: string } : {}; }
  catch { throw new Error('The private transfer request is invalid.'); }
  finally { input.fill(0); }
  if (request.password !== undefined && (typeof request.password !== 'string' || Buffer.byteLength(request.password) > 1024)) throw new Error('The private transfer password is invalid.');
  const result = action === 'export' && path ? await exportHomeServer(data, path, request.password) :
    action === 'import' && path ? await importHomeServer(data, path, request.password) :
    action === 'cancel' ? await cancelHomeTransfer(data) : undefined;
  request.password = undefined;
  if (!result) throw new Error('Choose a supported home transfer action.');
  process.stdout.write(JSON.stringify(result));
}
void run().catch(error => { process.stderr.write(error instanceof Error ? error.message : 'The home transfer failed.'); process.exitCode = 1; });
