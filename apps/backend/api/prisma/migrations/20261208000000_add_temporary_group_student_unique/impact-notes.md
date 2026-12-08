# Impact Notes: Temporary Group Student Unique Key

**Migration:** `20261208000000_add_temporary_group_student_unique`
**Date:** 2026-12-08
**Scope:** Every path that writes `temporary_group`, following AR-06 (#45) and the
TemporaryGroup half of AR-15 (#54).

---

## 1. Schema Change Summary

| Object | Before | After |
|---|---|---|
| `temporary_group` index | none besides the primary key | `UNIQUE INDEX temporary_group_student_key (semester_id, course_id, class, student_id)` |
| `temporary_group` rows | a student could have several rows in one class | duplicates deleted, keeping each student's earliest row (lowest `id`) |

No column changes. The key's `(semester_id, course_id, class)` prefix also serves the
per-class lookups AR-15 asked to index, so no separate `@@index` is added.

---

## 2. Why

Two simultaneous group requests sharing a student both saved that student (8/8 trials
in AR-06), and a request listing a student twice saved two rows. The key makes the
second row impossible. The column collation (`utf8mb4_unicode_ci`) ignores case and
trailing spaces, so `"AB-1"` and `"ab-1 "` are the same student, matching `idKey`.

---

## 3. Affected Paths

| # | Location | Impact |
|---|---|---|
| 1 | `GroupService.createGroup` | Rejects a request that lists a student twice (400, `Listed more than once: …`). The membership check, number allocation and inserts run in one serializable transaction. P2002 (this key) and P2034 (deadlock) are retried up to 5 attempts; a retry after P2002 finds the member taken and returns the usual 400. The next number is now `max(group) + 1` over the class's waiting groups and submitted projects, instead of the first gap. |
| 2 | `ProjectService` submit | Reads and deletes `temporary_group` rows only. No change. |
| 3 | `GroupService.deleteGroup` | Deletes only. No change. |
| 4 | `api/prisma/seed.ts`, demo seeders | Do not write `temporary_group`. |
| 5 | `tests/projectConcurrentSubmit.mysql.test.ts` | Its fixture put the leader in groups 1 and 6 of the same class. Group 6 is now reserved inside its test, after group 1's submission has cleared the leader. |

Numbering change: deleting a group no longer frees its number unless it was the
highest. Numbers stay unique because a project keeps its group's number in
`project_detail`, which the allocator also reads.

---

## 4. Deploy Notes

- The migration deletes duplicate memberships before creating the index. Run the
  `SELECT` in `migration.sql` first to see which rows will go. Each affected student
  stays in the group they joined first.
- Rows from two different groups that the race gave the same number cannot be told
  apart afterwards, so they remain one group under that number. A lecturer can delete
  it from the class page and the students can form their groups again.
- `group` is a MySQL reserved word and must stay backticked in raw SQL.
