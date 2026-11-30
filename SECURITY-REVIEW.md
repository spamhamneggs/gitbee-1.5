# Security Review Summary — Task 5.7

## Scope

Review covered server-side authorization, authenticated lecturer grading, group
deletion authorization, session claim validation, SSO student session issuance,
and their related regression tests. Microsoft ID-token signature verification
is Task 5.8 and was not implemented as part of this review.

## Findings

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | P1 | Microsoft SSO login decodes token claims without verifying the token signature, issuer, audience, or expiry before issuing an application session. | Open; reserved for Task 5.8. |
| 2 | P2 | Lecturer grading must verify the authenticated lecturer's class assignment and ensure every assessed project belongs to that class. | Addressed in the current worktree; targeted authorization tests added. |
| 3 | P2 | Student group deletion must delete only stable row IDs that were included in the authorized membership check. | Addressed in the current worktree; MySQL fixture made independent. |
| 4 | P2 | Group deletion integration coverage reused students already grouped by an earlier test. | Addressed in the current worktree; deletion uses separate roster identities. |
| 5 | P2 | Session claims without a finite, future JWT expiry could authorize protected requests. | Addressed in the current worktree; missing and expired expiry cases are tested. |
| 6 | P2 | An unprovisioned SSO student without an Atlantis NIM could receive a session that protected routes reject. | Addressed in the current worktree; login now rejects the missing-NIM case. |
| 7 | P3 | Several admin routes repeated token verification and account/session resolution. | Addressed in the current worktree by using the current-admin guard once. |
| 8 | P3 | Rollout documentation did not explain that existing unprovisioned-student cookies require a new sign-in. | Addressed in the current worktree. |

## Task 5.8 follow-up

Before resolving finding 1, verify Microsoft ID tokens' signature, issuer,
audience, and expiry before using their claims to resolve an account or issue an
application session. This report records the requested follow-up only; no
Task 5.8 code was changed.

## Verification

- `pnpm --filter ./apps/backend test`: 240 passed, 0 failed, 1 skipped.
- `pnpm --filter ./apps/backend exec tsc --noEmit --incremental false`: passed.
- `pnpm --filter ./apps/backend lint`: passed.

The skipped test requires `TEST_DATABASE_URL`, so MySQL-backed integration
behavior was not verified in this run.

## Commit scope

This report is committed separately. The Task 5.7 implementation and test
changes described above remain uncommitted in the worktree.
