import semver from 'semver';

export const validVersion = (value: unknown): value is string => typeof value === 'string' && semver.valid(value) === value;
export const validRange = (value: unknown): value is string => typeof value === 'string' && value.length <= 256 && semver.validRange(value) !== null;
export const satisfies = (version: string, range: string) => semver.satisfies(version, range);
export const compareVersions = (a: string, b: string) => semver.compare(a, b);
