# User CSV import API

How an admin imports student and staff accounts from CSV, and the GET routes the frontend uses to read those accounts back from the database. All paths are relative to `NEXT_PUBLIC_BACKEND_API` (for example `http://localhost:5001/api/`).

| Method | Path | What it does |
| --- | --- | --- |
| POST | `user/admin/upload-student-csv` | Creates student accounts from a CSV file |
| POST | `user/admin/upload-staff-csv` | Creates staff accounts from a CSV file |
| POST | `user/admin/upload-transaction-csv` | Imports class transactions from a CSV file (semester resolved per row) |
| POST | `user/admin/upload-student-roster-csv` | Imports student lab enrolments from a CSV file (semester resolved per row) |
| GET | `user/admin/get-student-accounts` | Lists student accounts, newest first, paged |
| GET | `user/admin/get-staff-accounts` | Lists staff accounts, newest first, paged |
| GET | `user/admin/get-user` | Lists staff accounts grouped by role, newest first, paged per role |
| GET | `user/admin/get-transaction` | Lists class transactions, newest first, paged |
| GET | `user/admin/get-student` | Lists student lab enrolments, newest first, paged |
| GET | `user/admin/user-import-batches` | Lists distinct `importBatchIds` with removable imported accounts |
| GET | `user/admin/class-transaction-scopes` | Lists distinct `semesterIds` and `importBatchIds` present in class transactions |
| GET | `user/admin/student-enrolment-scopes` | Lists distinct `semesterIds` and `importBatchIds` present in student enrolments |
| DELETE | `user/admin/users` | Scoped removal of non-privileged (`Lecturer`/`Student`) accounts from one CSV `import_batch_id` (2-step count + snapshot confirmation) |
| DELETE | `user/admin/class-transactions` | Scoped removal of class transactions by `semester_id` and/or `import_batch_id` |
| DELETE | `user/admin/student-enrolments` | Scoped removal of student lab enrolments by `semester_id` and/or `import_batch_id` |

All of these routes need an admin session: the session cookie (`COOKIE_NAME`, sent with `credentials: "include"`) or an `Authorization: Bearer <token>` header. Without a valid one they answer `401`; a session without the Admin role gets `403`. The GET, DELETE, and roster upload routes use the same guard as `get-user` (`currentAdminMiddleware`), which reads the account from the database on every request, so a demoted or deleted admin is refused straight away. All four CSV upload routes first refuse a request whose `Origin` header isn't `WEB_URL` with `403` (`errors: "Cross-origin request refused"`), before reading the file, so a page on another site or subdomain can't submit an upload with an admin's cookie ([auth-session.md](auth-session.md#cross-site-requests-login-csrf)). Every response uses the usual envelope, `{ message, status, data, errors }`.

## POST upload-student-csv / upload-staff-csv

**Request.** `multipart/form-data` with one file in the field `file`.

- The name must end in `.csv`, and the MIME type must be one browsers send for CSV (`text/csv`, `application/vnd.ms-excel`, `text/plain`, `application/csv`, `text/x-csv` or `application/octet-stream`).
- At most 5 MB, otherwise `413`.
- UTF-8 only (in Excel, Save As "CSV UTF-8"). A UTF-8 BOM is fine.
- The content is checked too: PDF, ZIP/XLSX, XLS, images and executables are rejected even when named `.csv`, as are control characters and broken quoting.

**Columns.** The first row is the header. Columns are matched by name, so their order doesn't matter and extra columns are ignored. The names match in any case, and a space or hyphen counts as an underscore (`Password`, `Lecturer Code`). Values are trimmed and blank lines are skipped.

| File | Columns |
| --- | --- |
| Student | `nim`, `name`, `email`, `binusian_id`, `major_code`, `password` |
| Staff | `lecturer_code`, `name`, `email`, `binusian_id`, `role`, `major_codes`, `password` |

Row rules:

- Required: everything except `binusian_id`. A blank `binusian_id` is stored as NULL.
- Maximum lengths match the `user` table: `nim`, `lecturer_code` and `major_code` 50, `name` 150, `email` 150, `binusian_id` 150, `password` and `major_codes` 255.
- `email` must be a valid address.
- `role` (staff) is one of Lecturer, Admin, SCC or HoP, in any case.
- `major_code` / `major_codes` are required and stored as source text. They do not assign majors, because majors have no codes to match them against. HoP rows are still rejected for that reason.
- A row with more or fewer fields than the header is rejected on its own; the rest of the file still imports.

**What it writes.** One `user` row per accepted line, with the password hashed (never returned):

| File | `role` | `user_type` | Identifier column |
| --- | --- | --- | --- |
| Student | `Student` | `student` | `student_id` = `nim` |
| Staff | the CSV `role` | NULL | `lecturer_code` |

