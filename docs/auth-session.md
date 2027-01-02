# Task 6.2: unified frontend session

AuthContext exposes `session`, `setSession` and `loading`. Both SSO and local
sessions use the same identity shape:

```ts
interface Session {
  nim: string;
  name: string;
  email: string;
  activeRole: string;
  roles: string[];
  authMethod: "sso" | "local";
}
```

On mount, the provider requests `GET /api/auth/session` with credentials and
caching disabled. The backend verifies the session signature, expiry and
credential version, checks current role membership for known users, and returns only
identity fields. All session guards reject stale membership, selected roles,
NIMs, local email addresses and Microsoft identity bindings with 401, so the
user must sign in again. SSO and local login use the same role and NIM rules for
matched database accounts; unrecognized account roles return 403 without
issuing a cookie. Microsoft login requires a pre-provisioned account bound to
the token's tenant and immutable subject; a missing or mismatched binding
returns 403 without issuing a cookie. The backend does not combine a new role
with the old identity. A missing or invalid session also returns 401. Every
rejection from `/auth/session` expires any presented session cookie, including
httpOnly cookies. SSO sessions may keep a Microsoft email alias that differs
from the local account email only while their tenant and subject match the
stored binding.

Bootstrap has a ten-second request deadline using `AbortController` and a timer,
including browsers without `AbortSignal.any` or `AbortSignal.timeout`. Public
content and MSAL mount immediately. Header identity controls and the student and
lecturer pages wait for restoration; protected content stays gated when signed
out. On failure, public content and login controls remain available with an
error message and a Retry button. Installing or clearing a session through the
stable setter aborts any pending bootstrap, clears its error, and ignores late
results. Cleanup cancels the request, timer and abort listener.

Successful login and role-switch responses include the canonical identity at
`data.session`, alongside the fields older clients expect. Context updates from
that cookie-setting response without a second request. Every login method uses
`POST /api/auth/session/role` with its verified cookie to switch roles, including
SSO sessions restored in a tab with no MSAL account cache. Switching preserves
the authentication method and cookie expiry. The legacy `/auth/login-local/role`
route uses the same handler and expiry rule, retaining its response fields.
AuthContext never stores a Microsoft token. Logout calls `POST /api/auth/logout`
to expire the configured cookie on the server before clearing context and, for
SSO sessions, signing out through MSAL. This also works with httpOnly cookies.
The logout request has a ten-second deadline. The cookie is httpOnly, so only
the backend can expire it: if the logout request fails or the backend is
unreachable, the header keeps the session and shows an error. A
Microsoft sign-out failure after app logout is reported outside the signed-in
popover, which is already gone.

