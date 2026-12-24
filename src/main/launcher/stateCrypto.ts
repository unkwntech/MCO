import { execFile } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { LauncherFormatError } from './launchGroups';

/**
 * Reads and writes the EVE launcher's `state.json`, which it encrypts with
 * Electron's `safeStorage`: "v10" + 12-byte nonce + AES-256-GCM + 16-byte tag,
 * under a key kept DPAPI-wrapped in the launcher's `Local State`. MCO's own
 * `safeStorage` holds a different key, so it cannot be used here.
 *
 * The plaintext contains every launcher account's sign-in tokens. Nothing in
 * this file may log it, cache it, or put any of it in an error message —
 * including `JSON.parse` errors, which quote the text they failed on.
 */

const VERSION = Buffer.from('v10');
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const DPAPI_PREFIX = 'DPAPI';

export type JsonObject = Record<string, unknown>;

function parseObject(text: string, what: string): JsonObject {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new LauncherFormatError(`${what} is not valid JSON`);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LauncherFormatError(`${what} has an unknown format`);
  }
  return value as JsonObject;
}

/** The DPAPI-wrapped key inside the launcher's `Local State` file. */
export function wrappedKeyFrom(localState: string): Buffer {
  const crypt = parseObject(localState, "the launcher's Local State")['os_crypt'];
  const encoded = (crypt as JsonObject | undefined)?.['encrypted_key'];
  const raw = Buffer.from(typeof encoded === 'string' ? encoded : '', 'base64');
  if (raw.subarray(0, DPAPI_PREFIX.length).toString('latin1') !== DPAPI_PREFIX) {
    throw new LauncherFormatError("the launcher's encryption key was not found");
  }
  return raw.subarray(DPAPI_PREFIX.length);
}

/** Decrypt the state blob; `file` is the whole of `state.json`, kept so other keys survive a rewrite. */
export function openState(stateJson: string, key: Buffer): { file: JsonObject; state: JsonObject } {
  const file = parseObject(stateJson, 'state.json');
  const blob = Buffer.from(typeof file['state'] === 'string' ? file['state'] : '', 'base64');
  if (
    blob.length < VERSION.length + NONCE_BYTES + TAG_BYTES ||
    !blob.subarray(0, VERSION.length).equals(VERSION)
  ) {
    throw new LauncherFormatError('state.json is not encrypted the way this version of MCO expects');
  }
  const bodyStart = VERSION.length + NONCE_BYTES;
  let plain: string;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, blob.subarray(VERSION.length, bodyStart));
    decipher.setAuthTag(blob.subarray(-TAG_BYTES));
    plain = Buffer.concat([
      decipher.update(blob.subarray(bodyStart, -TAG_BYTES)),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new LauncherFormatError('state.json could not be decrypted');
  }
  return { file, state: parseObject(plain, "the launcher's saved state") };
}

/** The new contents of `state.json`, laid out as the launcher writes it. */
export function sealState(file: JsonObject, state: JsonObject, key: Buffer): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const body = Buffer.concat([cipher.update(JSON.stringify(state), 'utf8'), cipher.final()]);
  const blob = Buffer.concat([VERSION, nonce, body, cipher.getAuthTag()]);
  return JSON.stringify({ ...file, state: blob.toString('base64') }, null, '\t');
}

const UNPROTECT = `$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
$k=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser')
[Console]::Out.Write([Convert]::ToBase64String($k))`;

/**
 * Unwrap the key with Windows DPAPI, as the signed-in user. Node has no DPAPI
 * binding, so PowerShell does it; the key travels over pipes, never on a
 * command line another process could read.
 */
export function unwrapKey(wrapped: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', UNPROTECT],
      { windowsHide: true, timeout: 30_000 },
      (err, stdout) => {
        const key = Buffer.from(stdout.trim(), 'base64');
        if (err || key.length !== 32) {
          reject(new LauncherFormatError("Windows would not unlock the launcher's encryption key"));
        } else resolve(key);
      },
    );
    child.stdin?.on('error', () => {}); // reported through the callback
    child.stdin?.end(wrapped.toString('base64'));
  });
}