**Duplicates.** A row is skipped if its email, Binusian ID, or NIM / lecturer code already belongs to a user, or repeats an earlier row in the same file. The comparison follows the `user` table's collation, so case, accents and trailing spaces don't make two values different.

**Response `200`.** The file is imported even when some rows fail; each rejected or skipped row is listed with its line in the file (the header is line 1):

```json
{
  "totalParsed": 34,
  "createdCount": 25,
  "skippedCount": 2,
  "failedCount": 7,
  "importBatchId": "c1f3c6a0-8f34-4a3e-9a4f-0123456789ab",
  "errors": [
    { "line": 4, "errors": ["nim: is required"] },
    { "line": 8, "errors": ["email: must be a valid email address"] }
  ]
}
```

`importBatchId` is the UUID stamped onto every newly inserted row (`null` when `createdCount === 0`). `skippedCount` counts duplicates ("User with email or ID already exists in the system", "Duplicate record within the uploaded file", or "Skipped as duplicate during concurrent import" when two uploads race); `failedCount` counts rows that failed validation, HoP rows, and rows the database refused.

**Errors.**

| Status | `errors` |
| --- | --- |
| 400 | `No file uploaded`, `Only CSV files are allowed.`, `CSV file cannot be empty`, the UTF-8 message, `CSV file has no data rows.`, `CSV file must include a header row`, `Missing required CSV columns: …`, `Duplicate CSV columns: …`, or a CSV syntax error |
| 401 | No valid session (`Unauthorized`, or `Forbidden` for an invalid token) |
| 403 | `Forbidden`: signed in, but not as an Admin |
| 413 | `File size exceeds the 5MB limit.` |
| 500 | The error's message, or `Failed to import CSV file.` |

The admin "Manage Users" page calls these through `uploadUsersCsv` in `apps/frontend/src/app/(pages)/(admin)/manage-users/actions.tsx`, and the "Students" page (`/manage-student`) through `uploadStudentsCsv` in `apps/frontend/src/app/(pages)/(admin)/manage-student/actions.tsx`.

## GET get-student-accounts / get-staff-accounts

These read the accounts back so the UI can show what an import created. Both are ordered newest first, so a fresh import is on page 1.

**Query parameters.**

| Parameter | Default | Rules |
| --- | --- | --- |
| `search` | none | Up to 150 characters; blank means no filter. Matches part of the NIM or lecturer code, Binusian ID, email or name, ignoring case. `%` and `_` match themselves, not any character. |
| `page` | `1` | Integer, 1 or more. The rows skipped, (page − 1) × pageSize, can be at most 4294967295; a page past that gets `400`. |
| `pageSize` | `50` | Integer, 1 to 200 |
| `roleFilter` | none | Staff only: `Lecturer`, `Admin`, `SCC` or `HoP` |

**Which accounts.** Exactly the accounts local login lets in, by the same rules (`getLocalRoles` in `apps/backend/api/utils/auth/auth.ts`; the lists use its SQL version in `apps/backend/api/utils/auth/localAccountSql.ts`):

- Students: `role` is `Student`, or `user_type` is `student`.
- Staff: `role` is `Lecturer`, `Admin`, `SCC` or `HoP`, and `user_type` is NULL or `staff`.
- `user_type` is compared after trimming surrounding spaces, ignoring case, so ` Student ` counts as `student`.
- `role` must match exactly, including case and spaces. An account whose role is `admin`, `HOP` or `Student ` can't sign in, so neither list shows it. Nor does an account with any other `user_type`.

**Response `200`.** `total` is the number of matching accounts across all pages.

```json
{
  "items": [
    {
      "id": 30,
      "student_id": "2702000025",
      "name": "Oktavia Putra",
      "email": "oktavia.putra25@binus.ac.id",
      "binusian_id": "BN100000025",
      "created_at": "2026-11-15T07:30:03.481Z"
    }
  ],
  "total": 25,
  "page": 1,
  "pageSize": 2
}
```

