# Full Summer Backlog Migration — Planning Doc

**Source data:** the "Tasks" sheet in `260812Summer_Backlognew_flowtick_import.xlsx`
(512 rows — SmartPond, LilyPad, and E-LiTE combined), plus the two raw sheets
(`Smartpond-Lilypad`, `ELITE`) preserved alongside it in the same workbook.

**Target:** a workspace that does **not** yet have SmartPond/LilyPad/E-LiTE
projects — this is a from-scratch migration, not a patch on top of an
already-migrated instance. It follows the same shape as
`scripts/2026-08-04-migrate-summer-backlog.ts`, so whoever runs it can read
that script side-by-side with this doc.

---

## 1. What this script creates

Same five things the original script created, sourced from the new combined
sheet instead of the original spreadsheet:

1. One user per distinct resolved owner email (primary or "other owner")
   found in the Tasks sheet, via `upsertUserFromClaims` +
   `devSubForEmail(email)` — same derivation dev-login uses, so a real login
   later lands on the same account.
2. Workspace membership (`member`) for every user, project membership for
   every user who owns at least one task in that project.
3. Three projects — SmartPond (`SPD`), LilyPad (`LLP`), E-LiTE (`ELT`).
4. One `project_labels` row per distinct (Project, Milestone) pair found in
   the sheet — same epic-per-milestone model as before.
5. 512 tasks, one per row in the Tasks sheet.

## 2. Column → field mapping

