/**
 * Mirrors MCO tags into the EVE launcher's launch groups. Pure: takes the
 * launcher's decrypted state, edits only its launch-group slice, and reports
 * what it did.
 *
 * Shapes follow launcher 1.17 (Redux Toolkit entity adapters: `ids` plus
 * `entities`). Anything that does not look like that is refused rather than
 * guessed at — this state also holds the launcher's logins.
 */

const GROUPS_SLICE = 'v2/launch-groups';
const USERS_SLICE = 'v2.1/users';
const PRODUCT = 'eve-online';
const TENANT = 'tranquility';

/**
 * Marks the groups MCO owns. The launcher lowercases group ids and treats them
 * as opaque (its own are UUIDs), so ownership needs no bookkeeping on our side
 * and a group the user made can never be mistaken for ours.
 */
const OWNED_PREFIX = 'mco-tag-';

export interface TagForLauncher {
  id: number;
  name: string;
  characterIds: number[];
}

export interface LaunchGroupResult {
  changed: boolean;
  /** Groups MCO now maintains. */
  groups: number;
  /** Characters placed, counted once per group. */
  members: number;
  /** Placements dropped because the tag already uses another character on that account. */
  sameAccount: number;
}

/** The launcher's data does not have the shape this module understands. */
export class LauncherFormatError extends Error {}

type Dict = Record<string, unknown>;

interface GroupUser {
  userId: number;
  characterId?: number;
  profile?: string;
}
interface EntityTable<Id, T> {
  ids: Id[];
  entities: Record<string, T>;
}
interface LaunchGroup {
  groupId: string;
  name: string;
  users: EntityTable<number, GroupUser>;
}
type GroupTable = EntityTable<string, LaunchGroup> & { activeGroupId?: string };

function isDict(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTable(value: unknown): value is EntityTable<unknown, unknown> {
  return isDict(value) && Array.isArray(value['ids']) && isDict(value['entities']);
}

interface Slot {
  userId: number;
  /** Position in the launcher's own account/character order. */
  order: number;
}

/** Which launcher account each character sits on; characters the launcher has not seen are absent. */
function characterSlots(state: Dict): Map<number, Slot> {
  const users = state[USERS_SLICE];
  const product = isDict(users) ? users[PRODUCT] : undefined;
  const table = isDict(product) ? product[TENANT] : undefined;
  if (!isTable(table)) throw new LauncherFormatError('the launcher account list was not found');

  const slots = new Map<number, Slot>();
  for (const id of table.ids) {
    const user = table.entities[String(id)];
    if (typeof id !== 'number' || id <= 0 || !isDict(user)) continue;
    const characters = isDict(user['characters']) ? user['characters'][PRODUCT] : undefined;
    if (!isTable(characters)) continue; // an account whose characters were never loaded
    for (const characterId of characters.ids) {
      if (typeof characterId === 'number') {
        slots.set(characterId, { userId: id, order: slots.size });
      }
    }
  }
  return slots;
}

function groupTable(state: Dict): GroupTable {
  const slice = state[GROUPS_SLICE];
  if (slice !== undefined && !isDict(slice)) {
    throw new LauncherFormatError('the launch group list has an unknown format');
  }
  const table = slice?.[PRODUCT];
  if (table === undefined) return { ids: [], entities: {} };
  if (!isTable(table)) throw new LauncherFormatError('the launch group list has an unknown format');
  for (const id of table.ids) {
    const group = table.entities[String(id)];
    if (typeof id !== 'string' || !isDict(group) || !isTable(group['users'])) {
      throw new LauncherFormatError('a launch group has an unknown format');
    }
  }
  return structuredClone(table) as GroupTable;
}

/**
 * Make MCO's launch groups match `tags`, editing `state` in place.
 *
 * - Only characters the launcher already lists are placed; the rest are ignored.
 * - A launch group holds one character per account, so when a tag covers two on
 *   one account the one already in the group stays, else the launcher's first.
 * - A tag with nobody to place gets no group, and a deleted tag's group goes.
 * - Groups the user made, member order and client profiles are left alone.
 */
export function applyTagsToLaunchGroups(state: Dict, tags: TagForLauncher[]): LaunchGroupResult {
  const slots = characterSlots(state);
  const table = groupTable(state);
  const before = JSON.stringify(table);
  const result: LaunchGroupResult = { changed: false, groups: 0, members: 0, sameAccount: 0 };
  const wanted = new Set<string>();

  for (const tag of tags) {
    const groupId = `${OWNED_PREFIX}${tag.id}`;
    const existing = table.entities[groupId];

    const candidates = new Map<number, number[]>();
    const placeable = tag.characterIds
      .flatMap((characterId) => {
        const slot = slots.get(characterId);
        return slot ? [{ characterId, ...slot }] : [];
      })
      .sort((a, b) => a.order - b.order);
    for (const { userId, characterId } of placeable) {
      candidates.set(userId, [...(candidates.get(userId) ?? []), characterId]);
    }
    if (candidates.size === 0) continue;

    const kept = (existing?.users.ids ?? []).filter((userId) => candidates.has(userId));
    const added = [...candidates.keys()].filter((userId) => !kept.includes(userId));
    const users: LaunchGroup['users'] = { ids: [...kept, ...added], entities: {} };
    for (const [userId, characterIds] of candidates) {
      const current = existing?.users.entities[String(userId)];
      const keepCurrent =
        current?.characterId !== undefined && characterIds.includes(current.characterId);
      users.entities[String(userId)] = {
        ...current,
        userId,
        characterId: keepCurrent ? current.characterId : characterIds[0],
      };
      result.sameAccount += characterIds.length - 1;
    }

    wanted.add(groupId);
    if (!table.ids.includes(groupId)) table.ids.push(groupId);
    table.entities[groupId] = { ...existing, groupId, name: tag.name.trim(), users };
    result.groups += 1;
    result.members += users.ids.length;
  }

  for (const id of [...table.ids]) {
    if (!id.startsWith(OWNED_PREFIX) || wanted.has(id)) continue;
    table.ids = table.ids.filter((other) => other !== id);
    delete table.entities[id];
    if (table.activeGroupId === id) delete table.activeGroupId;
  }

  result.changed = JSON.stringify(table) !== before;
  if (result.changed) {
    state[GROUPS_SLICE] = { ...(state[GROUPS_SLICE] as Dict | undefined), [PRODUCT]: table };
  }
  return result;
}
