import { useEffect, useMemo, useState } from 'react';
import type { RosterEntry, Tag, TagSkillRule } from '@shared/types';
import { romanLevel } from '../lib/format';
import { errorMessage, mco } from '../lib/ipc';
import { useMcoData } from '../lib/useMcoData';

/** A trainable skill as the rule editor offers it. */
interface SkillOption {
  skillTypeId: number;
  name: string;
}

const LEVELS = [1, 2, 3, 4, 5];

function skillLabel(skillTypeId: number, skillNames: Map<number, string>): string {
  return skillNames.get(skillTypeId) ?? `Skill ${skillTypeId}`;
}

/** "Cynosural Field Theory V, Recon Ships IV" — a tag's rules on one line. */
function describeRules(rules: TagSkillRule[], skillNames: Map<number, string>): string {
  return rules
    .map((r) => `${skillLabel(r.skillTypeId, skillNames)} ${romanLevel(r.minLevel)}`)
    .join(', ');
}

/** Same rules, ignoring order — drives the editor's "nothing to save" state. */
function sameRules(a: TagSkillRule[], b: TagSkillRule[]): boolean {
  if (a.length !== b.length) return false;
  const levels = new Map(a.map((r) => [r.skillTypeId, r.minLevel]));
  return b.every((r) => levels.get(r.skillTypeId) === r.minLevel);
}

/**
 * Dialog for the skills that hand a tag out automatically. Every rule must be
 * met (trained level), and saving applies them to the whole roster at once;
 * after that they are re-checked whenever a character syncs. A dialog rather
 * than inline on the card so the tag grid keeps one row height however many
 * skills a tag has. It stays open after saving to report how many characters
 * the rules tagged.
 */