MSAL returns to the page where a login started unless told otherwise, but only
`/login/microsoft` exchanges Microsoft's answer for a GitBee session. The
header's Login button and the landing page's "Submit a project" therefore use
`MICROSOFT_LOGIN_REQUEST` (`lib/auth.ts`), which names that page. The page signs
in the account Microsoft just returned and makes it MSAL's active account: MSAL
remembers every account picked in the tab, so the first one can be someone
else's. An error from Microsoft is shown and signs nobody in. Sign-in through
Windows accounts (MSAL's platform broker, on by default since 5.32) is switched
off in `MsalProviderWrapper.tsx`.

## Session cookie (task 5.9)

The backend sets the session cookie under `COOKIE_NAME` (`gitbee_token` when
unset; the env examples set `__Host-gitbee_token`, the demo launcher
`__Host-gitbee_demo_token`) with `HttpOnly`, `Secure`, `SameSite=Lax` and
`Path=/`, and clears it with the same attributes on logout and on every
rejected session (GB-04, #26). Every response that sets or clears it is
`Cache-Control: no-store`. One helper, `api/utils/auth/sessionCookie.ts`,
sets, reads and clears it, and every path uses the same name and default;
Microsoft login no longer fails when `COOKIE_NAME` is unset (AR-02, #41).
`pnpm env:sync` copies the name to the frontend as `NEXT_PUBLIC_COOKIE_NAME`.
The backend refuses to start if `COOKIE_NAME` isn't a valid cookie name,
instead of failing every login.

- **httpOnly:** browser code can't read the cookie. The frontend gets identity
  from `GET /api/auth/session` and never decodes the cookie, and no longer uses
  `js-cookie`.
- **Secure:** browsers send the cookie only over HTTPS, and accept it from
  `http://localhost`, so local development works unchanged. For another
  plain-HTTP setup, such as a LAN address or older Safari, set
  `COOKIE_SECURE=false` with a name that has no `__Host-` prefix, such as
  `gitbee_token`; the demo launcher's `--safari` does this. Production
  (`NODE_ENV=production`) ignores `COOKIE_SECURE` and always sets `Secure`, and
  so does a `__Host-` or `__Secure-` name, which browsers drop without it.
- **`__Host-` name (the env examples' `__Host-gitbee_token`):** the browser
  refuses the cookie from any other subdomain. Without the prefix, a page on
  another subdomain of the same site could plant its own `gitbee_token` (for
  example with `Path=/api`, which browsers send first), and the backend would
  read that one, signing the user in to the planter's account. Browsers accept
  a `__Host-` cookie only with `Secure`, `Path=/` and no `Domain`, which is how
  the backend sets it.
- **SameSite=Lax:** the cookie isn't sent with requests started by other sites,
  but is still sent when someone follows a link to GitBee.
- **No Domain:** only the backend's host name gets the cookie, on any port. The
  proxy can read it only when the frontend is served from that same host name,
  as it is locally (`localhost` on both ports), which also makes them the same
  site.
- **No Microsoft token:** the session JWT no longer carries a Microsoft-token
  claim, not even an empty one, and the login response's `MicrosoftToken` field
  is always empty. Switching roles on an older cookie drops the claim.
- **Cookies issued before 5.9:** they were set readable by page scripts, and
  browsers keep a cookie's attributes until it's replaced. The first
  `GET /api/auth/session` with one, which every page load makes, replaces it
  with a hardened copy: same identity and expiry, no Microsoft-token claim. The
  copy is never replaced again, and a bearer token never gets a cookie.
- **Proxy:** `src/proxy.tsx` verifies the session cookie's `HS256` signature
  with `jose` against `JWT_SECRET` (failing closed if `JWT_SECRET` is missing
  or `"change-me"`) before admitting protected pages (GB-15, #37, #102). The
  backend still verifies the session, `credential_version`, and role on every
  API request (task 5.7).
- **Logging:** nothing logs tokens, decoded payloads, roles or access decisions
  (GB-14, #36).

## Cross-site requests (login CSRF)

SameSite=Lax stops the browser from sending the cookie with another site's
POST, but not from storing one. Without a guard, a page on another site could
auto-submit an HTML form to `POST /api/auth/login` with the attacker's own
Microsoft ID token (or to `/login-local` with the attacker's password, outside
production), and the browser would keep the cookie the response sets: the
victim is signed in to the attacker's account. So every auth route that sets or
clears the cookie (`/login`, `/login-local`, `/login-dev`, `/session/role`,
`/login-local/role`, `/change-password`, `/logout`) first runs
`api/middlewares/sameOriginJsonMiddleware.ts`:

- **Origin:** a request with an `Origin` header must come from `WEB_URL`, or it
  gets 403. That also refuses pages on other subdomains of the same site, and
  `Origin: null` (sandboxed frames, form posts redirected across origins). With
  `WEB_URL` unset or not an absolute URL, no origin is trusted.
- **Body:** a request must send `Content-Type: application/json`, or no
  Content-Type and no body; anything else gets 415. An HTML form always sends a
  urlencoded, multipart or text/plain Content-Type, even when it's empty, and a
  page on another origin can send JSON only after a CORS preflight, which only
  `WEB_URL` passes. The frontend's logout and dev login send no body and no
  Content-Type.

Requests without an `Origin` header, such as curl or scripts, skip the Origin
check: they can't put a cookie in someone else's browser. A new POST route in
`authRoutes.ts` needs the same middleware, and `tests/loginCsrf.test.ts` fails
until the route is added to its table.

The same Origin check (`api/middlewares/trustedOriginMiddleware.ts`) runs first
on the four admin upload routes (`/api/user/admin/upload-*`), before they read
the file. They take a multipart body, which a form can send, and a page on
another subdomain of the same site gets the admin's SameSite=Lax cookie sent
with its form posts. `tests/uploadOrigin.test.ts` fails if any route parses an
upload without checking the origin first.

The other POST routes have no Origin check. A form from another subdomain of
the same site still carries the cookie to them, but its body arrives unparsed:
the backend parses JSON and no urlencoded, text or multipart body outside the
upload routes, so validation refuses the request before any database work.
Adding a form-body parser would expose these routes, for example letting such a
page set a user's password with an admin's cookie. `tests/sameSiteForms.test.ts`
fails if a form changes anything on any POST route, or if `api/` parses a form
body.

## Compatibility and rollout

Deploy the backend before the frontend. Existing login and local role-switch response bodies remain compatible with
older frontend versions. New cookies include `authMethod`; the session endpoint
also accepts older cookies, inferring their method from the existing
Microsoft-token claim. Every Microsoft user, including students, must have a
pre-provisioned GitBee account binding; a missing binding is rejected, and
mutable email claims are not used to resolve or onboard SSO identities. The SSO
session verification version is incremented to invalidate earlier SSO cookies.
Users must sign in again; local sessions and local role switching remain
compatible. Deploy the identity-binding database migration before enabling
verified Microsoft login. Rollback consists of restoring the previous
application version after checking session invalidation.

### Microsoft SSO deployment prerequisite

Before enabling verified Microsoft login, provision the backend with
`MICROSOFT_TENANT_ID`, `MICROSOFT_CLIENT_ID`, and
`MICROSOFT_ALLOWED_TENANT_IDS`. `MICROSOFT_ALLOWED_TENANT_IDS` is a comma-
separated allowlist of tenant GUIDs; for a GUID-based
`MICROSOFT_TENANT_ID`, `pnpm env:sync` derives the allowlist from that GUID.
For `common` or `organizations`, explicitly list every tenant that may sign in.
Existing deployments that only set `NEXT_PUBLIC_TENANT_ID` and
`NEXT_PUBLIC_CLIENT_ID` must synchronize or set the corresponding backend
variables before the backend rollout. Before an existing GitBee account can
sign in with Microsoft, an administrator must provision its Microsoft tenant
GUID (`tid`) and Entra Object ID (`oid`) in `microsoft_tenant_id` and
`microsoft_subject`, respectively. The frontend requests the OIDC `profile`
scope so Entra includes `oid`; the verifier rejects tokens without it.

All Microsoft users, including students, must have a pre-provisioned GitBee
account binding. Automatic SSO onboarding is disabled because an email claim
does not establish ownership of a GitBee account. This release does not
provide self-service account linking. An administrator must verify the user's
identity through a trusted process, obtain `tid` and `oid` from a verified
Microsoft ID token, map them to the intended GitBee user by its immutable
database ID, and bind them with a parameterized update such as:

```sql
UPDATE `user`
SET microsoft_tenant_id = ?, microsoft_subject = ?
WHERE id = ?
  AND microsoft_tenant_id IS NULL
  AND microsoft_subject IS NULL;
```

Confirm exactly one row was updated for each account. Never derive the binding
from an email address or unverified, user-submitted token data.
Apply the schema change before deploying the backend with
`pnpm --filter ./apps/backend exec prisma migrate deploy --config ./api/prisma.config.ts`
(use `pnpm --filter ./apps/backend exec prisma migrate dev --config ./api/prisma.config.ts`
for local development).

Deletion or removal/change of a user's Microsoft tenant/subject binding
invalidates existing SSO sessions. Every SSO cookie must include a `userId` and
tenant/subject pair matching the current database row; cookies without a user
ID or with a missing or changed binding are rejected by protected routes.

Task 5.9 changes no database data and invalidates no sessions. Local cookies
and SSO cookies issued since task 5.8 keep working until they expire; the next
page load replaces each with a hardened copy without the empty Microsoft-token
claim 5.8 cookies carry. Deploy the backend before the frontend: the new
frontend no longer removes the cookie itself, so it needs the backend's logout
to expire it. The env examples use the `__Host-` name, but an existing `.env`
keeps its own `COOKIE_NAME`, or the `gitbee_token` default without one. To
adopt it there, set `COOKIE_NAME` and run `pnpm env:sync` (or rebuild the
frontend image, which bakes in `NEXT_PUBLIC_COOKIE_NAME`); everyone signs in
again once, because the old cookie name is no longer read.

## Verification

`pnpm test` covers session identity, existing and new cookies, cookie-only local
and SSO role switches, canonical login responses, stale membership and identity,
bootstrap timeout/retry/cancellation, older browser abort APIs, credential
revocation, missing/expired/forged sessions, server logout with an httpOnly cookie,
and the header's role switch and logout controls with mocked hooks.
`tests/sessionCookie.test.ts` checks the cookie attributes, `no-store` and
expiry on every response that sets or clears the cookie, `COOKIE_SECURE`, the
`__Host-` prefix, the cookie name and its startup check, the absence of the
Microsoft token, the upgrade of cookies issued before 5.9, and that nothing
else in `api/` writes cookies. `scripts/tests/envConfig.test.mjs` checks that
the env examples give the backend and frontend the same `__Host-` cookie name.
`tests/loginCsrf.test.ts` checks that
urlencoded, multipart and text/plain posts to each auth route, from another
origin or with no `Origin` header, are refused without a `Set-Cookie`, that
JSON from another origin is refused, and that the frontend's JSON and bodyless
requests still sign in, switch roles and log out. `tests/corsPreflight.test.ts`
checks that the CORS preflight from `WEB_URL` allows credentials and only GET,
POST, PUT and PATCH, that those cover every method the API routes use, and that
`api/index.ts` uses that config (`api/utils/http/corsOptions.ts`).
`tests/uploadOrigin.test.ts` checks that the upload routes refuse other origins,
the same site's other subdomains included, before reading the file, that they
still import what the frontend uploads from `WEB_URL`, and that the check comes
before every upload parser in the API, nested routers included.
`tests/sameSiteForms.test.ts` checks that urlencoded, multipart, text/plain and
bodyless posts from another subdomain change nothing on any POST route under
each role's session, and that nothing in `api/` parses a form body. The
frontend's `tests/auth-routes.test.mjs` checks that only the Next proxy reads
or decodes the cookie. `tests/microsoft-login.test.mjs`,
`tests/role-switch.test.mjs` and `tests/login-redirect.test.mjs` check where the
Login buttons ask Microsoft to return, which account is signed in, that an error
from Microsoft signs nobody in, and that sign-in through Windows is off. Session
responses and requests use `no-store`. Tests need no Microsoft account or running
database; the existing optional MySQL suites still require `TEST_DATABASE_URL`.

For a manual check, sign in through either method, switch an assigned role,
reload to confirm identity restoration, and log out. Confirm the cookie is
removed and reloading stays signed out. In the browser's developer tools, the
cookie should show HttpOnly, Secure and SameSite=Lax, and `document.cookie`
should not include it. For SSO, start from the landing page with the production
login (`NEXT_PUBLIC_ENABLE_LOCAL_LOGIN=false`), also after picking an account
without GitBee access first, and switch roles in a new tab with an empty MSAL
cache. With the backend unavailable, confirm bootstrap stops loading and Retry
restores the session when the backend returns.
