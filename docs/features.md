# Features

Sidebar navigation and Settings section headers use inline SVG icons
(`components/icons.tsx`) with path data from free icon sets — Feather (MIT),
Lucide (ISC), and the Simple Icons GitHub mark (CC0) — inlined so the strict CSP
needs no external hosts and no icon dependency is added.

One section per page (sidebar order), then the activity indicator, notifications,
Settings and the shared skill-analysis engine. Renderer pages live in `src/renderer/src/pages/`; the services that feed
them in `src/main/services/`.

## Dashboard (`/`, `pages/Dashboard.tsx`)

The landing page: a tile row of army-wide stats plus a packed-circles chart of
every character sized by SP, assembled by `buildDashboardSummary()`
(`services/dashboardService.ts`).

- **Tiles**: ESI Status (Tranquility online/offline + player count from the public
  `/status/` endpoint, alongside MCO's own ESI-call health read straight off
  `esi/rate-limiter.ts`'s backoff state); Characters online (scope-gated,
  `esi-location.read_online.v1` — see below); Characters registered; Total SP;
  Income this month — everything earned: NPC bounty prizes + ESS reserve payouts,
  mission/incursion rewards, and CONCORD reward payouts, kept as separate
  sub-totals so the combined tile can still show the breakdown. Donations are *not*
  income (ISK handed over is a transfer, and it has its own Wallet card). The by-day
  chart and every other wallet category live on the **Wallet** page.
  Headline numbers count up (`lib/useCountUp.ts`) and tiles stagger in on load.
- **Characters by total SP** (`components/charts/CharacterSpChart.tsx`): an amCharts
  5 single-level packed-circles chart (`Pack`, the d3 circle-packing layout), one
  circle per character sized by total SP — biggest circle = most SP, packed toward
  the centre (`sort: 'descending'`). Pack is deterministic and always fits the
  container, unlike the ForceDirected physics graph it replaced (which sized nodes
  inconsistently and pushed them off-screen). Each circle is filled with the
  character portrait: an `am5.Picture` on the node clipped by a circle mask, sized
  reactively to the circle's packed radius (`circle.on('radius', …)`). Labels are
  portrait-only, with the name + SP shown on hover; **clicking a circle opens that
  character's sheet.** Built on the reusable `components/charts/useAmChart.ts`
  wrapper (root lifecycle, Animated theme, palette from the active theme's CSS
  variables). *Demo-safe*: in demo mode the portrait URL is null and circles fall
  back to the chart's color set, so real portraits never leak (mirrors
  `CharacterAvatar`). Empty roster shows the standard empty state instead.
- **Motion**: all dashboard animation draws from the shared `--anim-*` tokens in
  `styles.css`; the OS reduced-motion preference disables CSS animation globally
  and JS-driven motion (count-ups, chart entrance) via
  `prefersReducedMotion()` in `renderer/lib/motion.ts`.
