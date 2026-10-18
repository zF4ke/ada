export type PersonalSourceMode = 'local' | 'manual' | 'github-cli';
export type PersonalSourceConfiguration = { version: 1; mode: PersonalSourceMode; repository: string | null; checkout?: string };
export type PersonalSourceState = {
  configuration: PersonalSourceConfiguration;
  upstream: string;
  runningCommit: string | null;
  sourcePath: string | null;
  githubCli: boolean;
};
export type PersonalSourceCommand = { action: 'configure'; mode: PersonalSourceMode; repository: string | null; checkout?: string } |
  { action: 'create-fork'; name: string };
