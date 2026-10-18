import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile, rename, rm, stat, realpath } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { PersonalSourceCommand, PersonalSourceConfiguration, PersonalSourceState } from '../../../../packages/protocol/src/personal-source.ts';
import { runningSource } from './base.ts';
import { sourceCheckout } from './source-checkout.ts';
import { buildIdentity } from '../build-identity.ts';

export const adaUpstream = 'https://github.com/zF4ke/ada';
type GitHub = (args: string[]) => Promise<string>;
const execute = promisify(execFile);
const github: GitHub = async args => (await execute('gh', args, { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 })).stdout.trim();
export function personalRepository(value: unknown) {
  if (typeof value !== 'string' || !/^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9_.-]{1,100}(?:\.git)?\/?$/.test(value)) throw new Error('Use a GitHub HTTPS repository URL without credentials, a branch or query parameters.');
  const url = new URL(value); url.pathname = url.pathname.replace(/\/$/, '').replace(/\.git$/, '');
  if (url.pathname.split('/').length !== 3 || !url.pathname.split('/').at(-1) || ['.', '..'].includes(url.pathname.split('/').at(-1)!)) throw new Error('Invalid repository name.');
  return url.href;
}
function configuration(value: unknown): PersonalSourceConfiguration {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid personal source settings.');
  const raw = value as PersonalSourceConfiguration;
  if (raw.version !== 1 || !['local', 'manual', 'github-cli'].includes(raw.mode) || Object.keys(raw).some(key => !['version', 'mode', 'repository', 'checkout'].includes(key)) || raw.checkout !== undefined && (typeof raw.checkout !== 'string' || !isAbsolute(raw.checkout))) throw new Error('Invalid personal source settings.');
  if (raw.mode === 'local' && raw.repository !== null) throw new Error('Local mode does not publish to a repository.');
  return { version: 1, mode: raw.mode, repository: raw.mode === 'local' ? null : personalRepository(raw.repository), ...(raw.checkout ? { checkout: raw.checkout } : {}) };
}

/** Repository settings grant no publication, activation or remote-host source authority. */
export class PersonalSource {
  constructor(private readonly directory: string, private readonly gh: GitHub = github) {}
  async read(): Promise<PersonalSourceConfiguration> {
    try { return configuration(JSON.parse(await readFile(join(this.directory, 'personal-source.json'), 'utf8'))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, mode: 'local', repository: null }; throw error; }
  }
  private async save(value: PersonalSourceConfiguration) {
    await mkdir(this.directory, { recursive: true });
    const file = join(this.directory, 'personal-source.json'), temp = `${file}.${randomUUID()}.staging`;
    try { await writeFile(temp, JSON.stringify(value), { mode: 0o600 }); await rename(temp, file); }
    finally { await rm(temp, { force: true }); }
    return value;
  }
  async state(): Promise<PersonalSourceState> {
    const current = await runningSource(this.directory);
    return { configuration: await this.read(), upstream: adaUpstream, runningCommit: current.manifest?.sourceCommit ?? buildIdentity.commit ?? null,
      sourcePath: await sourceCheckout(this.directory, {}, join(this.directory, 'app')),
      githubCli: await this.gh(['--version']).then(() => true, () => false) };
  }
  async command(input: unknown) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Choose a personal source action.');
    const value = input as PersonalSourceCommand;
    if (value.action === 'configure') {
      if (Object.keys(value).some(key => !['action', 'mode', 'repository', 'checkout'].includes(key))) throw new Error('Invalid repository configuration.');
      const next = configuration({ version: 1, mode: value.mode, repository: value.repository, ...(value.checkout ? { checkout: value.checkout } : {}) });
      if (next.checkout) {
        const path = await realpath(next.checkout), marker = await stat(join(path, '.git'));
        if (!marker.isDirectory() && !marker.isFile() || JSON.parse(await readFile(join(path, 'package.json'), 'utf8')).name !== 'ada') throw new Error('Choose an existing Ada Git checkout.');
        next.checkout = path;
      }
      await this.save(next);
      return this.state();
    }
    if (value.action !== 'create-fork' || Object.keys(value).some(key => !['action', 'name'].includes(key)) || typeof value.name !== 'string' || !/^[A-Za-z0-9_.-]{1,100}$/.test(value.name) || ['.', '..'].includes(value.name)) throw new Error('Choose a valid fork name.');
    const account = JSON.parse(await this.gh(['api', 'user'])) as { login?: string };
    if (!account.login || !/^[A-Za-z0-9-]{1,39}$/.test(account.login)) throw new Error('Sign in with gh auth login first.');
    if (account.login.toLowerCase() === 'zf4ke' && value.name.toLowerCase() === 'ada') throw new Error('This account already owns upstream Ada. Choose local mode or link a separate repository.');
    type Fork = { html_url?: string; fork?: boolean; parent?: { full_name?: string }; owner?: { login?: string } };
    let created: Fork;
    try { created = JSON.parse(await this.gh(['api', `repos/${account.login}/${value.name}`])) as Fork; }
    catch (error) {
      if (!(error instanceof Error) || !/HTTP 404/.test(error.message)) throw error;
      created = JSON.parse(await this.gh(['api', 'repos/zF4ke/ada/forks', '--method', 'POST', '-f', `name=${value.name}`, '-F', 'default_branch_only=false'])) as Fork;
    }
    if (created.fork !== true || created.parent?.full_name?.toLowerCase() !== 'zf4ke/ada' || created.owner?.login?.toLowerCase() !== account.login.toLowerCase()) throw new Error('GitHub has not confirmed the fork identity. Check your repositories before retrying.');
    const repository = personalRepository(created.html_url);
    if (repository.toLowerCase() !== `https://github.com/${account.login}/${value.name}`.toLowerCase()) throw new Error('GitHub returned a different fork URL. Check your repositories before retrying.');
    const previous = await this.read();
    await this.save({ version: 1, mode: 'github-cli', repository, ...(previous.checkout ? { checkout: previous.checkout } : {}) });
    return this.state();
  }
}
