# GitBee (monorepo)

## CSV database demo

Run `npm run demo` after installing the app dependencies. The demo creates a
separate `gitbee_demo` database, seeds synthetic accounts/projects, and opens
an admin workspace for file validation, account import, live database rows,
and schema relationships. See [the demo guide](docs/demo.md) for setup,
credentials, sample files, and a presentation walkthrough.

| App      | Dir             | Stack                    | Port |
| -------- | --------------- | ------------------------ | ---- |
| Backend  | `apps/backend`  | Express + Prisma (MySQL) | 5000 |
| Frontend | `apps/frontend` | Next.js                  | 8000 |

## Quick start (Docker, recommended)

For an existing database, complete the baseline steps below before starting the backend.

```bash
# create the shared env once, then set MYSQL_ROOT_PASSWORD and JWT_SECRET
cp .env.example .env
# generate strong random values (or use Node: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
openssl rand -hex 24   # -> MYSQL_ROOT_PASSWORD
openssl rand -hex 32   # -> JWT_SECRET
pnpm env:sync

# first boot only; seed the fresh DB (seed wipes tables, never runs by default)
SEED_ON_BOOT=true docker compose up --build
# normal boots
docker compose up
```

- Frontend is on <http://localhost:8000>
- Backend is on <http://localhost:5001/api/> (host port 5001, macOS AirPlay usually squats on 5000).

## Local dev (host servers, Docker MySQL)

The app servers run on the host, but MySQL still comes from Docker:

```bash
cp .env.example .env
# set MYSQL_ROOT_PASSWORD (e.g. `openssl rand -hex 24`) and JWT_SECRET (e.g. `openssl rand -hex 32`) in .env
pnpm env:sync
docker compose up mysql   # database `gitbee` on :3306
pnpm install
pnpm --filter gitbee_backend exec prisma migrate deploy --config ./api/prisma.config.ts
pnpm dev:backend   # tsx watch on :5001 (run in a separate terminal)
pnpm dev:frontend  # next dev on :8000
```

