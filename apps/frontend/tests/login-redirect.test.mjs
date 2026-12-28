import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { InteractionRequiredAuthError } from "@azure/msal-browser";
import ts from "typescript";

const source = await readFile(new URL("../src/app/(pages)/login/microsoft/page.tsx", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
});
const authSource = await readFile(new URL("../src/lib/auth.ts", import.meta.url), "utf8");
const { outputText: authOutputText } = ts.transpileModule(authSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
});
const realAuth = {};
runInNewContext(authOutputText, { exports: realAuth, process });

const storedSession = { nim: "D5001", activeRole: "Admin", authMethod: "local" };
const settle = () => new Promise((resolve) => setImmediate(resolve));

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object") return [];
  return [node, ...elements(node.props?.children)];
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join("");
  if (!node || typeof node === "boolean") return "";
  return typeof node === "object" ? text(node.props?.children) : String(node);
}

/* eslint-disable @eslint-react/no-unnecessary-use-prefix -- These hooks are deterministic test doubles. */
function pageHarness(getSession, bypass = false, overrides = {}) {
  const state = [];
  const paths = [];
  const updates = [];
  let cursor = 0;
  let effect;
  let dependencies;
  let cleanup;
  let bypassCalls = 0;
  const context = {
    session: "session" in overrides ? overrides.session : storedSession,
    loading: false,
    setSession(next) { context.session = next; updates.push(next); },
  };
  const msal = {
    inProgress: "none",
    accounts: [],
    ...(overrides.msal ?? {}),
    instance: {
      async handleRedirectPromise() { return null; },
      getActiveAccount: () => null,
      ...overrides.msal?.instance,
    },
  };
  const router = { push: (path) => paths.push(path) };
  function nextState(initial) {
    const index = cursor++;
    if (!(index in state)) state[index] = initial;
    return [state[index], (next) => { state[index] = next; }];
  }
  const jsx = (type, props) => ({ type, props });
  const modules = {
    "react": {
      useState: nextState,
      useRef: (initial) => nextState({ current: initial })[0],
      useEffect(callback, nextDependencies) {
        if (!dependencies || nextDependencies.some((value, index) => value !== dependencies[index])) {
          dependencies = nextDependencies;
          effect = callback;
        }
      },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "next/link": { default: "a" },
    "next/navigation": { useRouter: () => router },
    "@azure/msal-react": { useMsal: () => msal },
    "@/app/context/AuthContext": { useAuth: () => context },
    "@/lib/auth": {
      ...realAuth,
      SSO_BYPASS_ENABLED: bypass,
    },
    "../actions": {
      getSession,
      async loginDevBypass() { bypassCalls += 1; return { success: true, data: storedSession }; },
      login: overrides.login ?? (() => { throw new Error("Unexpected Microsoft login"); }),
    },
  };
  const exports = {};
  runInNewContext(outputText, { exports, AbortController, console: { error() {} }, require(name) {
    if (!(name in modules)) throw new Error(`Unexpected import: ${name}`);
    return modules[name];
  } });
  return {
    context, msal, paths, updates,
    bypassCalls: () => bypassCalls,
    render() {
      cursor = 0;
      const tree = exports.default();
      if (effect) {
        cleanup?.();
        cleanup = effect();
        effect = undefined;
      }
      return tree;
    },
    unmount() { cleanup?.(); },
    // Opens the page again without reloading it, as the Back button does.
    revisit() {
      cleanup?.();
      cleanup = dependencies = undefined;
      state.length = 0;
    },
  };
}
/* eslint-enable @eslint-react/no-unnecessary-use-prefix */

test("a session whose cookie disappeared clears tab identity and resumes ordinary sign-in", async () => {
  for (const bypass of [false, true]) {
    let checks = 0;
    const page = pageHarness(async () => { checks += 1; return null; }, bypass);
    page.render();
    await settle();
    assert.equal(checks, 1);
    assert.deepEqual(page.updates, [null]);
    assert.deepEqual(page.paths, []);

    page.render();
    await settle();
    assert.equal(page.bypassCalls(), bypass ? 1 : 0);
    assert.deepEqual(page.paths, [bypass ? "/dashboard-admin" : "/"]);
    page.unmount();
  }
});

test("a confirmed session redirects using the backend role without installing a new object or rechecking", async () => {
  let checks = 0;
  const page = pageHarness(async () => { checks += 1; return { ...storedSession, activeRole: "Lecturer" }; });
  page.render();
  await settle();
  assert.deepEqual(page.paths, ["/dashboard-lecturer"]);
  assert.deepEqual(page.updates, []);
  page.render();
  await settle();
  assert.equal(checks, 1);
  page.unmount();
});

test("an unavailable backend returns home without clearing identity or starting another login", async () => {
  const page = pageHarness(async () => { throw new TypeError("Failed to fetch"); }, true);
  page.render();
  await settle();
  assert.deepEqual(page.paths, ["/"]);
  assert.deepEqual(page.updates, []);
  assert.equal(page.context.session, storedSession);
  assert.equal(page.bypassCalls(), 0);
  page.unmount();
});

test("leaving the sign-in page cancels revalidation and ignores late results", async () => {
  for (const result of [null, storedSession, new Error("Late network failure")]) {
    let finish;
    let signal;
    const page = pageHarness((requestSignal) => {
      signal = requestSignal;
      return new Promise((resolve, reject) => { finish = () => result instanceof Error ? reject(result) : resolve(result); });
    });
    page.render();
    await settle();
    page.unmount();
    assert.equal(signal.aborted, true);
    finish();
    await settle();
    assert.deepEqual(page.paths, []);
    assert.deepEqual(page.updates, []);
  }
});

test("leaving the sign-in page before MSAL answers starts nothing", async () => {
  let checks = 0;
  const page = pageHarness(async () => { checks += 1; return storedSession; });
  page.render();
  page.unmount();
  await settle();
  assert.equal(checks, 0);
  assert.deepEqual(page.paths, []);
});

test("session validation waits for provider bootstrap", async () => {
  let checks = 0;
  const page = pageHarness(async () => { checks += 1; return storedSession; });
  page.context.loading = true;
  page.render();
  await settle();
  assert.equal(checks, 0);
  assert.deepEqual(page.paths, []);
  page.context.loading = false;
  page.render();
  await settle();
  assert.equal(checks, 1);
  assert.deepEqual(page.paths, ["/dashboard-admin"]);
  page.unmount();
});

test("Microsoft SSO uses fresh response.idToken and falls back to interactive login on InteractionRequiredAuthError", async () => {
  const interactiveCalls = [];
  const account = { homeAccountId: "acc-1", idToken: "stale-cached-token" };
  const page = pageHarness(async () => null, false, {
    session: null,
    msal: {
      inProgress: "none",
      accounts: [account],
      instance: {
        async acquireTokenSilent() {
          throw new InteractionRequiredAuthError("consent_required");
        },
        async acquireTokenRedirect(request) {
          interactiveCalls.push(request);
        },
      },
    },
  });
  page.render();
  await settle();
  assert.equal(interactiveCalls.length, 1);
  assert.equal(interactiveCalls[0].account, account);
  assert.deepEqual(page.paths, []);
  page.unmount();
});

test("Microsoft SSO signs in the account just picked, not an earlier one MSAL remembers", async () => {
  const earlier = { homeAccountId: "earlier" };
  const picked = { homeAccountId: "picked" };
  const sentTokens = [];
  let active = null;
  const visit = async (redirectResult) => {
    const page = pageHarness(async () => null, false, {
      session: null,
      msal: {
        accounts: [earlier, picked],
        instance: {
          async handleRedirectPromise() { return redirectResult; },
          getActiveAccount: () => active,
          setActiveAccount(account) { active = account; },
          async acquireTokenSilent({ account }) { return { idToken: `token-${account.homeAccountId}` }; },
        },
      },
      async login(token) {
        sentTokens.push(token);
        return { success: true, data: storedSession, status: 200 };
      },
    });
    page.render();
    await settle();
    assert.deepEqual(page.paths, ["/dashboard-admin"]);
    page.unmount();
  };

  await visit({ account: picked }); // coming back from Microsoft
  await visit(null); // a later visit in the same tab
  active = null;
  await visit(null); // nothing picked on this page so far
  assert.deepEqual(sentTokens, ["token-picked", "token-picked", "token-earlier"]);
});

test("Microsoft SSO signs nobody in when Microsoft returns no account", async () => {
  const page = pageHarness(async () => null, false, {
    session: null,
    msal: {
      accounts: [{ homeAccountId: "earlier" }],
      instance: {
        async handleRedirectPromise() { return { account: null }; },
        setActiveAccount() {},
        async acquireTokenSilent() { return { idToken: "token-earlier" }; },
      },
    },
  });
  page.render();
  await settle();
  const alert = elements(page.render()).find((n) => n.props?.role === "alert");
  assert.equal(text(alert), "Microsoft didn't return an account. Please try signing in again.");
  assert.deepEqual(page.paths, []);
  page.unmount();
});

test("Microsoft SSO goes before a session from another tab, but only once", async () => {
  const picked = { homeAccountId: "picked" };
  const sentTokens = [];
  const page = pageHarness(async () => storedSession, false, {
    msal: {
      accounts: [picked],
      instance: {
        async handleRedirectPromise() { return { account: picked }; },
        setActiveAccount() {},
        async acquireTokenSilent({ account }) { return { idToken: `token-${account.homeAccountId}` }; },
      },
    },
    async login(token) {
      sentTokens.push(token);
      return { success: true, data: { ...storedSession, activeRole: "Student" }, status: 200 };
    },
  });
  for (let round = 0; round < 2; round += 1) {
    page.render();
    await settle();
    assert.deepEqual(sentTokens, ["token-picked"]);
    assert.deepEqual(page.paths, ["/dashboard"]);
  }

  // Another tab signs in again as the admin. MSAL still returns the same sign-in here.
  page.revisit();
  page.render();
  await settle();
  assert.deepEqual(sentTokens, ["token-picked"]);
  assert.deepEqual(page.paths, ["/dashboard", "/dashboard-admin"]);
  page.unmount();
});

test("Microsoft SSO shows an error from Microsoft and signs nobody in", async () => {
  for (const { accounts, session } of [
    { accounts: [], session: null },
    { accounts: [{ homeAccountId: "earlier" }], session: null },
    { accounts: [], session: storedSession }, // signed in from another tab
  ]) {
    const page = pageHarness(async () => storedSession, false, {
      session,
      msal: {
        accounts,
        instance: {
          async handleRedirectPromise() {
            throw new Error("access_denied: AADSTS65004: User declined to consent - Correlation ID: 1234");
          },
        },
      },
    });
    page.render();
    await settle();
    page.msal.accounts = []; // MSAL updates its list, so the page looks again
    page.render();
    await settle();
    const alert = elements(page.render()).find((n) => n.props?.role === "alert");
    assert.equal(text(alert), "Microsoft sign-in failed. Please try again.");
    assert.deepEqual(page.paths, []);
    page.unmount();
  }
});

test("Microsoft SSO shows an error state for failed login, unhandled roles, and token errors", async () => {
  const account = { homeAccountId: "acc-1", idToken: "stale-cached-token" };
  const sentTokens = [];

  // 1. Backend login failure renders an alert instead of silently redirecting to /
  const failedLogin = pageHarness(async () => null, false, {
    session: null,
    msal: {
      inProgress: "none",
      accounts: [account],
      instance: {
        async acquireTokenSilent() { return { idToken: "fresh-id-token" }; },
      },
    },
    async login(token) {
      sentTokens.push(token);
      return { success: false, message: "Microsoft account is not linked.", status: 403 };
    },
  });
  failedLogin.render();
  await settle();
  const failedTree = failedLogin.render();
  assert.deepEqual(sentTokens, ["fresh-id-token"]);
  assert.deepEqual(failedLogin.paths, []);
  assert.match(text(elements(failedTree).find((n) => n.props?.role === "alert")), /not linked/);
  failedLogin.unmount();

  // 2. Unhandled ActiveRole shows an error state instead of a blank page
  const unknownRole = pageHarness(async () => null, false, {
    session: null,
    msal: {
      inProgress: "none",
      accounts: [account],
      instance: {
        async acquireTokenSilent() { return { idToken: "fresh-id-token" }; },
      },
    },
    async login() {
      return { success: true, data: { ...storedSession, activeRole: "MysteryRole" }, status: 200 };
    },
  });
  unknownRole.render();
  await settle();
  const unknownTree = unknownRole.render();
  assert.deepEqual(unknownRole.paths, []);
  assert.deepEqual(unknownRole.updates, []);
  assert.match(text(elements(unknownTree).find((n) => n.props?.role === "alert")), /MysteryRole/);
  unknownRole.unmount();

  // 3. Unexpected token acquisition error shows a plain message without leaking raw MSAL details
  const tokenError = pageHarness(async () => null, false, {
    session: null,
    msal: {
      inProgress: "none",
      accounts: [account],
      instance: {
        async acquireTokenSilent() {
          throw new Error(
            "invalid_request: Error(s): 900144 - Timestamp: 2026-01-01 - Description: AADSTS900144 - Correlation ID: 1234"
          );
        },
      },
    },
  });
  tokenError.render();
  await settle();
  const errorTree = tokenError.render();
  assert.deepEqual(tokenError.paths, []);
  const alertMessage = text(elements(errorTree).find((n) => n.props?.role === "alert"));
  assert.equal(alertMessage, "Microsoft sign-in failed. Please try again.");
  assert.doesNotMatch(alertMessage, /invalid_request|AADSTS900144|Correlation ID/);
  tokenError.unmount();
});

test("isInteractionRequired matches InteractionRequiredAuthError, listed MSAL error codes, and rejects unrelated errors", () => {
  const { isInteractionRequired } = realAuth;

  // Real MSAL InteractionRequiredAuthError (even with an unlisted error code)
  assert.equal(
    isInteractionRequired(new InteractionRequiredAuthError("custom_code", "Prompt needed")),
    true
  );
  assert.equal(isInteractionRequired({ name: "InteractionRequiredAuthError" }), true);

  // Each listed MSAL errorCode on both Error objects and plain error-like objects
  for (const code of [
    "interaction_required",
    "consent_required",
    "login_required",
    "no_tokens_found",
  ]) {
    assert.equal(isInteractionRequired({ errorCode: code }), true, `plain object ${code}`);
    const err = Object.assign(new Error("silent token refresh failed"), {
      name: "BrowserAuthError",
      errorCode: code,
    });
    assert.equal(isInteractionRequired(err), true, `Error instance ${code}`);
  }

  // Unrelated errors and non-objects
  assert.equal(isInteractionRequired(new Error("Network timeout")), false);
  assert.equal(
    isInteractionRequired({ name: "BrowserAuthError", errorCode: "invalid_request" }),
    false
  );
  assert.equal(isInteractionRequired({ errorCode: 123 }), false);
  assert.equal(isInteractionRequired(null), false);
  assert.equal(isInteractionRequired(undefined), false);
  assert.equal(isInteractionRequired("interaction_required"), false);
});