- **Characters online** requires the `esi-location.read_online.v1` scope added
  alongside every other Dashboard-driving scope; characters added before this scope
  existed count toward `missingScopeCount` until re-authorized (same one-time re-login
  pattern used for every prior scope addition — see [esi.md](esi.md#changing-scopes)).

## Roster (`/roster`, `pages/Roster.tsx`)

The home table: every character with account, capability tags, last-known location and
ship, currently-training skill, time left, queue left, jump fatigue, jump-clone
availability (ready vs. cooldown countdown), total SP, wallet balance, and last sync.
Built by `buildRoster()` (`services/characterSync.ts`).

- **Filters**: free-text search (name / account / training skill / system / ship / tag),
  account (incl. "unassigned"), training vs. idle, and tag. The search box reuses the
  characterId → tag-names lookup the Tags column sorts by, so a tag needle matches
  across tags where the dropdown narrows to exactly one.
- **Sorting**: every column, with sensible empty-value grouping (unassigned/untagged/
  never-synced always sink to the bottom regardless of direction). Pure logic in
  `lib/rosterView.ts`.
- **Column picker** (`ColumnPicker`): all columns except Character are toggleable;
  visibility persists in `localStorage` (`mco.roster.columns`), merged over defaults so
  newly added columns default to visible.
- **Skill plan columns**: every plan whose *On roster* box is ticked (Plans table or plan
  detail toolbar) adds a column after the built-in ones — a red→green bar and the share
  held, "Complete" once done, the remaining cost (in that plan's chosen cost system) on
  hover. Sortable like any column, opening most-complete-first. Loaded by
  `plans.rosterProgress` (`listRosterPlanProgress`), one roster-wide analysis per flagged
  plan; the column picker doesn't list them — the plan's own box is the switch.
- **Context menu** (`components/CharacterContextMenu.tsx`, via
  `useCharacterContextMenu`): right-click a character to assign/remove
  capability tags and add/remove group memberships in place.
- **Selection and bulk actions.** Every row has a checkbox; shift-click selects (or
  clears) the range from the last row clicked, and the header box selects everything
  on screen — so "filter, select all shown, apply" is the usual route. While anything
  is selected a bulk bar sits above the table: assign an account, add/remove a tag or
  a group (`components/BulkMembershipMenu.tsx`, which shows how many of the selection
  already hold each one), **Sync selected**, Clear. The selection outlives filter
  changes so it can be built across several searches; the bar counts what the filters
  hide, and actions apply to all of it. Each action is one batch channel —
  `characters.assignAccounts`, `tags.addMembers`/`removeMembers`,
  `groups.addMembers`/`removeMembers`, `characters.syncMany` — so one transaction and
  one reload, however many rows. The click rules are pure (`lib/rosterSelection.ts`,
  unit-tested). Removing characters is deliberately not a bulk action.
- **Add character** launches the SSO login flow (see [esi.md](esi.md#login-flow--oauth2-authorization-code--pkce-authesi-oauthts)).
  While it waits on the browser the toolbar shows a **Cancel** button, which frees the
  callback port at once instead of at the five-minute timeout.
- **Add several…** is the same flow in a loop, for onboarding a roster: each finished
  sign-in opens the next SSO page straight away, with that character's first sync left
  to finish in the background (`characters.add(deferSync)`; the roster refreshes when
  it lands). The toolbar counts the characters added and offers **Done**, which cancels
  the sign-in then waiting. EVE SSO still asks for one consent per character — this
  removes the trip back to MCO between them, not the consent.
- Per-row Sync / Sync all / Remove.
- Summary chips: total characters, training, idle, combined SP.
- Training status is *derived*, not stored: the head of the *pending* queue
  (`skills/queue.ts` — see [esi.md](esi.md#finished-skill-queue-entries)) with a future
  finish date.
- **Time left** is the current skill; **Queue left** is the whole queue running dry (the
  last entry's finish date). A queue with skills but no dates is paused — EVE clears queue
  dates while training is paused — so it shows "Paused" and sorts with the empty ones.

## Character detail (`/character/:id`, `pages/CharacterDetail.tsx`)

The single-character sheet, assembled by `services/characterDetail.ts`:

- From DB: total SP, pending skill queue (SDE-resolved names; finished entries
  trimmed, so the count matches the in-game queue), wallet balance, jump
  fatigue, neural attributes (the five stats, bonus remaps, yearly-remap
  availability), jump clones, group memberships, capability tags, per-plan progress
  (complete / SP gap / % bar). The wallet scope postdates early tokens, so the wallet
  card classifies why a balance is absent (`EsiDataStatus`) instead of a bare empty
  state — re-authorize the character in Settings to grant the scope.
- **Skill radar** (`components/charts/SkillGroupRadarChart.tsx`): one spoke per SDE
  skill group, plotting *completion* — trained SP over what the group holds with
  every published skill at V (`SkillGroupSp`) — rather than raw SP, so the shape is
  comparable between a 5M SP alt and a 200M SP main. The tooltip carries the SP
  behind the percentage.
- Toolbar **status squares** (Fatigue / Jump Clone / Training): traffic-light
  red/green pills answering "can this character act right now" — a deliberate
  exception to the in-game color convention used elsewhere. Training is green when
  this character trains, grey Idle when an account sibling holds the training slot,
  and red when an Omega account (the `is_omega` checkbox on Accounts) is training
  nobody.
- Location, ship and active implants also come **from the DB**, not live ESI: the
  `character_location` and `character_implants` rows that sync writes and live
  tracking refreshes every 20 s for online characters. Hovering Location or Active
  ship shows when they were stored (`locationUpdatedAt`). The page used to fetch
  these on open, which put authed requests — and often a token refresh — behind
  whatever a sweep or the presence check had queued in the rate limiter, so a first
  open could take tens of seconds. Opening a character now makes no ESI request
  at all, apart from the name of a station never looked up before (see
  `esiGetImmutable` in [esi.md](esi.md)).

## Accounts (`/accounts`, `pages/Accounts.tsx`)

CRUD for account buckets and character→account assignment. Accounts are manual: ESI
never reveals which account a character belongs to. Assignment answers "which account
is training what" — one character per account can train at a time, so an account whose
characters are all idle is wasting training time. Each account has a user-maintained
**Omega checkbox** (ESI can't reveal Omega status either); it drives the red idle
warning on the character sheet's Training status square.

The table's **Training** column answers that question per account
(`lib/accountsView.ts`, pure): "Training" (green, with `×n` when MCT has more than
one going), a neutral "Idle" chip, "—" for a bucket with no characters yet, and an
amber **"Nobody training"** for an Omega account whose characters are all idle. Those
accounts are also named in a `warn-box` above the table, and warn through the
notification bell — see the `omega-idle` kind under Notifications.

## Groups (`/groups`, `pages/Groups.tsx`)

CRUD for user-defined organizational groups + membership management. A character can be
in zero or many groups. Groups say where a character *belongs* ("WH defense"), never
what it can do — that's tags.

## Group page (`/groups/:id`, `pages/GroupDetail.tsx`)

The per-group status board, assembled by `services/groupService.ts`
(`buildGroupDetail`). One dense card per member: portrait, name, account, location,
ship, medical-clone location, total SP, training status (current skill + time left),
skill-queue summary (entries queued + when the queue ends; paused/finished called
out), and capability tag chips.

A group can be given a **priority fit** and/or **priority skill plan** — the thing
every member of this group should be working toward. When set, each member card grows
a progress bar per objective (same red→green bar as the character sheet's plan card):
% trained, SP left, "Can fly"/"Complete" when done. Progress is computed in one
analysis pass per objective (`fitObjectiveStatus` / `planObjectiveStatus`), using a
phantom zero-SP character to get the objective's from-zero SP cost. Deleting a fit or
plan clears the reference (`ON DELETE SET NULL`).

A group can also be given a **home station**: a type-ahead search over the imported
`structures` table (`structures:search` → `searchStructures`) assigns the structure
every member's **medical clone** should be at (`home_station_id`/`home_station_name`,
name denormalized so display survives later ACL loss). Any member whose medical clone
is verifiably elsewhere gets a red halo around its card and its "Med clone" line turns
red (`medicalCloneMismatch` in `renderer/lib/groupView.ts`). Only the medical clone is
compared — where the character currently sits is irrelevant — and a member with no
home station set or no clone data synced is never flagged (missing data is not an
alarm). NPC stations aren't searchable yet (no local station table); a medical clone
in an NPC station still flags correctly because the location ids differ.

### Pod locations (implant whitelist)

A group can carry a whitelist of solar systems (`group_pod_systems`, picked via a
type-ahead over SDE systems, `systems:search` → `searchSystemsByName`) where members'
**pods carrying implants** are allowed to sit — e.g. "all implanted pods live in Jita
or Amarr". The group page lists every offending pod so it can be moved: the **active
body** (checked against the character's current system) and every **jump clone** with
at least one implant (station systems via public ESI, structure systems via the
`structures` table). The pure check lives in `src/main/clones/podWhitelist.ts`
(`flagPodsOutsideWhitelist`). Missing data is not an alarm: an active pod whose
location never synced isn't flagged, and a jump clone in an *unresolved* structure is
listed with a muted "unresolved" system rather than a red one (it can't be verified —
it could be anywhere). An empty whitelist disables the check.

The section is collapsible (chevron in the header; persisted per group in
localStorage, `loadPodSectionCollapsed` in `renderer/lib/groupView.ts` — the "N to
move" chip stays visible while collapsed) and splits its pods over two tabs.
**To move** lists the flagged pods; right-clicking a row offers **Ignore**, which
exempts that pod from the check (`group_pod_ignores`, per group; the active pod is
stored as clone id 0). **Ignored** lists every exemption — including pods that are
now compliant or whose clone no longer exists ("no longer exists") — with an
Un-ignore button to lift it. Ignores are keyed by ESI jump-clone id, so jumping into
an ignored clone retires the exemption naturally (the id disappears).

## Tags (`/tags`, `pages/Tags.tsx`)

CRUD for capability tags ("Is able to Cyno") + assignment. Names are unique
(case-insensitive); tags carry an optional color used by chips throughout the UI.
Tags are character-level and group-independent by design — see the Organization model
in [CLAUDE.md](../CLAUDE.md#organization-model).

**Skill rules (auto-assign).** A tag's "Skill rules" button opens a dialog that
lists and edits a set of skill
requirements (skill + minimum level; *all* must be met, checked against the trained
level the same way fit analysis checks it). Saving applies them to the whole roster
at once (`tags.setSkillRules`, which returns how many characters were newly tagged).
After that, `syncCharacter` re-checks the rules for each character it syncs
(`applyTagSkillRules(characterId)`), so a newly added character is tagged on its
first sync and a character that finishes training is tagged on the next hourly sweep.
Rules only ever add the tag. Unticking a rule-matched character by hand records an
opt-out (`tag_rule_opt_outs`) so the next sync doesn't put it back; ticking it again
clears the opt-out. Removing every rule turns auto-assign off and keeps the tags
already handed out. The card itself only says **Auto: Yes / No** (the skills are its
tooltip), so every tag card stays the same height however many rules it has; the
dialog stays open after saving to report how many characters were newly tagged.

### Launcher groups

Opt-in twice, both off by default: the sync as a whole in Settings, and each tag with
**Sync to launch group** on its card (`tags.launcher_sync`; the checkbox is hidden off
Windows). `services/launcherSync.ts` mirrors the picked tags into launch groups in the
EVE launcher (`%APPDATA%\EVE Online\state.json`):

- **The file holds logins.** The launcher encrypts it with Electron `safeStorage`, and it
  contains every account's sign-in tokens beside the groups. `launcher/stateCrypto.ts`
  unlocks it with Windows DPAPI for the length of one sync. Never log, cache or quote any
  of its contents, and send no part of it anywhere.
- **Only while the launcher is closed.** A running launcher keeps this state in memory and
  would overwrite the change. A 10-second poll compares a hash of the tags and the file's
  timestamp with the last sync, so any tag change (by hand, by skill rule, rename, delete)
  is picked up without the tag code knowing about the launcher.
- **Only characters already in the launcher**, one per account per group (a launcher
  limit). When a tag covers several on one account, the one already in the group stays,
  otherwise the first in the launcher's order; Settings shows how many were left out.
- **Only MCO's groups.** They carry the id `mco-tag-<tagId>`; anything else is untouched,
  even with the same name. A tag with nobody to place has no group. Unticking a tag
  removes its group at the next sync; turning the whole sync off leaves the groups in the
  launcher.
- **Safety.** The new file is decrypted again before it replaces the old one (temp file +
  rename), the last three originals are kept beside it as `state.json.mco-<time>.bak`, and
  an unfamiliar format (`LauncherFormatError`) stops the sync without writing.
- **Dev database**: no automatic sync, only "Sync now", so a stale copy cannot fight the
  real profile over the launcher's groups.

The format was read from launcher 1.17.14 and is not documented by CCP, so a launcher
update can break it.

## Location (`/location`, `pages/Location.tsx`)

Where everyone is: system (with security color-coded high/low/null), region,
docked/undocked, ship, and data age. Fed by `buildLocationBoard()`
(`services/locationService.ts`) from the last sync's `character_location` rows —
system/region names resolve only after the SDE map import. Docked characters also
show *where*: NPC station names via public ESI, player-owned citadel names from the
`structures` table (see below); the search box matches them.

Characters **online** right now (per the live tracker below) carry a green dot, and
the stats strip counts them. Their rows are refreshed every ~20 s rather than on the
hourly sweep — see [architecture.md](architecture.md#live-tracking-serviceslivetrackingts).

The group, **tag** and **Online only** filters narrow the page, which is what makes the ranking below
answer "which of my *cyno* alts", not just "which of my characters". Right-clicking a
character opens the usual tag/group menu.

Each system card has a **+ Group** button (`components/BulkGroupBar.tsx`, the group
counterpart of `BulkTagBar`) that adds everyone in the card to an existing group, or
creates a new group and fills it in one step. It acts on the card as filtered, so
"Cyno" tag + Jita card adds only the cyno alts in Jita. Each group shows how many of
the card are already members; a group that already holds all of them is disabled. It
only adds — removal stays per character (Groups page, Roster, right-click).

### Nearest to a system

Pick a target system in the filter bar ("Nearest to system…", `TargetSystemPicker`)
and the board is replaced by a ranked table: every character with a known location,
nearest first. `location:nearest` → `buildNearestBoard()`
(`services/proximityService.ts`) answers it with **one** breadth-first search outward
from the target over the stargate graph — gate distance is symmetric, so ~90
characters cost one traversal, not ninety.

Two distances, because "closest" means two things in EVE:

- **Gate jumps** — how long the character takes to *fly* there. Null (shown "—") when
  no gate route exists at all: wormhole space has no stargates, and Pochven is its own
  disconnected component.
- **Light years** — straight-line distance, the unit every capital jump range is
  quoted in: whether a capital could jump to the character *where it already sits*.
  Two systems one light year apart can be forty gates apart, which is why the metric
  select re-ranks rather than just re-sorting a secondary column.

Rows carry the ship, docked location, account and how old the location is — a nearest
cyno alt on the same account as the ship that needs the cyno cannot fly it, so the
runners-up matter.

The **Tags** column shows only the tag the filter is set to, and "—" while it is on
"All tags". At 90 characters with several capabilities each, every other chip is noise
in a column whose job is confirming "yes, this one can do the thing"; the character's
full tag list stays one hover away as the cell's tooltip.

#### Jump clones ("Jump clones" checkbox)

Ticking it measures each character's **jump clones** as well as its current position,
so a character with a clone two jumps out ranks above one that has to fly thirty.
Opt-in because it costs work the plain ranking doesn't: ESI gives a clone a station or
structure id, never a system, so NPC stations resolve through public
`/universe/stations` (ESI-cached) and player structures through the `structures`
table. Clones in a citadel MCO hasn't resolved yet are **counted, not dropped**
(`unmeasuredClones` → the "clones unresolved" chip), because an unresolved citadel
could be the nearest thing there is; running "Import structures" fixes it.

- The service returns each character's clones alongside its own distance —
  `entry.jumps` always means "from where this character is". Choosing between them is
  `bestRoute()` in `renderer/src/lib/nearestView.ts`, which picks by **the metric being
  ranked** (a clone nearer by gates is often not the one nearer in light years) and
  keeps the character in place on a tie, since a clone jump costs it its ship and its
  cooldown.
- The **Via** column names the winning clone, its system, and the clone-jump cooldown
  (`nextCloneJumpDate` from `clones/jumpCooldown.ts` — 24h less one hour per level of
  Infomorph Synchronizing), shown as the same blue `chip--fatigue` timer the Clones
  page uses. A clone that beats every other route is only an *answer* once that timer
  is up; until then it is a plan, which is why the time is on the row rather than the
  clone being hidden or silently ranked down.
- The caveat the column header states: a clone jump **arrives in a pod**. It only
  helps where a cyno ship is already stationed — MCO doesn't track assets, so it
  cannot check that for you.

### Structure (citadel) import

Player-owned Upwell structures only expose their name through the **authed**
`/universe/structures/{id}` route (`esi-universe.read_structures.v1`), and only to
characters on the structure's ACL. Both resolution paths write to the shared
`structures` table (`services/structureService.ts`); **one** character with the
scope is enough — public structures have open ACLs, so any scoped token resolves
them all.

- **Bulk import** ("Import structures" on the Location page →
  `structures:import`): fetches the full public-structure id list from the
  *unauthed* `/universe/structures` route (~900 ids), then resolves every
  unknown/stale id through a scoped character, streaming progress over
  `structures:importProgress`.
- **Sync-side**: during each character's sync, the structure ids it references
  (docked location, jump-clone locations, medical clone) are resolved — via the
  character's own token when it has the scope (it's the one most likely to be on
  a *private* structure's ACL), otherwise via any scoped character.

Resolution is throttled by `structures/refreshPolicy.ts` (weekly refresh, daily
retry after a 403) and deduped in-flight so neither path fetches the same citadel
twice. Structures nobody can access keep showing as `Structure <id>`.

## Fits (`/fits`, `/fits/:id`)

**The "how many of my characters can fly this?" feature.**

- Import: paste EFT text (`[Hull, Fit name]` + module lines). Parsed by
  `fits/eft.ts` — handles charges (`Module, Charge`), quantity lines (`Item xN`),
  empty-slot placeholders, and `/OFFLINE` suffixes. The raw text is stored; analysis
  re-parses on demand.
- Analysis (`services/fitService.ts` → `fits/analyze.ts`): resolves every item name
  via the SDE, collects skill requirements of the hull + fitted modules/charges +
  drones (`xN` items count only if their SDE category is Drone, Charge or Module —
  spare mining crystals, ammo and cargo modules count; inert cargo like ore is
  listed but not counted), expands the full prerequisite closure, then per
  character reports:
  - `canFly` — meets every *direct* requirement at the required level;
  - `spGap` — total missing SP including untrained prerequisites;
  - `lsiGap` — whole Large Skill Injectors to cover the gap, simulated sequentially
    through EVE's diminishing-returns tiers (<5m → 500k, 5–50m → 400k, 50–80m → 300k,
    ≥80m → 150k SP each; total SP = the character's summed skill SP, `fits/cost.ts`);
  - `timeGapMinutes` — attribute-based training time (SP/min = primary + secondary/2
    from the character's synced neural attributes; per-skill attributes from
    `sde_skill_attributes`). Null when attributes haven't synced or the SDE predates
    the training-attribute import — never a partial sum;
  - `missingSkills` — per-skill have/need levels and SP deltas, largest first.
- The result buckets can be measured in any of three **cost systems** — SP, Injectors
  or Time — each with its own "almost there" threshold. The selected system +
  thresholds persist per fit in localStorage (`lib/costView.ts`); characters with an
  unknown time cost bucket conservatively as "further away".
- Unresolved names (typos, unimported SDE) are surfaced, and analysis is gated on
  `hasSkillData` (returns `needsSkillData` instead of wrong numbers); the Time system
  additionally surfaces `needsSkillAttributes` with a re-import hint.
- Right-click any character in the result buckets to assign tags or group
  memberships in place (`components/useCharacterContextMenu.tsx` — same menu as the
  Roster) — e.g. import a fit, then tag/group everyone who can fly it.
- **Bulk section tagging** (`components/BulkTagBar.tsx`): the "Can fly fully" section
  header carries an **+ Assign tag** dropdown that applies one capability tag to every
  character in that section at once — the initial-setup "everyone who can fly this can
  Cyno" workflow. Pick an existing tag or create a new capability inline; each tag
  shows how many of the section already hold it (`n/total` or `✓ all`,
  `sectionTagCoverage` in `lib/tags.ts`). Assignment goes through a single-transaction
  bulk write (`tags.addMembers` → `addTagToCharacters`).

## Skill Plans (`/plans`, `/plans/:id`)

Same engine, aimed at goals instead of ships.

- Import: name + pasted plan text, one `<skill name> <level>` per line (roman I–V or
  digits 1–5; junk lines are skipped). Parser: `plans/parse.ts`. Plans can also be
  **built** rather than pasted — see the plan creator below.
- Analysis (`services/planService.ts`): resolves skills, expands prerequisites, and per
  character reports `complete` / `spGap` / `lsiGap` / `timeGapMinutes` /
  `missingSkills` — literally `analyzeFit` with `canFly` renamed (`plans/analyze.ts`).
- The same three cost systems (SP / Injectors / Time) and per-plan thresholds as fits;
  the system chosen on a plan's detail page also decides how that plan's gap reads on
  group objective bars and the character sheet (SP fallback when time is unknown).
- Each unfinished plan bar on the character sheet has a collapsed *N missing skills*
  list (have → need level, SP, prerequisites included). It's a plain `<details>`:
  closed on every load, open state not persisted.
- Per-character plan progress on the character sheet is computed by also analyzing a
  synthetic zero-skill character: its gap is the plan's total from-zero SP cost, and
  `1 - myGap/totalCost` is the progress fraction — same math both sides, no drift.
- **Which plans reach the character sheets is per plan.** Each plan carries an *On
  character sheets* toggle (the Plans table column, and the plan detail toolbar); with
  it off the plan is skipped before analysis, so it costs neither a row nor a
  prerequisite expansion on any sheet. A roster this size collects plans that only ever
  concern a few characters — one supercapital path, a retired doctrine — and a sheet
  listing all of them buries the ones being trained. The plan is untouched otherwise:
  its detail page still analyses the whole roster, and a group priority still points at
  it. New plans default to shown.
- **Which plans get a Roster column is per plan too** — the *On roster* toggle, beside
  the sheet one. It defaults **off**: each flagged plan widens the 90-row table and costs
  a roster-wide analysis on every Roster load, so a plan only lands there on request.
- Result buckets support the same right-click tag/group assignment as fits, and the
  "Plan complete" section carries the same **+ Assign tag** bulk control (`BulkTagBar`).

### Compare plans (`/plans/compare?a=&b=`, `pages/PlanCompare.tsx`)

A diff of two stored plans, reached from **Compare plans…** on the Plans page (shown
once there are two), **Compare…** on a plan's page (which fills in A), or the quick
search palette. The two plans are picked from dropdowns and held in the URL, and ⇄
swaps them.

- **Compared per skill, not per row.** Each plan is reduced to the highest level it
  needs of each skill (`requiredLevels` in `lib/planDiff.ts`), so writing order and how
  many rows a plan spends on a skill are not differences. Each skill is then *Only in
  A*, *Only in B*, *A higher*, *B higher* or *Same*.
- **Count prerequisites** (on by default, remembered in localStorage under
  `mco-plan-compare-prereqs`) raises every prerequisite to the level the plan's skills
  imply. That is the comparison of what training each plan really takes: a plan that
  writes Cruiser I and one that writes Frigate III differ on Frigate even though only
  one names it. A level that comes only from a prerequisite is dimmed and starred.
  Turn the toggle off to compare only what the two plans write.
- **SP**: each plan's total from zero, plus *B needs beyond A* and *A needs beyond B*,
  the SP a character who has finished one plan still needs for the other. The table's
  *SP B − A* column gives the same figure per skill. A skill the static data does not
  know is compared by name and left out of the SP figures, and the page says how many.
  With no skill data imported, the totals read "—".
- **Copy A → B / Copy B → A** puts on the clipboard the training queue that takes a
  character from one plan to the other: every level the target needs beyond the
  source, prerequisites included and in valid order (`planDelta`, built on the
  creator's `addRequirements`). It is plain plan text, so it pastes into EVE or into
  **Import plan**.
- Views: Differences (default) / Only in A / Only in B / Level differs / Shared / All,
  each with its count, plus a filter on skill or group name. Columns are sortable.
- Read-only and renderer-only: it loads `plans.list`, `plans.skillCatalog` and
  `plans.draft` for each side, so it needs no IPC of its own. The diff logic is pure
  and unit-tested (`tests/unit/planDiff.test.ts`).

## Plan creator (`/plans/new`, `/plans/:id/edit`, `pages/PlanCreator.tsx`)

Where a plan is written, rather than pasted in from somewhere else. Reached from
**Create plan…** on the Plans page, or **Edit** on any plan (list row or detail page).

The screen is split: the **training queue** being built on the left, **every skill in
the game** on the right, each pane scrolling its own list.

- **One row per level.** The queue is what a plan actually trains — `Gunnery I`,
  `Gunnery II`, … — not a target level per skill. A row only costs the step it adds,
  so a queue that walks a skill I→V totals exactly what holding V costs.
- **The skill browser** (right) lists every published skill (SDE category 16)
  collapsed by SDE skill group, with a filter over group and skill names. Each skill
  carries **−** and **+**: `+` queues the next level (with anything it needs first),
  `−` drops the top one. The level currently queued is shown beside each skill, and
  skills already in the plan are tinted.
- **Attributes are stated once per group.** The group header carries the
  primary/secondary pair the majority of its skills train against
  (`groupSkills` picks it, ties broken alphabetically so it never depends on row
  order); only the skills that break that pair repeat it — Heavy Assault Cruisers
  showing `Wil/Per` inside a `Per/Wil` group. The queue on the left keeps its own
  Pri/Sec columns per row.
- **Prerequisites come with the level that needs them**, transitively, ahead of it —
  so a draft is in trainable order as it is built, and levels already queued are
  never restated.
- **Magic 14** (button left of Ship Browser): a dropdown of levels I–V that adds every
  Magic 14 core skill (`MAGIC_14` in `lib/planDraft.ts`, matched by name against the
  catalogue) to that level, prerequisites first. Names the catalogue lacks are listed
  in the notice rather than dropped silently.
- **Ship Browser** (`components/ShipBrowser.tsx`): a dialog over every published hull
  (SDE category 6 — 415 ships in 47 groups), searchable by name or browsable by ship
  group, each hull shown with its icon (`components/TypeIcon.tsx`, from the EVE image
  server the portraits already come from — lazy-loaded, and it holds the row's space
  rather than breaking when offline). Picking one queues every skill that flies it,
  prerequisites and levels included, and offers the hull's name as the plan name. The
  catalogue carries each hull's requirements with it (`plans:shipCatalog`, ~700 rows),
  so a pick costs no round-trip.
- **Add a fit's skills**: pick a saved fit, or paste EFT without saving one
  (`plans:draftFromFit` / `plans:draftFromEft` → `eftSkillRequirements`, the same
  "what counts toward flying this" rule the fit analysis uses). The fit's *direct*
  requirements come back; the creator expands them into levels and threads the
  prerequisites in. Merging into a non-empty draft only adds what isn't already there.
- **Training time.** Every row is priced in time as well as SP, with a running "done
  at" column, and the pane header totals both. Time is estimated at the attributes
  in the **Attributes** button — a plan is written for a character who will often
  remap before training it, so this is a setting, not synced data. It starts at an
  even remap (20/20/20/20/19 — 17 base plus 14 points, spare point off charisma) and
  is editable per attribute, persisted in localStorage (`lib/planAttributes.ts`).
- **Optimize attributes** (`optimizeAttributes`) rearranges the points already set
  into the fastest arrangement *for this plan*. It keeps the total rather than
  raising it, and stays inside the window that total implies (`remapWindow`: EVE's
  17–27 remap range, slid up by whatever the total says the implants are worth — so
  a +5-implant character is optimised as 22–32, not handed free points). The plan
  collapses to a handful of attribute-pair SP buckets and every legal arrangement in
  the 11-wide window is evaluated, so the answer is exact, not a heuristic; ties keep
  the arrangement closest to the current one. A unit test brute-forces the whole
  legal space to confirm nothing beats it. With remap points in the plan it optimises
  every stretch at once, each for the rows it covers.
- **Remap points.** **⇄** on a row puts a remap before it: a thin accent row above the
  skill, carrying its own five attributes, from which everything down to the next
  remap is priced. A new remap starts from the attributes in force there and is
  optimised straight away for its stretch (same total, same window rule); its fields
  stay editable, it has its own *Optimize*, and it shows what it saves over carrying
  on at the attributes above it. The Attributes button is then the *starting* set,
  in force until the first remap. A remap belongs to its row (`remapBefore` on
  `PlanDraftEntry`), so dragging or *Fix training order* carries it along; removing
  the row hands it to the next surviving row rather than dropping it. A level whose
  lower levels train before the remap costs only its own step in the remap's
  stretch — costs are taken over the whole queue, then bucketed per stretch. MCO
  does not enforce EVE's remap cooldown; it is a planning aid.
- **Auto remap** (`lib/autoRemap.ts`, the plan pane's *Auto remap* button with a 1–3
  count beside it) decides where remaps pay off, **reorders the queue** so the skills
  each remap suits train under it, and places the points — replacing any already in
  the plan. The starting attributes stay fixed (they're what the character has); each
  remap keeps their total. Since order *inside* a stretch doesn't change its time, the
  problem is which stretch each row trains in, with one rule: never earlier than
  something it needs (a prerequisite the plan trains, or its own lower level). The
  search seeds each remap at the ideal arrangement for one of the plan's five heaviest
  attribute pairs (every ordered pick), then alternates "every row to its cheapest
  legal stretch" with "every remap re-optimised for its rows" (`bestArrangement`, the
  exact search *Optimize* uses) until nothing moves, keeping the best start. Rows are
  then laid out stretch by stretch with the author's order kept inside each, and a
  remap lands wherever the attributes actually change — so asking for three can place
  fewer. ~40 ms for a 320-row plan with three remaps. It's applied only if it beats
  the plan as it stands; a result card lists each point (row, skill, the five
  attributes to remap to with the changed ones marked, time saved) and offers
  **Undo**. The card retires itself on the next edit.
- **Remaps are stored in the plan text** as a `[Remap] Int 20 Mem 20 Per 27 Wil 21 Cha 17`
  line ahead of the skill line (`formatRemapLine` / `parseRemapLine` in
  `shared/training.ts`), so no schema change, and pasting a plan with remap lines
  into the importer keeps them. `plans/parse.ts` attaches each one to the next skill
  line; a trailing or malformed remap line is skipped. Remaps only affect the
  creator's estimate — the per-character analysis (plan detail, sheets, Roster)
  prices each character's real gap at their own synced attributes.
- **The two panes are linked**: clicking a queued level — anywhere on the row, not
  just the name — opens that skill's group in the browser, scrolls to it and marks it
  briefly, so its − / + are to hand. A filter that already shows the skill is kept;
  one that would hide it is cleared, since an open group the filter excludes shows
  nothing.
- **Skill info on right-click**: right-clicking a queued row or a browser skill opens
  an info card (`components/SkillInfoMenu.tsx`) — what the skill does (EVE's own
  description, from `sde_skill_descriptions`), group, rank, training attributes,
  the level the plan reaches, total SP and per-level training time at the plan's
  starting attributes, what the skill requires (marked when the plan already covers
  it) and what it unlocks. Prerequisite and unlock names open their own info in
  place (← goes back); **Find in skill list** does the same reveal as a click. Built
  entirely from the skill catalogue the creator already holds (`lib/skillInfo.ts`).
  An install whose SDE import predates descriptions gets a re-import hint in their
  place.
- **Reordering**: press anywhere on a row and drag it, or use its ↑/↓ buttons. The drag
  runs on pointer events (`lib/useRowDrag.ts`), not HTML5 drag and drop: a press only
  becomes a drag after moving 5 px, so a click — even one that drifts a little — still
  reveals the skill (HTML5 DnD swallowed those clicks, which is why it used to be
  grip-only). An accent line shows where the row will land, between rows, at the very
  top, or past the end; it is hidden when the drop would change nothing. The list
  auto-scrolls when the pointer nears its top or bottom edge, Escape cancels, and the
  row's own buttons and inputs never start a drag. Around a remap point the line can
  sit on either side of it: above the remap the row trains before it; between the
  remap and its row the dragged row takes the remap over and becomes the first row it
  covers (`dropEntry`) — unless it brings a remap of its own. **Fix training order**
  topologically sorts the queue (prerequisites first, lower levels before higher) and
  is stable, so a hand-arranged order survives it.
- **Group moves**: Ctrl/⌘-click toggles a row into a selection, Shift-click selects
  the range from the last clicked row; a plain click clears it and reveals the skill
  as before. Selection is held by entry key, so it survives reordering. While rows are
  selected a bar above the queue offers Top / ↑ / ↓ / Bottom / Clear; dragging any
  selected row, or its own ↑/↓, moves the whole selection as one block in its existing
  order (`dropEntries`, `shiftEntries`). A scattered selection is gathered together.
  Each row keeps its own remap point; dropping the block under a remap hands it to the
  block's first row, as with a single row.
- **Per-row notes** (`draftIssues`): `order` (queued before something it needs — the
  only one styled as a warning), `covered` (an earlier row already reaches this
  level), `prereq` (needs something this plan never trains — routine, since the
  character may already have it), `unknown` (a name no SDE skill matched).
- **Export**: *Copy to clipboard* writes the same `Skill Name V` lines that MCO's
  parser and EVE's own skill-plan import both accept (via Electron's clipboard —
  `system:copyText` — since the renderer is sandboxed and packaged builds load from
  `file://`). The copy leaves remap lines out, since EVE's import has no such line;
  the saved plan keeps them. *Save* creates a plan, or updates the edited one **in place** so group
  priorities and character-sheet cards keep pointing at it; *Save as new* forks it.
- Opening a plan expands its lines into the per-level queue in place, preserving the
  author's order (`expandLevels`). It is lossless: a line whose name matches no skill
  is kept exactly as written (with `—` for its unknown data) rather than dropped.
- The whole draft is pure renderer logic (`lib/planDraft.ts`, unit-tested in
  `tests/unit/planDraft.test.ts`). The main process hands over the skill catalogue
  once (`plans:skillCatalog` — ~600 skills with group, rank, attributes, per-level SP
  and prerequisites), so browsing, filtering, adding, reordering and re-costing cost
  no further IPC. Per-level SP comes from main so EVE's SP formula stays in one place
  (`fits/analyze.ts`), and the SP/minute rule is shared outright
  (`shared/training.ts`) with the roster-wide analysis.

## Clones (`/clones`, `pages/Clones.tsx`)

Implant and jump-clone board, fed by `buildCloneBoard()` (`services/cloneService.ts`):
active-clone implants and every jump clone (custom name, location, implants) per
character. NPC station names resolve via public ESI (cached); player-owned structure
names come from the `structures` table (see the structure-import section above),
falling back to `Structure <id>` while unresolved. Each row carries an `EsiDataStatus` so the UI can
distinguish "not synced yet" from "token lacks the clones/implants scopes" (tokens from
before those scopes were added) from "login expired".

Each row (and the character sheet's Overview card) also shows **clone-jump
readiness**: ESI's `last_clone_jump_date` plus a 24h cooldown minus 1h per level of
Infomorph Synchronizing (pure math in `clones/jumpCooldown.ts`, using the skill's
*active* level). On cooldown it renders as a fatigue-blue countdown chip; "JC ready"
otherwise.

The **medical (home) clone location** — ESI's `home_location` from the same clones
endpoint — appears on the character sheet's Overview card and in each expanded
board row. Station and structure names resolve the same way as clone locations.

### Find clones at a location

The **"Find clones at location…"** box swaps the board for a flat table of every
clone — jump clones and medical clones — whose location name contains the query
(case-insensitive), so a system name ("Jita") finds every station and structure in it.
Suggestions list each known clone location with its clone count. Columns: character,
clone (name / "Medical clone", critical toggle for jump clones with implants), location, implant count (names on
hover), JC readiness, account. Pure logic lives in `lib/cloneLocationView.ts`; only
characters with cleanly synced clone data (`status === 'ok'`) contribute, matching the
board.

### Critical clones

Any pod with implants (the active clone or a jump clone) can be **marked critical**
from its heading in the expanded row, from its row in the "Find clones at location…"
table, or on the character sheet (the Implants card
heading for the active clone, each jump clone's summary line) — both use
`components/CriticalCloneToggle.tsx`. The flag is stored against the *implant set*
(`critical_implant_sets`), so it follows the pod when the character jumps into it. A
pod matches when it wears every implant of a critical set (a superset still matches —
one more implant doesn't make it cheaper to lose); unmarking removes every set the
pod matches. A collapsed row shows a red **Critical pod** chip while the active clone
is wearing one.

While the character is online (and live tracking is on in Settings), the live tracker raises a `critical-undock`
notification (OS toast + bell) when it is observed in space wearing a critical set —
see [Notifications](#notifications).

## Blueprints (`/blueprints`, `pages/Blueprints.tsx`)

A **BPO checklist**: every blueprint the game has, with the ones you own ticked off.
Built by `buildBlueprintBoard()` (`services/blueprintService.ts`), which joins the SDE's
blueprint universe (`sde_blueprints` + `sde_types`) against every original held by a
character or a tracked alt corp. The counting rules live in `blueprints/ownership.ts`
(pure, unit-tested).

**What counts as a blueprint that exists.** The default denominator is *market-seeded*
blueprints — published blueprint types that have a `marketGroupID`, ~1,879 in the pinned
SDE. That is the set that genuinely exists as originals: it includes the legacy Tech II
BPOs (Wolf, Crow, Raptor — the 50 bn ones from the original lottery) and Upwell structure
BPOs, and excludes invention-only Tech II/III and faction blueprints that only ever drop
as copies. Those are still in the table behind the **Include copy-only** toggle
(~4,166 published blueprints total), for looking something up rather than for scoring.

**What counts as owned.** The **Own** column is the checklist tick: a green ✓ means you
hold an original (`×N` when you hold several). Only originals earn one — ESI reports
copies through the same endpoint, and `quantity === -1` is the only thing that
distinguishes them — so a stack of BPCs leaves the row blank, with a `+Nc` suffix beside
the tick for context. The **Originals only** checkbox (on by default) is what enforces
that; turning it off ticks copies-only blueprints in muted grey and counts them, for the
"what could I actually build right now" reading. `isOwned` in `lib/blueprintView.ts` is
the single rule behind the tick, the owned/missing filter and the header count, so those
three can never contradict each other.

Items are deduped by `item_id`, because a blueprint moved into the corp hangar sits in
both tables until the character it left next syncs. Held originals whose blueprint type
is no longer published (old POS arrays, say) are counted as **off-catalog** rather than
invented as rows.

`BlueprintTotals` from the main process deliberately carries no "owned" number — that
answer depends on the two checkboxes, so it is counted in the renderer (`countOwned`)
where they live, rather than shipped as a figure that could disagree with the table.

Rows carry the best ME/TE across the originals held, and who holds each one — character
name, or an accent-bordered chip for an alt corp. Filters: search (name, group, holder),
category, owned/missing, **Originals only**, **Include copy-only**; every column sorts
(sorting by Own puts originals first and uses copies only as a tie-break, so a pile of
BPCs never floats above a blueprint you actually hold).

### Alt corps (the reason this feature needs a corporation scope)

Most of a serious collection lives in an **alt corp** — a corporation wholly controlled
by one player, used as a shared hangar — where no character token can see it.
"Track alt corp" runs SSO for one character with `esi-corporations.read_blueprints.v1`
added to the normal grant (see [Opt-in scopes](esi.md#opt-in-scopes)); that character
becomes the corp's **reader** and is the only token used for it. Nothing else about the
corporation is read — no assets, wallet, members or structures.

ESI serves the route only to a **Director**, and answers 403 otherwise. That is checked
immediately on adding the corp, so the reason appears while the user is still looking at
the dialog; it is then stored (`blueprint_corps.last_error`) and shown on the corp card
rather than retried every sweep.

The **Sources** panel is what keeps the number honest: the corp cards, plus any
characters whose token cannot report blueprints (`scope-missing` — tokens predating the
scope — or `login-expired`). The header chip turns warn-coloured whenever the fleet is
not fully reporting, because a checklist quietly missing a third of the roster is worse
than no checklist.

## Wallet (`/wallet`, `pages/Wallet.tsx`)

Where every character's ISK went this month, from `buildWalletSummary()`
(`services/walletService.ts`). One SQL pass over the stored journal slice
(`sumWalletTotalsBetween`) fills the card row; the same aggregate grouped by month
(`sumWalletTotalsByMonth`) fills the history view.

- **Cards** (`components/StatTile.tsx`, shared with the Dashboard): Income, then the
  three categories that make it up — Bounties (NPC bounties + ESS payouts), Missions
  (agent mission rewards) and Corporate reward payout — followed by Tax paid,
  Expenses and Player donations.
  - **`corporate_reward_payout` is not a corp project.** The payer is CONCORD
    (`first_party_id` 1000125, *"CONCORD rewarded &lt;name&gt; for services
    performed"*) settling a completed site, which makes it PvE income like a bounty.
    The name is CCP's, and the card keeps it so it matches the in-game journal.
  - **Income is everything earned**, those reward payouts included: leaving them out
    of a tile labelled "Income" makes it read as wrong to anyone who knows what they
    were paid. `IncomeSummary` carries `corpRewardIsk` alongside bounty/mission, and
    the history chart plots bounties+missions and reward payouts as two stacked
    series rather than one total over its own part.
  - **Tax paid** is every `*_tax` ref_type that took ISK **plus** the `tax` ESI
    reports on the entry itself: a corp-taxed bounty pays out net, with the cut in
    that field rather than in a journal row of its own, so ignoring it would hide
    the largest tax line a null-sec ratter has.
    *It is tax ESI told us about, not all tax paid* — and the card says so. The
    in-game journal pairs every CONCORD reward with a `Corporate Reward Tax` row
    (45M gross / −4.5M tax), but ESI's character journal returns neither that row
    nor a `tax` field for it, only the net 40.5M. Measured over one 73-character
    roster's full 30-day journal (2,689 entries), ESI returned exactly **one**
    `*_tax` row in total — so treat the total as a floor.
  - **Expenses** are the costs of running the roster: every `*_fee` ref_type (a
    suffix rule for the same reason tax uses one) plus `skill_purchase`,
    `structure_gate_jump` (Ansiblex tolls), `planetary_construction` and
    `repair_bill`. Only negative amounts count, so a refunded fee cannot read as
    spending. **Not** included: `market_escrow` (ISK parked against a buy order),
    `player_trading` and `corporation_account_withdrawal` (your own ISK moving),
    and the contract ref_types — a contract can be a purchase or a sale, and
    guessing which would make the figure fiction.
  - **Player donations** separate in from out, and both from ISK shuffled *between*
    tracked characters — with 90+ characters, moving ISK to a trading alt is
    constant, and counting it as income would drown the real number. A donation is
    internal when the counterparty id is one of the roster's characters; only the
    receiving side is counted, so a transfer between two synced characters lands
    once.
- **Income by day** (`components/charts/IncomeByDayChart.tsx`) — amCharts 5 stacked
  columns for the current UTC month, zero-filled through today
  (`sumWalletTotalsByDay` + `fillMonthDays` in `main/wallet/monthIncome.ts`).
  Carries all three income categories — missions, bounties, reward payouts — so a
  column sums to exactly what the Income tile counts, and each segment's tooltip
  repeats the day total. Outgoings stay off this chart on purpose: seven classes
  over 31 columns pushes past the ~7 where adjacent classes blur, so tax,
  expenses and donations are the monthly chart's job. Stacking order is set by
  the palette, not preference — `--ok` and `--warn` are only ΔE 5.1 apart under
  protanopia, so bounties (`--accent`) sit between them. Bounties and reward
  payouts keep the hues they have on the monthly chart: color follows the
  category, not its position.
  Months with no income show a quiet placeholder instead of an empty chart.
- **Previous months** — collapsible (collapsed by default, remembered in
  localStorage under `mco-wallet-history-collapsed`; this month is the page, history
  is the aside). Inside: `components/charts/WalletHistoryChart.tsx`, one stacked
  column per completed month with earnings above the zero line and tax / donations
  sent below it, over a compact table of the exact figures. Up to 12 completed
  months (`previousMonthsBoundsUtc`), which never includes the month in progress.
  Six series over five hues: donations reuse one hue in both directions (the side
  of the zero line says which way the ISK went), with the outgoing side dimmed.
  **History starts at the first sync**: ESI's journal reaches ~30 days back, so
  the table is the archive — see [esi.md](esi.md#dashboard-specific-sync-notes).

Both charts are built on the `useAmChart` wrapper (Animated theme, palette recolors
on theme switch, ISK-style number abbreviations). Free amCharts tier: the small logo
on the chart is the license condition. Both separate stacked segments with a 2px
stroke in `--panel` — a gap in the surface color, not a border around each fill.

Series hues come from the theme's semantic tokens, so the themes have to keep those
tokens distinguishable from each other, not just from the background: `amber` needed
its own `--warn` (its accent *was* the default `--warn`, the same hex) and `holo`'s
`--ok` was within ΔE 15 of its aqua accent. Both are fixed in `styles.css`. The
remaining known deviation is lightness band — the tokens are the app's status
colors first and chart series second, so they are not re-stepped for charting.

## Mining (`/mining`, `pages/Mining.tsx`)

Who has been mining, what, and where — the ledger for a roster where "is anyone
actually using the Rorqual" is a question about ninety characters, not one.
Assembled by `buildMiningSummary(days)` (`services/miningService.ts`) from four
GROUP BYs over `character_mining_ledger` (`db/repositories/characterMining.ts`).

- **Period** — Today / 7 days / 30 days / All, as an inline tab bar, remembered
  in localStorage under `mco-mining-period`. Day-grained because the ledger is:
  ESI reports mining aggregated per UTC day, so anything finer would be
  invented. **All** reaches past ESI's own ~30-day horizon into what past sweeps
  banked — same arrangement as the Wallet page's previous months.
- **m³, not units.** ESI counts units, and a unit of Veldspar (0.1 m³) against a
  unit of ice (1,000 m³) makes a unit total meaningless, so every figure is
  `units × sde_types.volume`. Both are shown: volume leads, units sit beside it.
  When the imported SDE predates the volume column (v34) the page falls back to
  reading in units rather than showing a column of zeros (`miningMetric` in
  `lib/miningView.ts`), and says which types are missing and that a re-import
  fixes it.
- **Tiles**: volume mined, ore types, characters mining, systems — the window's
  shape in one sweep, via the shared `StatTile`.
- **Mined by day** (`components/charts/MiningByDayChart.tsx`): one column per
  UTC day, zero-filled through today (`fillMiningDays` in `main/mining/window.ts`).
  One series, not a stack: splitting by ore type would put a dozen classes on a
  30-column chart, well past where adjacent colours blur, and the ore split is
  one click away in the table under it. Hidden for a single-day window and for
  an empty ledger, so amCharts never initializes on a profile with nothing to
  draw.
- **One table, three breakdowns** — Character / Ore type / System, switched by a
  tab bar. They are the same aggregate cut three ways, so they share one row
  shape and one sortable table (`miningRows`, `miningColumns` in
  `lib/miningView.ts`) rather than three near-identical tables; volume and units
  stay in the same columns across all three, so switching doesn't move the
  numbers the eye is tracking. Character rows link to the sheet and take the
  right-click tag/group menu like every other character list; ore rows carry the
  type icon, system rows the security tier colour.
- **The bar is in the cell.** A 90-character roster would need 90 chart bars to
  rank at a glance, which no chart carries — so each row's share of the largest
  row is drawn *behind* its volume figure (`.mining-bar`, aria-hidden). The
  number stays exact and sortable; the bar is what the eye reads first.
- **Coverage notices** say why a total is a floor: characters missing
  `esi-industry.read_character_mining.v1` (a scope added after they were, so
  each needs one re-authorize), characters whose login expired, and ore types the SDE
  has no volume for. `pending` is deliberately *not* treated as a gap — with 90+
  characters most have simply never mined, and a synced character that stored no
  rows looks exactly like one that spent the window ratting.

## Mercenary Dens (`/mercenary-dens`, `pages/MercenaryDens.tsx`)

Which characters have Mercenary Dens, what each one is doing, and what tactical
operations are standing at them. Assembled by `buildMercenaryBoard()`
(`services/mercenaryService.ts`) from `mercenary_dens` + `mercenary_operations`,
joined to `planets` for the address, `sde_systems` for security/region and
`sde_types` for the den hull and dungeon names.

- **The den is the row, not the character.** One character holds up to five (one
  per level of Mercenary Den Management), and every question the page answers is
  asked of a den. Characters holding none never appear, which is what keeps the
  page short on a roster where most have never anchored one.
- **Default sort is what needs doing.** `denAttention` (`main/mercenary/den.ts`)
  scores each den 0-4 — reinforced, disabled, anarchy at or past level 2, an
  offer waiting, otherwise nothing — so the handful that need the user rise
  above the ones quietly working. A den doing its job scores zero by design.
- **`reinforced` is derived, not reported.** ESI calls a reinforced den `Paused`,
  the same word it uses for an idle one; only a reinforcement timer separates
  them, and only while that timer is still ahead — a passed timer served from
  cache would otherwise leave a den flagged long after it came back out.
- **Expiry beats stored state for operations.** An offer that lapsed between
  sweeps still reads `Available` in the table, so `operationStatus` checks the
  clock; showing dead work as actionable is worse than showing none.
- **Meters read `L2 · 45%`.** Level and cumulative amount together, because
  either alone misleads — the level is what has effect in game, the amount is
  how close the next one is. `Level0` is a real reading and renders as `L0`;
  ESI's `Unspecified` and a den whose detail never landed both render "—".
- **Operations nest under their den** as sub-rows, expanded per den, rather than
  in a second table the reader would have to join by eye.
- **Coverage notices** name characters missing either scope (both were added
  after existing tokens were issued, so each needs one re-authorize) or with an expired
  login. Unlike the Mining page, `pending` *is* a gap here: a character that has
  never been swept may hold five dens, and that looks identical to holding none
  until the first listing lands — which is what `mercenary_den_sync` records.
- **Read-only.** MCO reports what a den is doing; ESI offers no route to start an
  operation, and the game is where you run one.

## Activity indicator (`components/ActivityIndicator.tsx`)

A small progress readout (about a twentieth of the window's width) pinned to the
bottom-right corner while a long job runs, on whatever page is open: a static-data
import (`sde:progress`) or a multi-character sync — "Sync all", the hourly sweep, the
tray's "Run sync now" — which reports `{ done, total }` on `characters:syncProgress`
after each wave. It shows a bar and a percentage, with the full sentence as its
tooltip, and renders nothing while idle. The mapping from events to a percentage is
`lib/activityProgress.ts` (pure, unit-tested); the import's phases are laid out in the
order the zip actually delivers them and sized by measured running time, with
`typeDogma.yaml` taking most of the bar because it is most of the import.

## Quick search and keyboard access (`components/CommandPalette.tsx`)

**Ctrl+K** (⌘K on macOS), or the Search button at the top of the sidebar, opens a
palette that jumps straight to any page, character, group, fit or skill plan, and
offers "Sync all characters" as a command. Type to filter, ↑/↓ to move, Enter to open,
Esc to close. An empty query lists only pages and the command, since 90+ characters
would bury them. Ranking is in `lib/commandPalette.ts` (pure, unit-tested): a name
prefix beats a word-start match beats a substring beats an in-order subsequence
("vnt" still finds Venture), shorter names win close calls, and the dimmed detail line
— a character's account, a fit's hull, a group's size — matches at half weight, so an
account label lists its characters. The palette is mounted only while open, so its
lists (roster, fits, plans, groups) load fresh each time and cost nothing otherwise.

Other shortcuts, set in `App.tsx`:

- **/** (outside a text field) or **Ctrl+F** focuses the current page's search box.
- Sortable column headers (`components/SortHeader.tsx`) hold a real `<button>`, so Tab
  reaches them and Enter or Space sorts; `aria-sort` stays on the `<th>`.

## Notifications

- **Detection** (`notifications/queueDrain.ts`, pure): a character whose *pending* skill
  queue has exactly one entry (nothing queued behind the training skill) finishing within
  **3 days** is about to waste training time.
- **Rule → sentences** (`services/notificationService.ts`), after each scheduler sweep:
  gathers candidates from the DB, hands them to the pure rule, and turns each warning
  into a title/body plus a dedupe key (`queue-drain:<charId>:<finishDate>`, so a
  re-queued skill earns a fresh warning while a repeated sweep does not).
- **Delivery** (`services/notificationDelivery.ts`): the half every kind shares —
  dedupe-keyed insert into the `notifications` table, one `notifications:changed` push
  to the renderer per batch, and an OS toast for each notification that was actually new
  (clicking it marks read + opens the window, creating one if the app is tray-only).
- **UI** (`components/NotificationBell.tsx`): sidebar bell with unread badge,
  mark-read/mark-all-read, and dismissal — a ✕ per row plus "Dismiss all" (which
  confirms first, since dismissal cannot be undone). Dismissing marks the row read on
  the way out and is a soft delete, so a warning that is still true does not come back
  on the next sweep — see `notifications.dismissed_at` in
  [database.md](database.md#schema-reference).

A second kind, `omega-idle`, is the same three steps over accounts instead of
characters:

- **Detection** (`notifications/idleOmega.ts`, pure): an account flagged **Omega** with
  characters assigned and *none* of them training is paying for a training slot it is
  not using. Alpha accounts are skipped (an idle Alpha costs nothing), and so is an
  Omega bucket with no characters — assignment is manual, so an empty bucket means
  "not filled in yet", not a fault.
- **Rule → sentences** (`checkIdleOmegaAccounts`): counts characters and *training*
  characters per account (a paused queue's head has no finish date, so it doesn't
  count), then titles each warning with the account name. Dedupe key
  `omega-idle:<accountId>:<UTC date>` — idleness has no end date to key on the way a
  queue's `finishDate` does, so a still-idle account warns once a day rather than once
  an hourly sweep. The row carries no `characterId`: no one character is at fault.
- The Accounts page shows the same condition inline — see Accounts above.

Two more kinds, `fatigue-clear` and `clone-jump-ready`, are the same three steps over a
timer that has just *run out* rather than one about to (`queueDrain.ts` warns ahead of a
deadline; these fire after one):

- **Detection** (`notifications/timerElapsed.ts`, pure): `findElapsedTimers` reports the
  deadlines that passed within **`ELAPSED_GRACE_MS` (24h)**. The window is the whole
  point of the rule — a deadline in the table stays in the past forever
  (`jump_fatigue_expire_date` holds its value until the next jump), so without one the
  first sweep after this shipped would announce every jump every character has ever
  made, and a week offline would greet the user with a week of stale news. 24h rather
  than one sweep interval because the app is not always running: a fatigue that cleared
  overnight is still worth hearing about in the morning.
- **`fatigue-clear`** (`checkFatigueCleared`): candidates are `character_fatigue` rows,
  the deadline is ESI's `jump_fatigue_expire_date`. Dedupe key
  `fatigue-clear:<charId>:<expireDate>` — that date is ESI's own and moves only when the
  character jumps again, so it names the fatigue episode that ended. Characters without
  the fatigue scope have no row, so scope gating is free.
- **`clone-jump-ready`** (`checkCloneJumpReady`): candidates are `character_clones_meta`
  rows, the deadline is `nextCloneJumpDate(lastCloneJumpDate, Infomorph Synchronizing)` —
  the same math the Roster and Clones pages use, so the toast agrees with the "JC ready"
  shown there. Characters with **no jump clones** are skipped (the cooldown is real but
  there is nowhere to jump, so "ready" would be noise on every alt without one), and so
  are characters that have never clone-jumped (no cooldown was ever started). Dedupe key
  `clone-jump-ready:<charId>:<lastCloneJumpDate>` — keyed on the *jump*, not the
  deadline, because training a level of Infomorph Synchronizing mid-cooldown moves the
  deadline earlier and would otherwise earn a second notification for the same cooldown.

Both run from the hourly sweep after the sync that refreshes the timers they read
(`services/scheduler.ts`), and both announce a character being *free again*, so their
rows carry a `characterId`.

### Undocked in a critical clone (`critical-undock`)

Raised by the live tracker (`services/liveTracking.ts`), not the hourly sweep: every
~20 s it observes each *online* character's location and active implants. An
**exposure** is one stretch in space (`notifications/criticalUndock.ts`); the warning
fires once per exposure, keyed `critical-undock:<charId>:<exposureStart>`. It is
re-checked on every in-space tick rather than only at the undock, because the
implants read can lag the location read after a clone jump. A first observation
already in space (the character undocked before presence polling noticed the login)
counts as an exposure too. Exposure state is in memory, so restarting the app while a
character is in space warns once more.

A further kind (extraction ready, plan complete) is a pure rule module beside
`queueDrain.ts`, the reads that feed it, and the sentence it produces —
`deliverNotifications` is already the shared half and does not change.

## Settings (`/settings`, `pages/Settings.tsx`)

Opened via the gear button at the bottom of the sidebar (next to the notification
bell). Eight sections, plus the ESI activity panel:

- **Sync status** (`services/settingsService.ts` → `buildSyncStatus()`): a
  collapsible section (state persisted in `localStorage`) whose header shows
  at-a-glance `StatusSquare` pills — Fresh x/y, Due, Logins — reusing the character
  sheet's traffic-light squares (`components/StatusSquare.tsx`), plus "Sync all now".
  The body holds scheduler facts (running, last/next hourly sweep — tracked in
  `services/scheduler.ts`), SDE install state, structure name-resolution counts, and
  a per-character table (last synced, next due, state). The state per character is
  classified by `sync/characterSyncState.ts` (pure, unit-tested): `ok` (skills cache
  still fresh), `due` (cache lapsed — routine, the next sweep picks it up),
  `never-synced`, or `login-expired` (alarming, chip in red). Rows also flag tokens
  missing scopes from the current `ESI_SCOPES` set.
  - Characters on ESI Bridge are left out of the re-authorize queue: their access
    is approved in the bridge's window, and an SSO sign-in would move them off it.
  - **Re-authorize queue.** Above the table, when any character has an expired login or
    a missing scope: a count and a "Re-authorize all N" button (each such row also has
    its own). The run steps through them — expired logins first, then by name
    (`lib/reauthQueue.ts`, pure, unit-tested) — opening one SSO page after another and
    naming the character it is waiting for. **Skip** moves to the next; **Stop** ends
    the run. The user picks the character on CCP's page, so a sign-in can come back for
    someone else: that sign-in is kept (and that character leaves the queue if it was
    in it), a note says who it was, and the character asked for stays up for another
    go. Each step is `characters.reauthorize(id)` → `services/loginService.ts`, which
    asks again for any opt-in scope the character holds, so repairing an alt corp's
    blueprint reader does not strip its corporation scope. This is what the
    "re-authorize it in Settings" wording on the Clones, Mining, Mercenary Dens,
    Blueprints and character pages points at.
- **Background sync** (`services/backgroundMode.ts`): keeps the hourly sweep running
  with the window closed, without relaunching as `MCO.exe --background`. A checkbox
  ("Keep syncing in the tray when I close the window", persisted in `app_settings`, so
  the main process can read it with no renderer alive) plus "Run in background now",
  which raises the tray and closes the window immediately. Disabled when the process
  was launched with `--background` — that one always lives in the tray. See
  [architecture.md](architecture.md#launch-modes--lifecycle-srcmainindexts).
- **Notifications**: one switch per notification kind (`shared/notifications.ts` lists
  them with their labels). Stored in `app_settings` as `notify:<kind>`, default on, and
  applied in `deliverNotifications` before the insert — a kind that is off raises
  neither a toast nor a bell row. Its occurrences go unrecorded while it is off, so
  one that is still current when it is switched back on is raised then. A kind raised
  in code but missing from the list still delivers and simply has no switch;
  `tests/unit/notificationKinds.test.ts` fails when that happens.
- **Appearance**: theme picker. Themes are CSS custom-property override blocks in
  `styles.css` keyed off `data-theme` on `<html>` (`dark` default, `holo` — a sci-fi
  cyan HUD look with theme-scoped glow rules, `light`, `void`, `amber`). Definitions
  live in `lib/theme.ts` (pure); applying/persisting in `renderer/src/theme.ts` — the
  choice is stored in `localStorage` and applied in `main.tsx` before first render,
  so no theme flash.
  Holo is the one theme that restyles `button` itself, and `:not()` carries its
  argument's specificity, so that rule outranks anything a button class declares.
  Buttons that are really text — a clickable row, a menu item, a tab, a chip's ✕ —
  therefore have to be excluded there or they come out as filled cyan controls.
  **`.plain` is the marker for new ones**; the classes listed beside it predate it.
- **Demo mode** (`lib/demo.ts`): a toggle (persisted in `localStorage`) that swaps
  identifying data — character names, account labels, system/region/station names,
  player-assigned ship names, portraits, OS-user path segments — for deterministic
  made-up equivalents, so screenshots don't expose the roster. Display-only: the
  scrub is applied in `lib/ipc.ts`, the wrapper every page imports instead of
  `window.mco`, so no page can bypass it; nothing in the database changes. Mappings
  are stable per real id/name within a session (hash into invented-name pools with
  collision probing), keeping rows distinguishable and consistent across pages.
  `CharacterContextMenu` names, group/tag/fit/plan names stay real (user-defined,
  the thing being demoed). Portraits render as deterministic colored blocks
  (`components/CharacterAvatar.tsx`).
- **ESI Bridge** (`components/BridgePanel.tsx`, between Demo mode and ESI activity):
  connect to a local [ESI Bridge](esi.md#esi-bridge-esibridgets-esibridgeprotocolts-authbridgestorets-servicesbridgeservicets)
  by address, then work through a dense table of every character the bridge and MCO know:
  bridge account, whether MCO reads it via its own login or the bridge, the bridge
  grant (Approved / Partial / —), and whether MCO still stores its own login. Bulk
  actions on the selection: *Request access* (then polls until approved in the bridge's
  Requests view, max 3 min), *Use bridge* (adds untracked characters; optionally puts
  characters with no account into their bridge account), *Back to MCO login*, and
  *Delete MCO logins…* (confirmed; leaves the bridge as the only place the keys live).
  Quick selects: unapproved, and approved-but-not-on-bridge. Names are scrubbed in demo
  mode.
- **EVE launcher groups** (`components/LauncherSyncPanel.tsx`, Windows only, off by
  default): keeps a launch group in the EVE launcher for each tag picked on the Tags page — see
  [Launcher groups](#launcher-groups).
- **ESI activity** (`components/EsiActivityPanel.tsx`, between Demo mode and Logs):
  the live request counters and recent noteworthy events — see
  [esi.md](esi.md#esi-diagnostics-log-esiesilogts).
- **Logs**: `main/log.ts` patches `console.log/warn/error` in the main process at
  startup into a 5000-line ring buffer, and also appends every line to
  `logs/mco.log` in the profile folder (`main/logFile.ts`: rotated to `mco.log.1` at
  2 MB, so about 4 MB at most; written in one-second batches and flushed on quit and
  on a crash). "Export logs…" saves a diagnostics file (version/runtime/platform/DB
  header + the log file's contents, so earlier sessions are included; the in-memory
  buffer is the fallback if the file cannot be written) via a save dialog. If the
  main process crashes there is no Settings page left to click, so `main/fatal.ts`
  writes that same diagnostics file itself — `mco-crash-<stamp>.txt` in the profile
  folder — and the dialog before exit names the path (see
  [architecture.md](architecture.md#crash-handling-srcmainfatalts)).
- **Backup**: MCO keeps its own snapshots in `backups/` in the profile folder
  (`db/backupFiles.ts` for the file rules, `services/backupService.ts`):
  - **weekly** (`mco-auto-<stamp>.sqlite`) — taken by the scheduler sweep when the
    newest is a week old, via better-sqlite3's online backup; the last 5 are kept;
  - **before a migration** (`mco-pre-v<N>-<stamp>.sqlite`) — taken in `db/index.ts`
    with `VACUUM INTO` when an existing profile has migrations pending, before the
    first one runs; the last 3 are kept. Best-effort: a snapshot that cannot be
    written is logged and the migration proceeds;
  - **before a restore** (`mco-before-restore.sqlite`) — the database a restore
    replaced, so a restore can be undone.

  Settings lists them with a **Restore…** button. A restore is never done in place:
  it validates the snapshot (readable, schema not newer than this build), writes
  `restore-pending.json`, and restarts MCO; `applyPendingRestore` swaps the file in
  at startup before the database is opened. A restore that fails leaves the current
  database untouched and says so in a dialog. Each snapshot is a full copy of the
  database, SDE tables included, so the folder can reach a few hundred MB.

  "Back up database…" still writes a snapshot via the online backup API to a
  user-chosen path; using one of those = quit MCO and copy the file over `mco.sqlite`. Refresh tokens are
  `safeStorage`-encrypted per OS user, so a backup restored on a different
  machine/user keeps all data but characters must be re-added. "Open data folder"
  opens the profile directory.
- **About**: version/runtime facts plus GitHub repository and issue-tracker links
  (opened externally via the window-open handler), and the update check —
  "Check for updates" plus a line on what the last check found, and the switch for
  whether MCO checks on its own. Turning that off silences the update banner; the
  button here still works. It is the same switch the banner asks a new profile for on
  first launch, and it is hidden in a build that never checks anyway.

## The skill-analysis engine (`fits/analyze.ts`)

Shared by fits and plans; pure and unit-tested.

- **SP formula**: `spForLevel(rank, level) = 250 × rank × √32^(level-1)`, the standard
  EVE progression (level V of a rank-1 skill = 256 000 SP).
- **Prerequisite closure**: `buildSkillPrereqMap` walks the transitive prerequisite
  tree breadth-first, batching SDE lookups per frontier; `expandClosure` then computes
  the required level per skill (max-merged — prerequisites are demanded at the level
  needed to train the dependent skill).
- **Distinction that matters**: `canFly` (fits) / `complete` (plans) checks only
  *direct* requirements against trained levels, while `spGap`/`missingSkills` price the
  *full closure* against actual SP (partial training counts — SP already in a skill
  reduces the gap).
- **Cost metrics** (`fits/cost.ts`, equally pure): `injectorsForGap` simulates
  sequential Large Skill Injector use through the diminishing-returns tiers;
  `trainingTimeMinutes` prices the missing-skill list at each skill's own
  primary/secondary attribute rate — all-or-nothing (null rather than a partial sum
  when any skill lacks attribute data or the character's attributes aren't synced).
