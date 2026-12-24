import type { OrgRef, Tag, TagSkillRule } from '@shared/types';
import { getDb } from '../index';

interface TagRow {
  id: number;
  name: string;
  color: string | null;
}

/** Every tag (capability) with the character ids that have it attached and its auto-assign rules. */
export function listTags(): Tag[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, name, color, launcher_sync FROM tags ORDER BY name')
    .all() as Array<TagRow & { launcher_sync: number }>;

  const memberRows = db
    .prepare('SELECT tag_id, character_id FROM character_tags')
    .all() as Array<{ tag_id: number; character_id: number }>;

  const membersByTag = new Map<number, number[]>();
  for (const r of memberRows) {
    const list = membersByTag.get(r.tag_id) ?? [];
    list.push(r.character_id);
    membersByTag.set(r.tag_id, list);
  }

  const ruleRows = db
    .prepare('SELECT tag_id, skill_type_id, min_level FROM tag_skill_rules ORDER BY tag_id')
    .all() as Array<{ tag_id: number; skill_type_id: number; min_level: number }>;
  const rulesByTag = new Map<number, TagSkillRule[]>();
  for (const r of ruleRows) {
    const list = rulesByTag.get(r.tag_id) ?? [];
    list.push({ skillTypeId: r.skill_type_id, minLevel: r.min_level });
    rulesByTag.set(r.tag_id, list);
  }

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    color: row.color,
    characterIds: membersByTag.get(row.id) ?? [],
    skillRules: rulesByTag.get(row.id) ?? [],
    launcherSync: row.launcher_sync === 1,
  }));
}

/** Tags (capabilities) one character holds, in name order. */
export function listTagsForCharacter(characterId: number): OrgRef[] {
  return getDb()
    .prepare(
      `SELECT t.id, t.name, t.color FROM tags t
       JOIN character_tags ct ON ct.tag_id = t.id
       WHERE ct.character_id = ? ORDER BY t.name`,
    )
    .all(characterId) as TagRow[];
}

/** Tags per character, each list in name order, in one query (for the group page's member rows). */
export function listTagsByCharacter(): Map<number, OrgRef[]> {
  const rows = getDb()
    .prepare(
      `SELECT ct.character_id, t.id, t.name, t.color FROM tags t
       JOIN character_tags ct ON ct.tag_id = t.id
       ORDER BY ct.character_id, t.name`,
    )
    .all() as Array<TagRow & { character_id: number }>;
  const map = new Map<number, OrgRef[]>();
  for (const r of rows) {
    const list = map.get(r.character_id) ?? [];
    list.push({ id: r.id, name: r.name, color: r.color });
    map.set(r.character_id, list);
  }
  return map;
}

export function createTag(name: string, color: string | null = null): Tag {
  const info = getDb().prepare('INSERT INTO tags (name, color) VALUES (?, ?)').run(name, color);
  return {
    id: Number(info.lastInsertRowid),
    name,
    color,
    characterIds: [],
    skillRules: [],
    launcherSync: false,
  };
}

export function renameTag(id: number, name: string): void {
  getDb().prepare('UPDATE tags SET name = ? WHERE id = ?').run(name, id);
}

export function setTagColor(id: number, color: string | null): void {
  getDb().prepare('UPDATE tags SET color = ? WHERE id = ?').run(color, id);
}

/** Whether this tag gets a launch group in the EVE launcher (see services/launcherSync.ts). */
export function setTagLauncherSync(id: number, enabled: boolean): void {
  getDb().prepare('UPDATE tags SET launcher_sync = ? WHERE id = ?').run(enabled ? 1 : 0, id);
}

export function removeTag(id: number): void {
  getDb().prepare('DELETE FROM tags WHERE id = ?').run(id);
}

const INSERT_MEMBER = 'INSERT OR IGNORE INTO character_tags (tag_id, character_id) VALUES (?, ?)';
const DELETE_MEMBER = 'DELETE FROM character_tags WHERE tag_id = ? AND character_id = ?';
/** Ticking a tag on by hand withdraws any earlier "not this one" against its rules. */
const DELETE_OPT_OUT = 'DELETE FROM tag_rule_opt_outs WHERE tag_id = ? AND character_id = ?';
/**
 * Unticking a rule-driven tag by hand is remembered, so the next sync does not
 * put it straight back. Only recorded while the tag has rules: an opt-out on a
 * hand-assigned tag would silently exempt the character from rules added later.
 */