Staff items have `lecturer_code` and `role` instead of `student_id`, plus `hop_major` (the HoP's majors, empty for other roles):

```json
{ "id": 4, "lecturer_code": "RA23-1", "name": "Roger Laurent", "email": "roger.laurent@binus.edu",
  "binusian_id": null, "role": "HoP", "created_at": "2026-11-15T07:29:46.052Z",
  "hop_major": [{ "id": 6, "name": "Computer Science" }] }
```

**Errors.** `400` with a list of problems (for example `["pageSize is Too big: expected number to be <=200"]` or `["page is too high: (page - 1) × pageSize must be at most 4294967295"]`), `401` / `403` as above, `500` `Fetch Failed`.

**Calling them from the frontend.**

```ts
const params = new URLSearchParams({ search, page: String(page), pageSize: "50" });
const response = await fetch(
  `${process.env.NEXT_PUBLIC_BACKEND_API}user/admin/get-student-accounts?${params}`,
  { credentials: "include" }
);
const result = await response.json();
if (response.ok && result.status) {
  const { items, total } = result.data;
}
```

Manage Users and the demo use these paged student and staff routes. `get-user` is for clients that need staff grouped by role: `{ scc, hop, lecturer, admin, total, page, pageSize }`. Each group holds up to `pageSize` accounts (200 by default, which is also the maximum), and `total` has the number of accounts of each role. With `roleFilter`, the other groups and their totals are `null`.

## GET get-transaction / get-student

These list the rows that the class transaction and lab roster imports create, newest first. `page` and `pageSize` follow the same rules as above, and the answer has the same `items`, `total`, `page` and `pageSize`. `search` matches part of any text column except a transaction's `location`.

## POST upload-transaction-csv / upload-student-roster-csv

Both routes accept the same `multipart/form-data` UTF-8 CSV upload (with `trustedOriginMiddleware`, `currentAdminMiddleware`, and `uploadCsv`) and return the same report shape (`totalParsed`, `createdCount`, `skippedCount`, `failedCount`, `importBatchId`, `errors`).

| Route | Required columns |
| --- | --- |
| `user/admin/upload-transaction-csv` | `term_code`, `lecturer_code`, `lecturer_name`, `course_code`, `course_name`, `class`, `location` |
| `user/admin/upload-student-roster-csv` | `student_id`, `student_name`, `term_code`, `course_code`, `class` (must start with `"L"`) |

- Each row's `term_code` (e.g. `2610` or `2620`) is resolved **per row** against Bluejack's semester list so a single CSV may span multiple semesters. If a cached semester list matches some rows and a fresh refresh for an uncached term code fails because Bluejack is unavailable, the cached rows still import and only the unverified term codes are reported per line. If no usable semester list is available (or no row matched the cache and refresh failed), the route answers `503`.
- Duplicate detection uses MySQL's `utf8mb4_unicode_ci` collation keys so accent-equivalent and case-equivalent duplicates are reported accurately.
- Non-lab classes (not starting with `"L"`), malformed/unknown `term_code`s, invalid fields, and race-dropped duplicates are reported by line number instead of silently dropped.

## Scoped DELETE routes (count, backup, confirm, 409 rollback)

Legacy `PATCH /user/admin/remove-*-excel` endpoints are retired (`404`). Removals require an admin session (`currentAdminMiddleware`), an explicit scope, and server-side count confirmation (JSON body or query parameters):

- `DELETE user/admin/users`: requires `import_batch_id`. Removes only non-privileged (`Lecturer` and `Student`) accounts from that batch — manually created accounts (`import_batch_id IS NULL`), privileged roles (`Admin`, `SCC`, `HoP`), and the caller's own account are never deleted. Preview responses include `roleCounts` and `excludedPrivilegedCounts`; attempting to confirm-delete a batch containing only privileged accounts returns `403`.
- `DELETE user/admin/class-transactions`: requires `semester_id` and/or `import_batch_id`.
- `DELETE user/admin/student-enrolments`: requires `semester_id` and/or `import_batch_id`.

Two-step flow:

1. **Preview (`confirm` omitted or `false`)**: returns `200` with `{ confirmed: false, matchingCount, snapshotToken, scope }` (plus `roleCounts` and `excludedPrivilegedCounts` on `user/admin/users`) without deleting anything or transferring row payloads. Passing `includeRows: true` (used lazily when the admin clicks **Download CSV backup**) also returns `rows` (using safe non-credential columns) so the UI can export a complete UTF-8 BOM CSV backup (with spreadsheet formula neutralization) matching the exact server scope.
2. **Confirm (`confirm: true`, `expectedCount: <integer>`, `expectedSnapshotToken: <string>`)**: omitting `expectedCount` or `expectedSnapshotToken` returns `400`. Inside a `REPEATABLE READ` transaction, verifies that the matching row count equals `expectedCount`, that the matched row ID set still matches `expectedSnapshotToken` (catching ABA add/delete swaps between preview and confirm), and deletes matched IDs in bounded chunks of 5,000 before verifying zero remaining matching rows; if anything shifted, throws `409 Conflict` inside the transaction so InnoDB rolls back and zero rows are removed.

For suggestion lists without loading full tables, `GET user/admin/user-import-batches` returns up to the 50 most recent `{ importBatchIds }` (newest first) for Manage Users. `GET user/admin/class-transaction-scopes` and `GET user/admin/student-enrolment-scopes` return `{ semesterIds, importBatchIds }` for Manage Transactions and Manage Students.

## JSON demo integration

The same accounts can be created by `POST /api/user/admin/data-tools/imports/save` after JSON preview. The demo and Manage Users read them through the account routes above. Student items additionally include nullable `major_code`; staff items include nullable `major_codes`. These retain imported source text and do not create HoP-major assignments. See [the demo guide](demo.md#account-route-integration) for the complete workflow.
