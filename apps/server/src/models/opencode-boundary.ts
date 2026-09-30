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
    let permitted = false;
    if (input.tool === 'read' && typeof output.args.filePath === 'string') {
      try { permitted = allowed.has((await realpath(resolve(${JSON.stringify(directory)}, output.args.filePath))).toLowerCase()); } catch {}
    }
    await appendFile(${JSON.stringify(join(directory, 'ada-boundary-events.jsonl'))}, JSON.stringify({tool:input.tool,allowed:permitted})+'\\n');
    if (!permitted) throw new Error('Ada mediates actions. Propose an offered Ada tool instead of executing an OpenCode built-in.');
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
