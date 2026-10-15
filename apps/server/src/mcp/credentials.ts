import { readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { protect } from '../models/credentials.ts';

/** Values are resolved only at connection time and never returned in server metadata. */
export class McpCredentials {
  constructor(private readonly directory: string, private readonly environment: NodeJS.ProcessEnv = process.env) {}
  async resolve(value: string) {
    let stored: Record<string, string> | undefined;
    const references = [...value.matchAll(/\$\{(?:(env|credential):)?([A-Za-z_][A-Za-z0-9_.-]*)\}/g)];
    let result = value;
    for (const [token, kind, name] of references) {
      let secret: string | undefined;
      if (kind === 'credential') {
        stored ??= await this.read(); secret = stored[name!];
      } else secret = this.environment[name!];
      if (!secret) throw new Error(`MCP connection requires ${kind === 'credential' ? 'stored credential' : 'environment variable'} ${name}.`);
      result = result.replaceAll(token, secret);
    }
    return result;
  }
  async read(): Promise<Record<string, string>> {
    let bytes: Buffer;
    try { bytes = await readFile(join(this.directory, 'mcp.credentials.dpapi')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw new Error('MCP credential storage could not be read.'); }
    return JSON.parse((await protect('unprotect', bytes)).toString('utf8'));
  }
  async set(name: string, value: string) {
    if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/.test(name) || !value || value.length > 8192) throw new Error('Invalid MCP credential.');
    const current = await this.read(); current[name] = value;
    const path = join(this.directory, 'mcp.credentials.dpapi');
    await writeFile(`${path}.next`, await protect('protect', Buffer.from(JSON.stringify(current))), { mode: 0o600 }); await rename(`${path}.next`, path);
  }
}