**Skipping Microsoft SSO.** Set `BYPASS_SSO=true` in the root `.env` and run `pnpm env:sync`. Logging in then signs you in as a local dev admin (`dev-bypass@gitbee.local`, roles Admin and Lecturer), created on first use, instead of redirecting to Microsoft. It only works with the host dev servers above: production builds ignore the flag, so it never applies in Docker. To work as a student, use the local password login with seeded dummy students (see [Dummy data](#dummy-data)).

## Database migrations

Docker startup runs `prisma migrate deploy`. The `0_init` migration captures the
complete schema previously managed with `prisma db push` and replaces the partial
`20241007122240_project_table` migration. Fresh databases apply it normally.

For each existing database created with `db push`, point `apps/backend/.env` at
that database and run these commands once from the repository root, before
starting the backend:

```bash
docker compose up -d mysql  # when using the local Docker database
# Must report no difference (exit code 0) before resolving the baseline.
pnpm --filter gitbee_backend exec prisma migrate diff --from-config-datasource --to-schema ./api/prisma/schema.prisma --config ./api/prisma.config.ts --exit-code
pnpm --filter gitbee_backend exec prisma migrate resolve --applied 0_init --config ./api/prisma.config.ts
pnpm --filter gitbee_backend exec prisma migrate status --config ./api/prisma.config.ts
```

`resolve --applied` records the baseline without executing its SQL or changing
application data. If the diff reports changes, reconcile them before resolving;
do not reset or seed a database whose data must be preserved.

The baseline was generated with Prisma 7's `--to-schema` option:

```bash
pnpm --filter gitbee_backend exec prisma migrate diff --from-empty --to-schema ./api/prisma/schema.prisma --config ./api/prisma.config.ts --script --output ./api/prisma/migrations/0_init/migration.sql
```

For future schema changes, create a migration with
`pnpm --filter gitbee_backend exec prisma migrate dev --name <name> --config ./api/prisma.config.ts`
against a development database. Commit its SQL and deploy with `prisma migrate deploy`.

## Local account credentials

Administrators can create staff accounts with an initial local password using `POST /api/user/admin/insert-user`:

```json
{
  "lecturer_code": "D5001",
  "email": "lecturer@example.com",
  "name": "Lecturer Name",
  "role": "Lecturer",
  "password": "initial-password"
}
```

The same administrator role can set or reset an existing account's password with `POST /api/user/admin/set-password`, using `{ "id": 123, "password": "new-password" }`. Both operations require an admin session and passwords must contain at least eight characters.

An authenticated local user can change their own password with `POST /api/auth/change-password`, using `{ "currentPassword": "old-password", "newPassword": "new-password" }`. Passwords are hashed in the backend; credential hashes are never included in API responses.

## Dummy data

Generators in `apps/backend/api/prisma/dummy/` produce any number of students and staff, with no network access. Students rotate through the majors CS, GAT, MAT, DS and CYBER. Staff rotate through the roles Lecturer, Admin, SCC and HoP, so together the files cover all five roles. Output is reproducible for a given `--seed`, and every generated user has the password `GitbeeDummy#2026`.

**Sample CSVs.** `apps/backend/samples/students.csv` (25 students) and `staff.csv` (12 staff) are ready to upload to `POST /api/user/admin/upload-student-csv` and `upload-staff-csv`; `GET /api/user/admin/get-student-accounts` and `get-staff-accounts` list what was imported (see [User CSV import API](docs/user-csv-import-api.md)). Each file also has deliberately broken rows mixed in, which the error report should flag:

- missing required fields, invalid emails, an over-long name, an unknown role, and a row with several problems at once
- rows with too few or too many fields
- duplicates of an earlier row's NIM, email, lecturer code or Binusian ID (rejected at import)

The staff file's HoP rows are valid but are also rejected for now, because majors have no codes yet. Regenerate the samples, or write bigger files, with:

```bash
pnpm --filter gitbee_backend dummy:csv                                    # rewrite apps/backend/samples
pnpm --filter gitbee_backend dummy:csv --students 500 --staff 50 --out ./tmp-csv
pnpm --filter gitbee_backend dummy:csv --students 500 --valid-only --out ./tmp-csv
```

**Seeding the database.** Set `SEED_DUMMY_STUDENTS` and/or `SEED_DUMMY_STAFF` and the seed adds that many generated users after the fixed seed data, through the same validation and import as a CSV upload. HoPs are skipped, for the same reason as above.

```bash
SEED_ON_BOOT=true SEED_DUMMY_STUDENTS=200 SEED_DUMMY_STAFF=40 docker compose up --build
```

## Tests

`pnpm test` runs every test without a database. Tests that need real MySQL behaviour, such as how the `user` table's collation treats duplicate IDs, are skipped unless `TEST_DATABASE_URL` points at a migrated database. Use a separate database: the tests add and then delete their own rows, but never point them at real data.

Task 4.5 adds frontend protected-route and role-switch tests to this command, plus a five-role backend middleware matrix. With `TEST_DATABASE_URL` set, it also checks real local credential login, cookie renewal, role switching and session revocation. See [Local auth verification](docs/local-auth-verification.md) for the access matrix, browser checklist and verification limits.

```bash
# Assumes MYSQL_ROOT_PASSWORD is set in your shell (or loaded from .env)
docker compose up -d mysql
docker exec -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" gitbee-mysql mysql -uroot -e "CREATE DATABASE IF NOT EXISTS gitbee_test"
DATABASE_URL="mysql://root:${MYSQL_ROOT_PASSWORD}@localhost:3306/gitbee_test" pnpm --filter gitbee_backend exec prisma migrate deploy --config ./api/prisma.config.ts
TEST_DATABASE_URL="mysql://root:${MYSQL_ROOT_PASSWORD}@localhost:3306/gitbee_test" pnpm test
```

## Backend layout

Each API resource has one router, one handler and one or more services, named after the resource:

- `api/routes/<resource>/<resource>Routes.ts` lists every path under `/api/<resource>`, including role-specific ones such as `/project/hop/dashboard`, with their middleware. `api/routes/Routes.ts` mounts the routers.
- `api/handlers/<resource>/<resource>Handler.ts` validates the request with Zod, calls a service and sends the response. Handlers don't query the database.
- `api/services/<resource>/` holds the Prisma queries and business rules. A service throws `ServiceError(message, status)` for an expected failure, and the handler sends that message and status.

A list that grows with the data is paged (`api/utils/paging/paging.ts`). It takes `page` and `pageSize` and answers `{ items, total, page, pageSize }`, where `total` counts the matches on all pages. A `pageSize` over the maximum gets a `400`.

- Project lists (`/project/all`, `/project/lecturer/all-reviewed` and the three dashboards): 20 per page, at most 50.
- Accounts, class transactions and enrolments: 50 per page, at most 200 (see [the import API](docs/user-csv-import-api.md)).
- A dashboard answers one of its lists, named by `list`, along with the counts of all of them. The admin's lists are `submitted` (the default), `graded`, `reviewed` and `outstanding`; SCC and HoP have `not reviewed` (the default) and `reviewed`.
- End the `orderBy` of a paged query with a unique column. Without one, a row can show up on two pages and another on none.

`tests/routeTable.test.ts` lists every route, so adding, removing or renaming one is a reviewed change.

## Env wiring

Use the root `.env` as the shared source of truth for this monorepo.

- Run `pnpm env:sync` after changing the root `.env`.
- The script generates `apps/backend/.env` and `apps/frontend/.env.local`.
- **Required secrets (no defaults):** `JWT_SECRET` and `MYSQL_ROOT_PASSWORD` are intentionally left blank in `.env.example` and required by `docker-compose.yml` and `pnpm env:sync`. Generate strong random values before starting the stack:
  - `openssl rand -hex 32` for `JWT_SECRET` (or `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
  - `openssl rand -hex 24` for `MYSQL_ROOT_PASSWORD` (hex is URL-safe for `DATABASE_URL`)
  - In production (`NODE_ENV=production`), the backend fails fast at startup if `JWT_SECRET` is missing, shorter than 32 characters, low-entropy, or a placeholder (`change-me`), or if `DATABASE_URL` has an empty password or the legacy default `admin`. To replace values from an older template, see [Moving off the old `admin` password](#moving-off-the-old-admin-password).
- Backend CORS trusts `WEB_URL`.
- The session cookie (`COOKIE_NAME`) is httpOnly, `SameSite=Lax` and secure, so page scripts can't read it and browsers send it only over HTTPS. Browsers make an exception for `http://localhost`, so local dev works as is. The env examples name it `__Host-gitbee_token`: with that prefix, browsers refuse a session cookie that another subdomain tries to plant. For another plain-HTTP setup, such as a LAN address or Safari, set `COOKIE_NAME=gitbee_token` and `COOKIE_SECURE=false` (`COOKIE_SECURE` is ignored in production and for a `__Host-` name). The frontend asks `GET /api/auth/session` who is signed in; only its Next proxy reads the cookie, for page redirects.
- Calls to Bluejack (`BLUEJACK_API`) and Atlantis (`ATLANTIS_API`, Microsoft sign-in only) share one client that gives up on any call after 5 seconds. Within those 5 seconds, a GET that gets a 502, 503 or 504 or loses its connection is tried once more. Semester lookups are cached for an hour, but only answers with the semester fields GitBee reads. After the hour, Bluejack is asked again, and the old answer is still used for as long as those calls fail. A CSV class-transaction or lab-roster import whose semester isn't in the cached list asks Bluejack once more; if Bluejack can't be reached, any rows whose semesters matched the cache still import while unverified term codes are reported per line, and if no usable cache covers the file the import answers `503` rather than rejecting the CSV as malformed. TLS certificates are always verified; if a dev instance uses a private CA, point `EXTERNAL_API_CA_FILE` at its certificate (PEM or DER) to trust it for those calls only, alongside the CAs Node already trusts. The backend won't start if that file has no usable certificate.
- Frontend calls `${NEXT_PUBLIC_BACKEND_API}` through `apiFetch` (`buildApiUrl` appends a trailing slash if omitted).
- `NEXT_PUBLIC_*` values are baked in at frontend build time, so rebuild the frontend image after changing them for Docker.

### Moving off the old `admin` password

A `.env` made from an older template has `admin` in `MYSQL_ROOT_PASSWORD`, `DATABASE_URL` and `DATABASE_URL_DOCKER`, and `pnpm env:sync` refuses it in any of the three. MySQL reads `MYSQL_ROOT_PASSWORD` only when its volume is new, so an existing database keeps the old password until you change it there too:

1. In the root `.env`, set new values for `MYSQL_ROOT_PASSWORD` and `JWT_SECRET`, and clear `DATABASE_URL` and `DATABASE_URL_DOCKER`.
2. Start MySQL and open a prompt with the old password (`admin`):

   ```bash
   docker compose up -d mysql
   docker exec -it gitbee-mysql mysql -uroot -p
   ```

3. Change the password to the new `MYSQL_ROOT_PASSWORD`. This keeps the data:

   ```sql
   ALTER USER 'root'@'localhost' IDENTIFIED BY '<new>', 'root'@'%' IDENTIFIED BY '<new>';
   ```

4. Run `pnpm env:sync`, then `docker compose up`.

### Shared variables

The root `.env.example` includes the shared settings for the full stack:

- database: `MYSQL_ROOT_PASSWORD`, `MYSQL_DATABASE`, `MYSQL_PORT`
- backend: `BACKEND_PORT`, `BACKEND_CONTAINER_PORT`, `DATABASE_URL`, `DATABASE_URL_DOCKER`, `WEB_URL`, `JWT_SECRET`, `COOKIE_NAME`, `COOKIE_SECURE`, `BLUEJACK_API`, `ATLANTIS_API`, `EXTERNAL_API_CA_FILE`
- frontend: `FRONTEND_PORT`, `NEXT_PUBLIC_BACKEND_API`, `NEXT_PUBLIC_CLIENT_ID`, `NEXT_PUBLIC_TENANT_ID`, `NEXT_PUBLIC_REDIRECT_URI`, `NEXT_PUBLIC_POST_LOGOUT_REDIRECT_URI`, `NEXT_PUBLIC_CACHE_LOCATION`
- docker behavior: `SEED_ON_BOOT`
- seed: `SEED_DUMMY_STUDENTS`, `SEED_DUMMY_STAFF` (extra generated users, default 0)
- local dev: `BYPASS_SSO` (default false; synced to the frontend as `NEXT_PUBLIC_BYPASS_SSO`, while `COOKIE_NAME` is synced as `NEXT_PUBLIC_COOKIE_NAME`)

### Notes on app-specific env files

- `apps/backend/.env.example` now lists every backend variable currently used in code.
- `apps/frontend/.env.example` matches the public variables used by the MSAL and API client setup.
- `NEXT_PUBLIC_TENANT_ID` is used as the MSAL `authority`, so it should contain the full Microsoft authority URL, not only a raw tenant id.

## Notes

- One `pnpm install` at root (pnpm workspaces, `pnpm-workspace.yaml`). Single
  `pnpm-lock.yaml`; new clones must run `pnpm install` locally too, or the
  backend dev volume mount hides the image's dependencies.
- `apps/backend/docker-compose.yml` was removed; the root `docker-compose.yml` owns local orchestration.
- Never run the backend seed against a real database, it deletes all rows first.

## Acknowledgements

This monorepo combines and extends two earlier projects by Timothy Darren, Kelson, and Nicholas Chandra:

- [Aliux7/gitbee](https://github.com/Aliux7/gitbee) (frontend)
- [darrzx/gitbee-backend](https://github.com/darrzx/gitbee-backend) (backend)