function TagRuleEditor({
  tag,
  skills,
  skillNames,
  busy,
  onSave,
  onClose,
}: {
  tag: Tag;
  skills: SkillOption[];
  skillNames: Map<number, string>;
  busy: boolean;
  /** Resolves to how many characters the new rules tagged, or null when saving failed. */
  onSave: (rules: TagSkillRule[]) => Promise<number | null>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<TagSkillRule[]>(tag.skillRules);
  const [skillText, setSkillText] = useState('');
  const [level, setLevel] = useState(5);
  const [note, setNote] = useState<string | null>(null);
  const dirty = !sameRules(draft, tag.skillRules);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // A save result describes the draft it saved; editing again makes it stale.
  useEffect(() => setNote(null), [draft]);

  function save(): void {
    const rules = draft;
    void onSave(rules).then((added) => {
      setNote(
        added === null
          ? 'Saving failed — the error is shown on the Tags page.'
          : rules.length === 0
            ? 'Skill rules removed; existing tags were kept.'
            : `Rules saved: ${added} character(s) newly tagged.`,
      );
    });
  }

  const byName = useMemo(
    () => new Map(skills.map((s) => [s.name.toLowerCase(), s.skillTypeId])),
    [skills],
  );
  const listId = `tag-rule-skills-${tag.id}`;
  const pickedId = byName.get(skillText.trim().toLowerCase());

  function addRule(): void {
    if (pickedId === undefined) return;
    setDraft((prev) => [
      ...prev.filter((r) => r.skillTypeId !== pickedId),
      { skillTypeId: pickedId, minLevel: level },
    ]);
    setSkillText('');
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal tag-rules"
        role="dialog"
        aria-modal="true"
        aria-label={`Skill rules for ${tag.name}`}
        data-testid={`tag-rules-${tag.id}`}
      >
        <div className="bucket-head">
          <h3>Skill rules · {tag.name}</h3>
          <button type="button" className="ghost btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="muted">
          Characters with <em>all</em> of these skills at (at least) the level shown get this tag:
          now, and after every sync from then on, new characters included. Rules only add the tag;
          untick a character by hand and it stays off.
        </p>
        {draft.length === 0 ? (
          <p className="muted">No rules. This tag is assigned by hand only.</p>
        ) : (
          <ul className="tag-rules__list modal__body">
            {draft.map((rule) => (
              <li key={rule.skillTypeId}>
                <span>{skillLabel(rule.skillTypeId, skillNames)}</span>
                <select
                  value={rule.minLevel}
                  disabled={busy}
                  onChange={(e) => {
                    const minLevel = Number(e.target.value);
                    setDraft((prev) =>
                      prev.map((r) => (r.skillTypeId === rule.skillTypeId ? { ...r, minLevel } : r)),
                    );
                  }}
                  aria-label="Minimum level"
                >
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {romanLevel(l)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="ghost btn-sm"
                  disabled={busy}
                  onClick={() => setDraft((prev) => prev.filter((r) => r !== rule))}
                  aria-label="Remove rule"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="toolbar__actions">
          <input
            list={listId}
            value={skillText}
            placeholder={
              skills.length > 0 ? 'Skill (e.g. Cynosural Field Theory)' : 'Import the SDE to pick skills'
            }
            disabled={busy || skills.length === 0}
            onChange={(e) => setSkillText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addRule();
            }}
            data-testid={`tag-rule-skill-${tag.id}`}
          />
          <datalist id={listId}>
            {skills.map((s) => (
              <option key={s.skillTypeId} value={s.name} />
            ))}
          </datalist>
          <select
            value={level}
            disabled={busy}
            onChange={(e) => setLevel(Number(e.target.value))}
            aria-label="Level for new rule"
          >
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {romanLevel(l)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="ghost btn-sm"
            disabled={busy || pickedId === undefined}
            onClick={addRule}
            data-testid={`tag-rule-add-${tag.id}`}
          >
            Add skill
          </button>
        </div>
        <div className="toolbar__actions">
          <button
            type="button"
            className="btn-sm"
            disabled={busy || !dirty}
            onClick={save}
            data-testid={`tag-rule-save-${tag.id}`}
          >
            Save rules
          </button>
          <button type="button" className="ghost btn-sm" disabled={busy} onClick={onClose}>
            {dirty ? 'Cancel' : 'Close'}
          </button>
          {note && (
            <span className="muted" data-testid={`tag-rules-note-${tag.id}`}>
              {note}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function TagCard({
  tag,
  roster,
  skills,
  skillNames,
  busy,
  launcher,
  onRename,
  onSetColor,
  onRemove,
  onToggleMember,
  onSetLauncherSync,
  onSaveRules,
}: {
  tag: Tag;
  roster: RosterEntry[];
  skills: SkillOption[];
  skillNames: Map<number, string>;
  busy: boolean;
  /** Launcher sync as a whole; null hides the option (unsupported here, or not known yet). */
  launcher: { enabled: boolean } | null;
  onRename: (name: string) => void;
  onSetColor: (color: string | null) => void;
  onRemove: () => void;
  onToggleMember: (characterId: number, member: boolean) => void;
  onSetLauncherSync: (enabled: boolean) => void;
  /** Resolves to how many characters the new rules tagged, or null when saving failed. */
  onSaveRules: (rules: TagSkillRule[]) => Promise<number | null>;
}) {
  const [name, setName] = useState(tag.name);
  const [editing, setEditing] = useState(false);
  const [editingRules, setEditingRules] = useState(false);
  const [search, setSearch] = useState('');
  const auto = tag.skillRules.length > 0;

  useEffect(() => {
    setName(tag.name);
  }, [tag.name]);

  const members = useMemo(() => new Set(tag.characterIds), [tag.characterIds]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return roster;
    return roster.filter((e) => e.character.name.toLowerCase().includes(needle));
  }, [roster, search]);

  function commit(): void {
    const trimmed = name.trim();
    if (trimmed && trimmed !== tag.name) onRename(trimmed);
    else setName(tag.name);
  }

  return (
    <div className="card" data-testid={`tag-row-${tag.id}`}>
      <div className="toolbar">
        <input
          type="color"
          className="color-swatch"
          value={tag.color ?? '#2f81f7'}
          disabled={busy}
          onChange={(e) => onSetColor(e.target.value)}
          aria-label="Tag color"
          data-testid={`tag-color-${tag.id}`}
        />
        <input
          className="account-name"
          value={name}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          data-testid={`tag-name-${tag.id}`}
        />
        <div className="toolbar__actions">
          <span className="stat-chip">
            <strong>{tag.characterIds.length}</strong> characters
          </span>
          <button
            type="button"
            className="ghost btn-sm"
            onClick={() => setEditing((prev) => !prev)}
            data-testid={`edit-tag-members-${tag.id}`}
          >
            {editing ? 'Done' : 'Assign'}
          </button>
          <button
            type="button"
            className="ghost btn-sm"
            onClick={() => setEditingRules(true)}
            data-testid={`edit-tag-rules-${tag.id}`}
          >
            Skill rules
          </button>
          <button type="button" className="danger btn-sm" disabled={busy} onClick={onRemove}>
            Delete
          </button>
        </div>
      </div>

      {/* One fixed line whatever the rules are, so every card in the grid
          lines up; the skills themselves are a hover (or the dialog) away. */}
      <p
        className="muted tag-auto"
        title={auto ? describeRules(tag.skillRules, skillNames) : 'Assigned by hand only'}
        data-testid={`tag-rules-summary-${tag.id}`}
      >
        Auto: {auto ? 'Yes' : 'No'}
      </p>

      {launcher && (
        <label
          className="muted tag-auto"
          title={
            launcher.enabled
              ? 'Keep a launch group for this tag in the EVE launcher. Unticking removes that group.'
              : 'Takes effect once launcher sync is turned on in Settings → EVE launcher groups.'
          }
        >
          <input
            type="checkbox"
            checked={tag.launcherSync}
            disabled={busy}
            onChange={(e) => onSetLauncherSync(e.target.checked)}
            data-testid={`tag-launcher-sync-${tag.id}`}
          />{' '}
          Sync to launch group
          {tag.launcherSync && !launcher.enabled && ' (sync is off in Settings)'}
        </label>
      )}

      {editingRules && (
        <TagRuleEditor
          tag={tag}
          skills={skills}
          skillNames={skillNames}
          busy={busy}
          onClose={() => setEditingRules(false)}
          onSave={onSaveRules}
        />
      )}

      {editing && (
        <>
          <div className="filter-bar">
            <input
              type="search"
              placeholder="Search characters…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid={`tag-member-search-${tag.id}`}
            />
            <span className="filter-bar__count">
              {tag.characterIds.length} of {roster.length} have it
            </span>
          </div>
          <div className="member-checklist">
            {visible.map((entry) => {
              const checked = members.has(entry.character.id);
              return (
                <label key={entry.character.id} className="member-check">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={busy}
                    onChange={(e) => onToggleMember(entry.character.id, e.target.checked)}
                    data-testid={`tag-member-check-${tag.id}-${entry.character.id}`}
                  />
                  {entry.character.name}
                </label>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

export default function Tags() {
  const [newTag, setNewTag] = useState('');
  const [busy, setBusy] = useState(false);

  // Re-read on characters:changed so tags a sync auto-assigned show up live.
  const { data, error, reload, setError } = useMcoData(
    async () => {
      const [tags, roster, catalog] = await Promise.all([
        mco.tags.list(),
        mco.characters.roster(),
        mco.plans.skillCatalog(),
      ]);
      return { tags, roster, catalog };
    },
    { onCharactersChanged: ['sync'] },
  );
  const { tags = [], roster = [], catalog = [] } = data ?? {};

  // Separate from the page's data: finding out can take a moment, and tags should not wait for it.
  const { data: launcherStatus } = useMcoData(() => mco.launcher.status());
  const launcher = launcherStatus?.supported ? { enabled: launcherStatus.enabled } : null;

  const skillNames = useMemo(
    () => new Map(catalog.map((s) => [s.skillTypeId, s.name])),
    [catalog],
  );
  const skills = useMemo<SkillOption[]>(
    () =>
      catalog
        .filter((s) => s.published)
        .map((s) => ({ skillTypeId: s.skillTypeId, name: s.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [catalog],
  );

  async function run(action: () => Promise<unknown>): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await action();
      await reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function createTag(): Promise<void> {
    const name = newTag.trim();
    if (!name) return;
    setNewTag('');
    await run(() => mco.tags.create(name));
  }

  async function removeTag(tag: Tag): Promise<void> {
    const count = tag.characterIds.length;
    if (
      count > 0 &&
      !(await mco.system.confirm(
        `"${tag.name}" is on ${count} character(s) and any group roles using it. Delete the tag?`,
        'Delete',
      ))
    ) {
      return;
    }
    void run(() => mco.tags.remove(tag.id));
  }

  async function saveRules(tagId: number, rules: TagSkillRule[]): Promise<number | null> {
    let added: number | null = null;
    await run(async () => {
      added = await mco.tags.setSkillRules(tagId, rules);
    });
    return added;
  }

  function toggleMember(tagId: number, characterId: number, member: boolean): void {
    void run(() =>
      member
        ? mco.tags.addMember(tagId, characterId)
        : mco.tags.removeMember(tagId, characterId),
    );
  }

  return (
    <section className="page">
      <div className="toolbar">
        <h2>Tags ({tags.length})</h2>
      </div>

      <div className="card">
        <h3>Add tag</h3>
        <p className="muted">
          A tag is a capability — what a character <em>can do</em> (e.g. "Cyno", "Hyper HIC",
          "Fax", "Command Boost"). Tags stay with the character across every group. Give a tag
          skill rules and every character with those skills is tagged automatically, including
          characters added later.
        </p>
        <div className="toolbar__actions">
          <input
            value={newTag}
            placeholder="Capability (e.g. Cyno)"
            disabled={busy}
            onChange={(e) => setNewTag(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void createTag();
            }}
            data-testid="new-tag-input"
          />
          <button type="button" disabled={busy} onClick={() => void createTag()} data-testid="add-tag">
            Add
          </button>
        </div>
      </div>

      {error && <div className="error-box" data-testid="tags-error">{error}</div>}

      {tags.length === 0 ? (
        <div className="empty-state">
          <h3>No tags yet</h3>
          <p>
            Create a capability tag above (e.g. "Cyno", "Fax", "Command Boost"), then tick the
            characters able to do it. Within a group you can then assign these as roles.
          </p>
        </div>
      ) : (
        <div className="detail-grid" data-testid="tags-list">
          {tags.map((tag) => (
            <TagCard
              key={tag.id}
              tag={tag}
              roster={roster}
              skills={skills}
              skillNames={skillNames}
              busy={busy}
              launcher={launcher}
              onRename={(name) => void run(() => mco.tags.rename(tag.id, name))}
              onSetColor={(color) => void run(() => mco.tags.setColor(tag.id, color))}
              onRemove={() => void removeTag(tag)}
              onToggleMember={(characterId, member) => toggleMember(tag.id, characterId, member)}
              onSetLauncherSync={(enabled) =>
                void run(() => mco.tags.setLauncherSync(tag.id, enabled))
              }
              onSaveRules={(rules) => saveRules(tag.id, rules)}
            />
          ))}
        </div>
      )}
    </section>
  );
}
