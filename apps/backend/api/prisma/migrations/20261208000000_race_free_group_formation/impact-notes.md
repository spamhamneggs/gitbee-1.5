# Impact Notes: Race-Free Group Formation

**Migration:** `20261208000000_race_free_group_formation`
**Date:** 2026-12-08
**Scope:** Every path that writes `temporary_group` or allocates a group number,
following AR-06 (#45) and the TemporaryGroup half of AR-15 (#54).

---

## 1. Schema Change Summary

| Object | Before | After |
|---|---|---|
| `temporary_group.student_id` values | could carry leading or trailing whitespace (spaces, tabs, newlines) | stripped at both ends, matching the app's `trim()` |
| `temporary_group` rows | a student could have several rows in one class | duplicates deleted, keeping each student's earliest row (lowest `id`) |
| `temporary_group` index | none besides the primary key | `UNIQUE INDEX temporary_group_student_key (semester_id, course_id, class, student_id)` |
| `class_group_counter` | did not exist | new table: one row per class with `last_group`, unique on `(semester_id, course_id, class)` |

The unique key's `(semester_id, course_id, class)` prefix also serves the per-class
lookups AR-15 asked to index, so no separate `@@index` is added.

---

## 2. Why

Two simultaneous group requests sharing a student both saved that student (8/8 trials
in AR-06), and a request listing a student twice saved two rows. The unique key makes
the second row impossible. The column collation (`utf8mb4_unicode_ci`) ignores case
and trailing spaces, so `"AB-1"` and `"ab-1 "` are the same student. It does not
ignore leading spaces, tabs or newlines, which is why the migration strips them from
stored IDs first. Since Task 5.3 the app trims IDs before saving them; before that,
IDs were saved as sent.

A serializable transaction alone kept numbers unique, but simultaneous requests in
one class deadlocked and ran out of retries: about half of a burst got 409 (measured
in the PR #83 review). Each request now locks its class's `class_group_counter` row first (`SELECT ... FOR
UPDATE`), so requests in a class wait their turn instead of deadlocking. The counter
only goes up, so a deleted group's number, including the highest, is never handed to
a new group. A lecturer acting on a stale page therefore can't delete a newer group
that reused the number.

---

## 3. Affected Paths

| # | Location | Impact |
|---|---|---|
| 1 | `GroupHandler.createGroup` | Rejects a `semester_id`, `course_id` or `class` longer than its column (100 / 50 / 20) with 400, before any query. Previously such a value reached the database and failed with 500. |
| 2 | `GroupService.createGroup` | Rejects a request that lists a student twice (400, `Listed more than once: …`). Waits for its class's turn in an in-process queue (up to 10 s, then 409), so one class's waiting requests hold at most one pool connection per backend process and can't starve other classes. Reads the class's counter row with a plain `SELECT` and inserts it only if missing (`INSERT … ON DUPLICATE KEY UPDATE`, outside the transaction; not `INSERT IGNORE`, which would turn a too-long value into a truncated row and a warning). An upsert on every request would wait for the row's lock outside the transaction. In one transaction it then locks the counter, checks membership (`temporary_group` before `project`; see the comment in the code for why the order matters), takes `max(last_group, waiting groups, submitted projects) + 1`, saves it to the counter and inserts the members. The transaction now runs at Read Committed instead of Serializable: the counter lock orders requests within a class, and Serializable's gap locks reached into neighbouring classes and made about 1 in 3 runs of an 8-class burst end in 409. P2002 (the unique key) and P2034 (a deadlock, e.g. with a project submission) are retried up to 5 attempts; a retry after P2002 finds the member taken and returns the usual 400. The transaction waits up to 10 s for a pool connection (`maxWait`, default 2 s); if none frees up (P2028), or a query outside the transaction can't get one (mariadb driver error 45028, wrapped as P2010 or P2039), the request gets 409 without a retry instead of a 500. A transaction that stays stalled past Prisma's 5 s interactive-transaction timeout also ends in 409. |
| 3 | `ProjectService` submit | Reads and deletes `temporary_group` rows only. No change. It does not take the counter lock; a deadlock with a group creation in the same class ends in a P2034 retry. Submission does not check that added members are free (it never did), so it is not a guard against double-booking either way. |
| 4 | `GroupService.deleteGroup` | Deletes only. The counter is not lowered. |
| 5 | `api/prisma/seed.ts`, demo seeders | Do not write `temporary_group` or `class_group_counter`. |
| 6 | `api/utils/demo/databaseExplorer.ts` | Lists `class_group_counter` alongside the other tables. |
| 7 | `tests/projectConcurrentSubmit.mysql.test.ts` | Its fixture put the leader in groups 1 and 6 of the same class. Group 6 is now reserved inside its test, after group 1's submission has cleared the leader. |

Counter rows are created on a class's first group request. Classes with groups saved
before this migration have no row yet; their first new group is numbered past the
highest existing group or project, as before.

---

## 4. Deploy Notes

- Run the `SELECT` in `migration.sql` first to see which rows the migration deletes.
  Each affected student stays in the group they joined first.
- Deleting a student's later row also takes them out of that later group, so it is
  left one member short (possibly with one member). Tell the affected students to
  check their group.
- Rows from two different groups that the race gave the same number cannot be told
  apart afterwards, so they remain one group under that number. A lecturer can delete
  it from the class page and the students can form their groups again.
- `group` is a MySQL reserved word and must stay backticked in raw SQL.
- Local databases only: this migration was first published as
  `20261208000000_add_temporary_group_student_unique`. On a database that applied that
  version, `prisma migrate deploy` (which the Docker backend runs on start) fails: first
  with P3018 (`Duplicate key name 'temporary_group_student_key'`, after the `UPDATE` and
  `DELETE` have run), then with P3009 on every later deploy, so the backend won't start.
  Run `prisma migrate reset` on it.
