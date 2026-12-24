import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureCharacter } from '@main/db/repositories/characters';
import { addTagToCharacter, createTag, removeTag, setTagLauncherSync } from '@main/db/repositories/tags';
import { openState, sealState } from '@main/launcher/stateCrypto';
import {
  launcherSyncStatus,
  setLauncherHost,
  setLauncherSyncEnabled,
  syncLauncherIfNeeded,
  syncLauncherNow,
} from '@main/services/launcherSync';
import { useFreshProfile } from './support/profile';

const ALICE = 90000001;
const SECRET = 'launcher-refresh-token';

// Untyped on purpose: this is another program's JSON, reached into freely by the assertions.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type State = Record<string, any>;

/** A tag picked for syncing, on Alice. */
function syncedTag(name: string): number {
  const { id } = createTag(name);
  setTagLauncherSync(id, true);
  addTagToCharacter(id, ALICE);
  return id;
}

describe('launcher sync', () => {
  const profile = useFreshProfile();
  const key = randomBytes(32);
  let running = false;
  /** Called at each running-check, to change the world mid-sync. */
  let onCheck: () => void = () => {};

  const path = (): string => join(profile(), 'state.json');
  const read = (): State => openState(readFileSync(path(), 'utf8'), key).state;
  const groups = (): State | undefined => read()['v2/launch-groups']?.['eve-online'];
  const backups = (): string[] => readdirSync(profile()).filter((f) => f.endsWith('.bak'));

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    running = false;
    onCheck = () => {};
    setLauncherHost({
      supported: true,
      dir: profile,
      isRunning: async () => {
        onCheck();
        return running;
      },
      unwrapKey: async () => Buffer.from(key),
    });
    writeFileSync(
      join(profile(), 'Local State'),
      JSON.stringify({ os_crypt: { encrypted_key: Buffer.from('DPAPIwrapped').toString('base64') } }),
    );
    const user = {
      userId: 1,
      tokens: { refreshToken: SECRET },
      characters: { 'eve-online': { ids: [ALICE], entities: { [ALICE]: { characterId: ALICE } } } },
    };
    const state = {
      'v2.1/users': { 'eve-online': { tranquility: { ids: [1], entities: { 1: user } } } },
    };
    writeFileSync(path(), sealState({ version: 1 }, state, key));
    ensureCharacter(ALICE, 'Alice');
  });

  afterEach(() => {
    setLauncherHost(null);
    vi.restoreAllMocks();
  });

  it('does nothing until it is turned on', async () => {
    syncedTag('Cyno');
    const before = readFileSync(path(), 'utf8');
    await syncLauncherIfNeeded();
    expect(readFileSync(path(), 'utf8')).toBe(before);
    expect((await launcherSyncStatus()).state).toBe('off');
  });

  it('syncs when turned on, then follows tag changes, preserving logins', async () => {
    const tagId = syncedTag('Cyno');
    const status = await setLauncherSyncEnabled(true);
    expect(status).toMatchObject({ state: 'synced', lastSync: { groups: 1, members: 1 } });
    expect(groups()?.ids).toEqual([`mco-tag-${tagId}`]);
    expect(JSON.stringify(read()['v2.1/users'])).toContain(SECRET);
    expect(JSON.parse(readFileSync(path(), 'utf8')).version).toBe(1);
    expect(backups()).toHaveLength(1);

    removeTag(tagId);
    expect((await launcherSyncStatus()).state).toBe('pending');
    await syncLauncherIfNeeded();
    expect(groups()?.ids).toEqual([]);
  });

  it('syncs only the tags picked for it, and none by default', async () => {
    const tag = createTag('Cyno');
    expect(tag.launcherSync).toBe(false);
    addTagToCharacter(tag.id, ALICE);
    const before = readFileSync(path(), 'utf8');
    expect(await setLauncherSyncEnabled(true)).toMatchObject({ selectedTags: 0, state: 'synced' });
    expect(readFileSync(path(), 'utf8')).toBe(before);

    setTagLauncherSync(tag.id, true);
    expect(await launcherSyncStatus()).toMatchObject({ selectedTags: 1, state: 'pending' });
    await syncLauncherIfNeeded();
    const other = createTag('Fax');
    addTagToCharacter(other.id, ALICE);
    await syncLauncherIfNeeded();
    expect(groups()?.ids).toEqual([`mco-tag-${tag.id}`]);

    setTagLauncherSync(tag.id, false);
    await syncLauncherIfNeeded();
    expect(groups()?.ids).toEqual([]);
  });

  it('waits while the launcher is open and catches up once it closes', async () => {
    syncedTag('Cyno');
    running = true;
    const before = readFileSync(path(), 'utf8');
    expect((await setLauncherSyncEnabled(true)).state).toBe('waiting-for-launcher');
    await expect(syncLauncherNow()).rejects.toThrow('Quit the EVE launcher');
    expect(readFileSync(path(), 'utf8')).toBe(before);
    running = false;
    await syncLauncherIfNeeded();
    expect(groups()?.ids).toHaveLength(1);
  });

  it('backs off if the launcher starts mid-sync', async () => {
    syncedTag('Cyno');
    let checks = 0;
    onCheck = () => {
      running = ++checks > 1;
    };
    const before = readFileSync(path(), 'utf8');
    await setLauncherSyncEnabled(true);
    expect(readFileSync(path(), 'utf8')).toBe(before);
    expect(readdirSync(profile()).some((f) => f.endsWith('.mco-tmp'))).toBe(false);
  });

  it('leaves an unreadable file alone, reports it, and does not retry until something changes', async () => {
    writeFileSync(path(), sealState({ version: 1 }, { [SECRET]: true }, randomBytes(32)));
    const before = readFileSync(path(), 'utf8');
    const status = await setLauncherSyncEnabled(true);
    expect(status.state).toBe('error');
    expect(status.error).not.toContain(SECRET);
    expect(readFileSync(path(), 'utf8')).toBe(before);
    let checks = 0;
    onCheck = () => void checks++;
    await syncLauncherIfNeeded();
    expect(checks).toBe(0);
  });

  it('keeps only the last three backups', async () => {
    await setLauncherSyncEnabled(true);
    for (let i = 0; i < 5; i++) {
      syncedTag(`Tag ${i}`);
      await syncLauncherIfNeeded();
    }
    expect(backups()).toHaveLength(3);
  });
});
