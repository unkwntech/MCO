import { describe, expect, it } from 'vitest';
import { LauncherFormatError, applyTagsToLaunchGroups } from '@main/launcher/launchGroups';

// Untyped on purpose: this is another program's JSON, reached into freely by the assertions.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type State = Record<string, any>;

/** Account 1 holds characters 11 and 12, account 2 holds 21. */
function launcherState(groups?: unknown): State {
  const user = (userId: number, ids: number[]) => ({
    userId,
    tokens: { refreshToken: `secret-${userId}` },
    characters: {
      'eve-online': { ids, entities: Object.fromEntries(ids.map((id) => [id, { characterId: id }])) },
    },
  });
  return {
    'v2.1/users': {
      'eve-online': {
        tranquility: { ids: [1, 2], entities: { 1: user(1, [11, 12]), 2: user(2, [21]) } },
      },
    },
    ...(groups === undefined ? {} : { 'v2/launch-groups': { 'eve-online': groups } }),
  };
}
const table = (state: State) => state['v2/launch-groups']['eve-online'];

describe('applyTagsToLaunchGroups', () => {
  it('creates a group per tag from characters the launcher knows, ignoring the rest', () => {
    const state = launcherState();
    const result = applyTagsToLaunchGroups(state, [{ id: 5, name: 'Cyno', characterIds: [21, 11, 999] }]);
    expect(result).toEqual({ changed: true, groups: 1, members: 2, sameAccount: 0 });
    expect(table(state)).toEqual({
      ids: ['mco-tag-5'],
      entities: {
        'mco-tag-5': {
          groupId: 'mco-tag-5',
          name: 'Cyno',
          users: {
            ids: [1, 2],
            entities: { 1: { userId: 1, characterId: 11 }, 2: { userId: 2, characterId: 21 } },
          },
        },
      },
    });
  });

  it('gives a tag with no launcher characters no group', () => {
    const state = launcherState();
    expect(applyTagsToLaunchGroups(state, [{ id: 5, name: 'Fax', characterIds: [999] }]).changed).toBe(false);
    expect(state).toEqual(launcherState());
  });

  it('places one character per account and keeps the one already chosen', () => {
    const state = launcherState();
    const tags = [{ id: 5, name: 'Cyno', characterIds: [11, 12] }];
    expect(applyTagsToLaunchGroups(state, tags)).toMatchObject({ members: 1, sameAccount: 1 });
    expect(table(state).entities['mco-tag-5'].users.entities[1].characterId).toBe(11);

    table(state).entities['mco-tag-5'].users.entities[1].characterId = 12;
    expect(applyTagsToLaunchGroups(state, tags).changed).toBe(false);
  });

  it('follows renames, untagging and deletion, keeping order and client profiles', () => {
    const state = launcherState();
    applyTagsToLaunchGroups(state, [
      { id: 5, name: 'Cyno', characterIds: [11, 21] },
      { id: 6, name: 'Fax', characterIds: [21] },
    ]);
    const users = table(state).entities['mco-tag-5'].users;
    users.ids = [2, 1];
    users.entities[2].profile = 'potato';
    table(state).activeGroupId = 'mco-tag-6';

    applyTagsToLaunchGroups(state, [{ id: 5, name: 'Cynos', characterIds: [11, 21] }]);
    expect(table(state).ids).toEqual(['mco-tag-5']);
    expect(table(state).activeGroupId).toBeUndefined();
    expect(table(state).entities['mco-tag-5'].name).toBe('Cynos');
    expect(table(state).entities['mco-tag-5'].users.ids).toEqual([2, 1]);
    expect(table(state).entities['mco-tag-5'].users.entities[2].profile).toBe('potato');

    applyTagsToLaunchGroups(state, [{ id: 5, name: 'Cynos', characterIds: [11] }]);
    expect(table(state).entities['mco-tag-5'].users.ids).toEqual([1]);
  });

  it("never touches the user's own groups or accounts", () => {
    const own = { groupId: 'uuid-1', name: 'Cyno', users: { ids: [2], entities: { 2: { userId: 2 } } } };
    const state = launcherState({ ids: ['uuid-1'], entities: { 'uuid-1': own }, activeGroupId: 'uuid-1' });
    const usersBefore = structuredClone(state['v2.1/users']);
    applyTagsToLaunchGroups(state, [{ id: 5, name: 'Cyno', characterIds: [11] }]);
    applyTagsToLaunchGroups(state, []);
    expect(table(state)).toEqual({ ids: ['uuid-1'], entities: { 'uuid-1': own }, activeGroupId: 'uuid-1' });
    expect(state['v2.1/users']).toEqual(usersBefore);
  });

  it('refuses a format it does not know', () => {
    expect(() => applyTagsToLaunchGroups({}, [])).toThrow(LauncherFormatError);
    expect(() => applyTagsToLaunchGroups(launcherState({ list: [] }), [])).toThrow(LauncherFormatError);
  });
});
