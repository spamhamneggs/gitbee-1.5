# Impact Notes: Race-Free Group Formation

**Migration:** `20261208000000_race_free_group_formation`
**Date:** 2026-12-08
**Scope:** Every path that writes `temporary_group` or allocates a group number,
following AR-06 (#45) and the TemporaryGroup half of AR-15 (#54).

---

## 1. Schema Change Summary

| Object | Before | After |
|---|---|---|
| `temporary_group.student_id` values | could carry leading or trailing spaces | trimmed |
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
ignore leading spaces, which is why the migration trims stored IDs first; the app
already trims IDs before saving them.

A serializable transaction alone kept numbers unique, but simultaneous requests in
one class deadlocked and ran out of retries: about half of a burst got 409 (measured
in the PR #83 review). Each
request now locks its class's `class_group_counter` row first (`SELECT ... FOR
UPDATE`), so requests in a class wait their turn instead of deadlocking. The counter
only goes up, so a deleted group's number, including the highest, is never handed to
a new group. A lecturer acting on a stale page therefore can't delete a newer group
that reused the number.

---

## 3. Affected Paths

| # | Location | Impact |
|---|---|---|
| 1 | `GroupService.createGroup` | Rejects a request that lists a student twice (400, `Listed more than once: …`). Inserts the class's counter row if missing (`INSERT IGNORE`, outside the transaction). In one transaction it then locks the counter, checks membership, takes `max(last_group, waiting groups, submitted projects) + 1`, saves it to the counter and inserts the members. The transaction now runs at Read Committed instead of Serializable: the counter lock orders requests within a class, and Serializable's gap locks reached into neighbouring classes and made about 1 in 3 runs of an 8-class burst end in 409. P2002 (the unique key) and P2034 (a deadlock, e.g. with a project submission) are retried up to 5 attempts; a retry after P2002 finds the member taken and returns the usual 400. |
| 2 | `ProjectService` submit | Reads and deletes `temporary_group` rows only. No change. It does not take the counter lock; a deadlock with a group creation in the same class ends in a P2034 retry. Submission does not check that added members are free (it never did), so it is not a guard against double-booking either way. |
| 3 | `GroupService.deleteGroup` | Deletes only. The counter is not lowered. |
| 4 | `api/prisma/seed.ts`, demo seeders | Do not write `temporary_group` or `class_group_counter`. |
| 5 | `api/utils/demo/databaseExplorer.ts` | Lists `class_group_counter` alongside the other tables. |
| 6 | `tests/projectConcurrentSubmit.mysql.test.ts` | Its fixture put the leader in groups 1 and 6 of the same class. Group 6 is now reserved inside its test, after group 1's submission has cleared the leader. |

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