const INSERT_OPT_OUT = `INSERT OR IGNORE INTO tag_rule_opt_outs (tag_id, character_id)
  SELECT ?, ? WHERE EXISTS (SELECT 1 FROM tag_skill_rules WHERE tag_id = ?)`;

export function addTagToCharacter(tagId: number, characterId: number): void {
  addTagToCharacters(tagId, [characterId]);
}

/**
 * Attach one tag to many characters in a single transaction — the bulk
 * "everyone in this fit/plan section can do X" assignment. Already-tagged
 * characters are ignored, so re-applying is a no-op.
 */
export function addTagToCharacters(tagId: number, characterIds: number[]): void {
  const db = getDb();
  const insert = db.prepare(INSERT_MEMBER);
  const clearOptOut = db.prepare(DELETE_OPT_OUT);
  db.transaction((ids: number[]) => {
    for (const characterId of ids) {
      insert.run(tagId, characterId);
      clearOptOut.run(tagId, characterId);
    }
  })(characterIds);
}

/** Detach one tag from many characters in a single transaction. */
export function removeTagFromCharacters(tagId: number, characterIds: number[]): void {
  const db = getDb();
  const del = db.prepare(DELETE_MEMBER);
  const optOut = db.prepare(INSERT_OPT_OUT);
  db.transaction((ids: number[]) => {
    for (const characterId of ids) {
      // Only a character that actually held the tag opts out; an id that holds
      // nothing (or does not exist) leaves no trace.
      if (del.run(tagId, characterId).changes > 0) optOut.run(tagId, characterId, tagId);
    }
  })(characterIds);
}

export function removeTagFromCharacter(tagId: number, characterId: number): void {
  removeTagFromCharacters(tagId, [characterId]);
}

/**
 * Replace a tag's auto-assign rules (an empty list turns auto-assign off), then
 * apply them across the roster at once. Returns how many characters gained the
 * tag. Characters already tagged keep it whatever the new rules say: rules only
 * ever add.
 */
export function setTagSkillRules(tagId: number, rules: TagSkillRule[]): number {
  const db = getDb();
  const del = db.prepare('DELETE FROM tag_skill_rules WHERE tag_id = ?');
  const ins = db.prepare(
    'INSERT OR REPLACE INTO tag_skill_rules (tag_id, skill_type_id, min_level) VALUES (?, ?, ?)',
  );
  db.transaction(() => {
    del.run(tagId);
    for (const r of rules) {
      if (!Number.isInteger(r.skillTypeId) || !Number.isInteger(r.minLevel) || r.minLevel < 1 || r.minLevel > 5) {
        throw new Error(`Invalid skill rule: skill ${r.skillTypeId} at level ${r.minLevel}`);
      }
      ins.run(tagId, r.skillTypeId, r.minLevel);
    }
  })();
  return applyTagSkillRules();
}

/**
 * Tag every character that meets all of a tag's skill rules (trained level, the
 * same measure fit analysis uses), skipping characters the user untagged by
 * hand. Pass a character id to check just that one — the per-sync path — or
 * nothing for the whole roster. Returns how many tags were newly attached.
 *
 * One statement either way: a character matches a tag when the number of its
 * skills meeting that tag's rules equals the number of rules the tag has.
 */
export function applyTagSkillRules(characterId?: number): number {
  const filter = characterId === undefined ? '' : 'AND cs.character_id = @characterId';
  const info = getDb()
    .prepare(
      `INSERT OR IGNORE INTO character_tags (tag_id, character_id)
       SELECT r.tag_id, cs.character_id
       FROM tag_skill_rules r
       JOIN character_skills cs
         ON cs.skill_type_id = r.skill_type_id AND cs.trained_level >= r.min_level
       WHERE NOT EXISTS (
         SELECT 1 FROM tag_rule_opt_outs o
         WHERE o.tag_id = r.tag_id AND o.character_id = cs.character_id
       ) ${filter}
       GROUP BY r.tag_id, cs.character_id
       HAVING COUNT(*) = (SELECT COUNT(*) FROM tag_skill_rules r2 WHERE r2.tag_id = r.tag_id)`,
    )
    .run(characterId === undefined ? {} : { characterId });
  return info.changes;
}