| Tasks sheet column | Target field | Notes |
|---|---|---|
| Task | `tasks.title` | as-is |
| Project | `projects.key` (via name→key lookup: SmartPond→SPD, LilyPad→LLP, E-LiTE→ELT) | fixed 3-project set, same as original |
| Milestone | `project_labels.name` (scoped to the row's project) | dedupe by (projectKey, milestone name); assign a color round-robin same as original script did |
| Owner | *(display only — not read by the script)* | the Owner Email column is the source of truth |
| Owner Email | `tasks.assigneeId` | look up via the email→user map; blank → `assigneeId = null` |
| Other Owners (name/email) | `task_assignees` rows | parse `"Name (email)"` entries, one row per resolved email, same as `additionalOwnerEmails` in the original payload |
| Due Date | `tasks.dueAt` | already ISO `YYYY-MM-DD` in the sheet; blank → `null` |
| Status vs FlowTick | *(ignored by the script)* | informational only — tells a human which rows were already migrated in Chris's instance; irrelevant on a fresh target where nothing exists yet |
| Raw Owner Text (source) | fold into `tasks.descriptionMd` when the owner is blank or ambiguous | e.g. `"_Unresolved owner from spreadsheet: 'Diane'_"` — mirrors the original script's practice of noting unassigned/placeholder owners in the description rather than silently dropping the info |

## 3. Known gap vs. the original script: priority

The original migration read the **raw** `ELITE` sheet's priority column
(H/M/L, arrows, "pause", "TBD") and normalized it into
`none/low/med/high`. The combined Tasks sheet doesn't carry that column
forward. Two options for the new script:

- **Simple (recommended for v1):** default every task's `priority` to
  `'none'`. Nothing is lost structurally — priority can be set later in the
  UI — and it keeps the script single-source (reads only the Tasks sheet).
- **Faithful:** cross-reference each E-LiTE row back to column B of the
  `ELITE` sheet (still present in the same workbook) by matching on task
  title, and re-run the same H/M/L normalization logic from the original
  script. More accurate, more code, more ways to silently mismatch a row.

Flag this choice explicitly in the script's header comment either way, so
it's not an accidental omission.

## 4. Status field

The sheet has no per-task status (done/in-progress/etc.) for *any* row,
including the 452 marked "Already in FlowTick" — that column only reflects
whether the title existed in Chris's already-migrated instance, not its
current progress there. Since the target is empty, every task should be
created as `status: 'open'`, same default the original script used for
unscheduled items. (If it matters later, a follow-up patch script can sync
status from the live instance — out of scope here.)

## 5. Unresolved owners (74 rows)

These fall into two shapes, same as the original migration:

- **Group placeholders** (`Team`, `R&D team`, `Lilypad Team (US)`, `All`) —
  leave `assigneeId` null, note the placeholder text in the description.
- **Named individuals with no roster email** (`Diane`, `Alejandro`, `Sam`,
  `SK`, `SZ`, etc.) — same treatment: unassigned + name preserved in the
  description so a human can triage and assign manually post-migration.

No guessing at emails for these — consistent with the "leave unknown owners
blank" instruction that produced this sheet.

## 6. Multi-owner tasks

"Other Owners" cells look like `Meng (meng@pcmtech.com); Naman
(naman@pcmtech.com)`. Parse into `[{name, email}]` pairs, drop any without an
email (already excluded when the combined sheet was built — this column
only ever contains resolved pairs), and insert into `task_assignees`
alongside the primary assignee, exactly like `assigneeSetByTaskId` in the
original script.

**Compatibility check before running:** `task_assignees` was added to the
schema *after* the original 2026-08-04 migration (see
`scripts/2026-08-05-add-secondary-assignees.ts`). If whoever runs this is on
a checkout that predates that table, this script needs a fallback: skip the
`task_assignees` insert entirely and fold "other owners" into the
description text instead, so the script doesn't crash on a missing table.
Worth a one-line existence check (or a `--no-multi-assignee` flag) rather
than assuming the target schema is current.

## 7. Safety / idempotency

Same guard as the original: **abort without writing anything** if a project
named SmartPond/LilyPad/E-LiTE, or keyed SPD/LLP/ELT, already exists in the
target workspace (checked by name OR key, since there's a unique index on
`(workspace_id, key)`). This makes an accidental double-run a safe no-op
instead of a partial-write mess.

## 8. Proposed script structure

Two reasonable shapes — pick based on how comfortable whoever's running this
is with a two-step process:

**Option A — single script, reads the xlsx directly.**
`scripts/2026-08-12-migrate-summer-backlog-full.ts` uses a Node xlsx reader
(e.g. `exceljs` or `xlsx`/SheetJS — check what's already a devDependency
before adding one, per the "no new heavy deps without reason" rule) to read
the `Tasks` sheet straight into memory, builds the same `Payload` shape
(`projects`, `users`, `milestones`, `tasks`) the original script consumed,
then reuses the original script's insert logic almost verbatim. One file,
one command, no intermediate JSON to keep in sync.

**Option B — two-step, matching the original's pattern.**
A small extraction script (Python or Node) reads the xlsx and writes
`2026-08-12-summer-backlog-full-data.json` in the same `Payload` shape the
original script's JSON file used; the migration script itself is nearly a
copy of `2026-08-04-migrate-summer-backlog.ts` with the JSON filename
swapped. Slightly more moving parts, but keeps the "look at the JSON to spot
a bad row before running" workflow that worked well for the original
migration.

Either way, the **insert logic (users → projects → memberships → labels →
tasks → task_assignees) should stay close to a copy-paste of the original
script** — the schema hasn't changed apart from `task_assignees`, so there's
no reason to redesign that part.

Usage should match the original's convention:
```
pnpm --filter @flowtick/db exec tsx ../../scripts/2026-08-12-migrate-summer-backlog-full.ts "<workspace name>"
```

## 9. Verification checklist (run before trusting the import)

- 3 projects created (SPD/LLP/ELT), none pre-existing.
- Distinct (project, milestone) pairs in the sheet == labels created.
- 512 tasks created total, split by project matching the sheet's counts.
- Users created == distinct resolved emails (primary + other owners).
- Spot-check: a handful of the 5 aliased owners (CL/HW/JR/SE/WP) land on the
  correct person (Chris/Hang/Jason/Shana/Welinton) as assignee.
- Spot-check: a few of the 74 blank-owner tasks are unassigned with the raw
  owner text visible in the description.
- `pnpm typecheck` clean before handing the script off, same as any other
  change to this repo.

---

Once this plan looks right, the next step is writing the actual script
(Option A or B above) — happy to do that next once you tell me which shape
you'd prefer and whether the target checkout has the `task_assignees` table.
