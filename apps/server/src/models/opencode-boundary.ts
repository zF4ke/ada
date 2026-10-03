import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ModelError } from './json.ts';

/** Ada supplies the conversation; the CLI must not load another agent's owner configuration. */
export function cliEnvironment(directory: string, key: string, inherited: NodeJS.ProcessEnv = process.env): Record<string, string | undefined> {
  const environment = Object.fromEntries(Object.entries(inherited).filter(([name]) => !name.toUpperCase().startsWith('OPENCODE_')));
  return { ...environment, USERPROFILE: join(directory, 'home'),
    XDG_CONFIG_HOME: join(directory, 'config'), XDG_DATA_HOME: join(directory, 'data'),
    XDG_CACHE_HOME: join(directory, 'cache'), XDG_STATE_HOME: join(directory, 'state'),
    OPENCODE_CONFIG_DIR: join(directory, '.opencode'), OPENCODE_DISABLE_PROJECT_CONFIG: 'true',
    OPENCODE_DISABLE_CLAUDE_CODE: 'true', OPENCODE_DISABLE_EXTERNAL_SKILLS: 'true',
    OPENCODE_DISABLE_AUTOUPDATE: 'true', OPENCODE_API_KEY: key };
}

/** An error event alone cannot establish that a tool body did not run. */
export async function deniedBeforeExecution(directory: string, part: Record<string, unknown>): Promise<boolean> {
  if (typeof part.sessionID !== 'string' || !part.sessionID || typeof part.tool !== 'string') return false;
  const identities = [part.callID, part.id].filter((id): id is string => typeof id === 'string' && Boolean(id));
  if (!identities.length) return false;
  try {
    const log = await readFile(join(directory, 'ada-boundary-events.jsonl'), 'utf8');
    if (log.length > 1_000_000) return false;
    return log.split('\n').filter(Boolean).some(line => {
      const record = JSON.parse(line) as Record<string, unknown>;
      return record.allowed === false && record.tool === part.tool && record.sessionID === part.sessionID && identities.includes(String(record.callID));
    });
  } catch { return false; }
}

/** OpenCode's supported before-execution hook keeps actions in Ada's recorded tool path. */
export async function prepareCliBoundary(directory: string, files: string[]) {
  const plugins = join(directory, '.opencode/plugins');
  await mkdir(plugins, { recursive: true });
  await mkdir(join(directory, 'home'), { recursive: true });
  const marker = join(directory, 'ada-boundary-ready.json');
  const source = `import { realpath, writeFile, appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const allowed = new Set(await Promise.all(${JSON.stringify(files)}.map(path => realpath(path).then(value => value.toLowerCase()))));
export const AdaBoundary = async () => {
  await writeFile(${JSON.stringify(marker)}, JSON.stringify({version:1}));
  return { 'tool.execute.before': async (input, output) => {
    let permitted = input.tool === 'ada_response';
    if (input.tool === 'read' && typeof output.args.filePath === 'string') {
      try { permitted = allowed.has((await realpath(resolve(${JSON.stringify(directory)}, output.args.filePath))).toLowerCase()); } catch {}
    }
    await appendFile(${JSON.stringify(join(directory, 'ada-boundary-events.jsonl'))}, JSON.stringify({tool:input.tool,allowed:permitted,callID:input.callID,sessionID:input.sessionID})+'\\n');
    if (!permitted) throw new Error('Ada mediates actions. Propose an offered Ada tool instead of executing an OpenCode built-in.');
    if (input.tool === 'ada_response') await writeFile(${JSON.stringify(join(directory, '.opencode/ada-response-admission.json'))}, JSON.stringify({callID:input.callID,sessionID:input.sessionID,args:output.args}), {flag:'wx'});
  }};
};
`;
  await writeFile(join(plugins, 'ada-boundary.js'), source);
  return async () => {
    try {
      const value = JSON.parse(await readFile(marker, 'utf8')) as { version?: unknown };
      if (value.version === 1) return;
    } catch { /* A missing hook cannot qualify this attempt. */ }
    throw new ModelError('capability_unavailable', 'The OpenCode tool boundary did not start. Update or repair the installed client before using this route.');
  };
}
