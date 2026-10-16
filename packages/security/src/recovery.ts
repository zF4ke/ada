import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { open, readFile, rename, rm, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const aad = Buffer.from('Ada/master-password-recovery/v1');
const parameters = { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 } as const;
type Envelope = { version: 1; kdf: 'scrypt-131072-8-1'; salt: string; nonce: string; ciphertext: string; tag: string };

function passwordBytes(password: unknown) {
  if (typeof password !== 'string' || [...password].length < 12 || Buffer.byteLength(password) > 1024) throw new Error('Use a master password of at least 12 characters, up to 1,024 bytes.');
  return Buffer.from(password, 'utf8');
}
async function derive(password: unknown, salt: Buffer) {
  const bytes = passwordBytes(password);
  try {
    return await new Promise<Buffer>((accept, reject) => scrypt(bytes, salt, 32, parameters, (error, result) => error ? reject(new Error('The master password could not be processed.')) : accept(result)));
  } finally { bytes.fill(0); }
}
function parse(bytes: Buffer): Envelope {
  if (bytes.length > 4096) throw new Error('The recovery record is invalid.');
  let value: Envelope;
  try { value = JSON.parse(bytes.toString()); } catch { throw new Error('The recovery record is invalid.'); }
  if (!value || value.version !== 1 || value.kdf !== 'scrypt-131072-8-1' || !/^[a-f0-9]{32}$/.test(value.salt) || !/^[a-f0-9]{24}$/.test(value.nonce) || !/^[a-f0-9]{64}$/.test(value.ciphertext) || !/^[a-f0-9]{32}$/.test(value.tag)) throw new Error('The recovery record is invalid.');
  return value;
}

export async function wrapRecoveryKey(dataKey: Buffer, password: unknown): Promise<Buffer> {
  if (dataKey.length !== 32) throw new Error('The data key is invalid.');
  const salt = randomBytes(16), nonce = randomBytes(12), key = await derive(password, salt);
  try {
    const cipher = createCipheriv('aes-256-gcm', key, nonce); cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(dataKey), cipher.final()]);
    const envelope: Envelope = { version: 1, kdf: 'scrypt-131072-8-1', salt: salt.toString('hex'), nonce: nonce.toString('hex'), ciphertext: ciphertext.toString('hex'), tag: cipher.getAuthTag().toString('hex') };
    return Buffer.from(JSON.stringify(envelope));
  } finally { key.fill(0); }
}

export async function unwrapRecoveryKey(bytes: Buffer, password: unknown): Promise<Buffer> {
  const envelope = parse(bytes), key = await derive(password, Buffer.from(envelope.salt, 'hex'));
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.nonce, 'hex'));
    decipher.setAAD(aad); decipher.setAuthTag(Buffer.from(envelope.tag, 'hex'));
    const bytes = decipher.update(Buffer.from(envelope.ciphertext, 'hex'));
    try {
      if (decipher.final().length || bytes.length !== 32) throw new Error('Invalid recovery key.');
      return Buffer.from(bytes);
    } finally { bytes.fill(0); }
  } catch { throw new Error('The master password is incorrect or the recovery record is damaged.'); }
  finally { key.fill(0); }
}

export async function saveRecoveryKey(path: string, key: Buffer, password: unknown) {
  const bytes = await wrapRecoveryKey(key, password);
  const recovered = await unwrapRecoveryKey(bytes, password);
  try { if (!recovered.equals(key)) throw new Error('The recovery record failed verification.'); }
  finally { recovered.fill(0); }
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomBytes(8).toString('hex')}.staging`;
  try {
    const file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    await rename(temporary, path);
    parse(await readFile(path));
  } finally { await rm(temporary, { force: true }); }
}
