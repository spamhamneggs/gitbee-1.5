import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { loadActionModule } from "./helpers/loadModule.mjs";

const { switchRole, logout } = await loadActionModule(
  "../src/app/(pages)/login/actions.tsx"
);
const { MICROSOFT_LOGIN_REQUEST } = await loadActionModule("../src/lib/auth.ts");
let previousBackendApi;
beforeEach(() => {
  previousBackendApi = process.env.NEXT_PUBLIC_BACKEND_API;
  process.env.NEXT_PUBLIC_BACKEND_API = "http://localhost:5001/api/";
});
afterEach(() => {
  if (previousBackendApi === undefined) delete process.env.NEXT_PUBLIC_BACKEND_API;
  else process.env.NEXT_PUBLIC_BACKEND_API = previousBackendApi;
});
const compile = async (path) => ts.transpileModule(await readFile(new URL(`../src/${path}`, import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;
const headerCode = await compile("app/components/layout/Header.tsx");
const loginHookCode = await compile("hooks/use-microsoft-login.ts");
const session = {
  nim: "D5001", name: "STAFF", email: "staff@example.com",
  activeRole: "Lecturer", roles: ["Admin", "Lecturer"], authMethod: "sso",
};

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object") return [];
  return [node, ...elements(node.props.children)];
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join("");
  if (!node || typeof node === "boolean") return "";
  return typeof node === "object" ? text(node.props.children) : String(node);
}

// Render the complete Header with mocked hooks, and click its wired controls.
/* eslint-disable @eslint-react/no-unnecessary-use-prefix -- These hooks are deterministic test doubles. */
function headerHarness(options = {}) {
  const state = [];
  let cursor = 0;
  const updates = [];
  const paths = [];
  const microsoftLogins = [];
  let microsoftLogouts = 0;
  const context = {
    session: options.session === null ? null : { ...session, ...options.session }, loading: options.loading ?? false,
    setSession(next) { context.session = next; updates.push(next); },
  };
  const jsx = (type, props) => ({ type, props });
  const modules = {
    "react": {
      useState(initial) {
        const index = cursor++;
        if (!(index in state)) state[index] = initial;
        return [state[index], (next) => { state[index] = typeof next === "function" ? next(state[index]) : next; }];
      },
      useRef: (initial) => ({ current: initial }),
      useEffect() {},
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@/app/context/AuthContext": { useAuth: () => context },
    "@azure/msal-react": { useMsal: () => ({ accounts: [], inProgress: options.inProgress ?? "none", instance: {
      acquireTokenSilent() { throw new Error("MSAL cache is empty"); },
      async loginRedirect(request) { microsoftLogins.push(request); if (options.microsoftError) throw options.microsoftError; },
      async logoutRedirect() { microsoftLogouts += 1; if (options.microsoftError) throw options.microsoftError; },
    } }) },
    "framer-motion": { useScroll: () => ({ scrollYProgress: {} }) },
    "next/link": { __esModule: true, default: "a" },
    "next/navigation": { usePathname: () => options.pathname ?? "/dashboard-lecturer", useRouter: () => ({ push: (path) => paths.push(path) }) },
    "@/components/ui/avatar": { Avatar: "Avatar", AvatarFallback: "AvatarFallback" },
    "@/components/ui/popover": { Popover: "Popover", PopoverContent: "PopoverContent", PopoverTrigger: "PopoverTrigger" },
    "react-icons/fa": { FaUser: "FaUser" },
    "react-icons/io5": { IoLogOut: "IoLogOut" },
    "react-icons/md": { MdSupportAgent: "MdSupportAgent" },
    "@/app/(pages)/login/actions": { switchRole, logout },
    "@/lib/auth": { SSO_BYPASS_ENABLED: false, MICROSOFT_LOGIN_REQUEST, dashboardPathForRole: () => "/dashboard-admin" },
    "../Loading": { __esModule: true, default: "Loading" },
  };
  const run = (code) => {
    const exports = {};
    runInNewContext(code, { exports, console, require(name) {
      if (!(name in modules)) throw new Error(`Unexpected import: ${name}`);
      return modules[name];
    } });
    return exports;
  };
  modules["@/hooks/use-microsoft-login"] = run(loginHookCode);
  const { default: Header } = run(headerCode);
  const render = () => { cursor = 0; return Header(); };
  return {
    render, context, updates, paths, microsoftLogins,
    microsoftLogouts: () => microsoftLogouts,
    click(label) {
      const control = elements(render()).find((node) => typeof node.props.onClick === "function" && text(node).trim() === label);
      assert.ok(control, `Missing control: ${label}`);
      return control.props.onClick();
    },
  };
}
/* eslint-enable @eslint-react/no-unnecessary-use-prefix */

test("Header switches a restored SSO session with an empty MSAL cache through its role control", async (t) => {
  const switched = { ...session, activeRole: "Admin" };
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, ...options });
    return Response.json({ status: true, data: { session: switched } });
  });
  const header = headerHarness();
  await header.click("Switch to Admin");
  assert.equal(requests.length, 1);
  assert.ok(requests[0].url.endsWith("auth/session/role"));
  assert.equal(requests[0].credentials, "include");
  assert.deepEqual(header.updates, [switched]);
  assert.deepEqual(header.paths, ["/dashboard-admin"]);
  assert.equal(header.microsoftLogouts(), 0);
  assert.ok(!elements(header.render()).some((node) => node.props.role === "alert"));
});

test("logout signs out only through the backend, which expires the httpOnly cookie", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, ...options });
    return Response.json({ status: true, data: { message: "Signed out" } });
  });
  for (const authMethod of ["local", "sso"]) {
    requests.length = 0;
    const header = headerHarness({ session: { authMethod } });
    await header.click("Logout");
    assert.equal(requests.length, 1);
    assert.ok(requests[0].url.endsWith("auth/logout"));
    assert.equal(requests[0].credentials, "include");
    assert.equal(header.context.session, null);
    assert.equal(header.microsoftLogouts(), authMethod === "sso" ? 1 : 0);
    assert.ok(!elements(header.render()).some((node) => node.props.role === "alert"));
  }
});

test("failed or unreachable server logout keeps the session and says so", async (t) => {
  t.mock.method(console, "error", () => {});
  for (const failure of [
    async () => new Response(null, { status: 500 }),
    async () => { throw new TypeError("Failed to fetch"); },
  ]) {
    t.mock.method(globalThis, "fetch", failure);
    for (const authMethod of ["local", "sso"]) {
      const header = headerHarness({ session: { authMethod } });
      await header.click("Logout");
      assert.equal(header.context.session.authMethod, authMethod);
      assert.equal(header.microsoftLogouts(), 0);
      const alert = elements(header.render()).find((node) => node.props.role === "alert");
      assert.match(text(alert), /Couldn't sign out/);
    }
    globalThis.fetch.mock.restore();
  }
});

test("Microsoft logout errors stay visible after the app session and popover are gone", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 200 }));
  const header = headerHarness({ microsoftError: new Error("interaction_in_progress") });
  await header.click("Logout");
  assert.equal(header.context.session, null);
  assert.equal(header.microsoftLogouts(), 1);
  const tree = header.render();
  assert.ok(!elements(tree).some((node) => node.type === "Popover"));
  assert.match(text(elements(tree).find((node) => node.props.role === "alert")), /signed out of GitBee, but Microsoft sign-out failed/);
});

test("Login asks Microsoft to return to the page that finishes the sign-in", async () => {
  const header = headerHarness({ session: null, pathname: "/" });
  await header.click("Login");
  assert.deepEqual(header.microsoftLogins, [{
    scopes: ["openid", "profile", "email", "user.read"],
    prompt: "select_account",
    redirectStartPage: "/login/microsoft",
  }]);
});

test("Login waits until MSAL is ready, and says so when Microsoft sign-in can't open", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 200 }));
  const login = (header) => elements(header.render()).find((node) => node.type === "button" && text(node).trim() === "Login");
  const starting = headerHarness({ session: null, inProgress: "startup" });
  assert.equal(login(starting).props.disabled, true);
  await starting.click("Login");
  assert.deepEqual(starting.microsoftLogins, []);

  for (const failedLogout of [false, true]) {
    const header = headerHarness({ ...(!failedLogout && { session: null }), microsoftError: new Error("endpoints_resolution_error") });
    if (failedLogout) await header.click("Logout"); // leaves its own error behind
    assert.equal(login(header).props.disabled, false);
    await header.click("Login");
    assert.equal(header.microsoftLogins.length, 1);
    const alerts = elements(header.render()).filter((node) => node.props.role === "alert");
    assert.deepEqual(alerts.map(text), ["Couldn't open Microsoft sign-in. Please try again."]);
  }
});

test("Header keeps public navigation available while restoring identity", () => {
  const header = headerHarness({ loading: true });
  header.context.session = null;
  const tree = header.render();
  assert.ok(elements(tree).some((node) => node.type === "a" && node.props.href === "/explore"));
  assert.ok(elements(tree).some((node) => node.props.role === "status"));
  assert.ok(!elements(tree).some((node) => node.type === "button" && text(node) === "Login"));
});

test("all five role menus identify their current dashboard and use the account's initials", () => {
  for (const [activeRole, pathname] of [["Student", "/dashboard"], ["Lecturer", "/dashboard-lecturer"], ["Admin", "/dashboard-admin"], ["SCC", "/dashboard-scc"], ["HoP", "/dashboard-hop"]]) {
    const header = headerHarness({ session: { activeRole, name: "Andi Wijaya" }, pathname });
    const nodes = elements(header.render());
    assert.ok(nodes.some((node) => node.type === "nav" && node.props["aria-label"] === "Main navigation"));
    assert.ok(nodes.some((node) => node.type === "a" && node.props.href === pathname && node.props["aria-current"] === "page"));
    assert.ok(nodes.some((node) => node.type === "AvatarFallback" && text(node) === "AW"));
    assert.ok(!nodes.some((node) => node.type === "AvatarImage"));
  }
});

test("local and restored SSO role switches need only one cookie-authenticated request", async (t) => {
  const previous = process.env.NEXT_PUBLIC_BACKEND_API;
  process.env.NEXT_PUBLIC_BACKEND_API = "http://localhost:5001/api/";
  const calls = [];
  const session = {
    nim: "D5001", name: "STAFF", email: "staff@example.com",
    activeRole: "Lecturer", roles: ["Admin", "Lecturer"], authMethod: "local",
  };
  let response;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, ...options });
    if (url.endsWith("auth/session")) return new Response(null, { status: 503 });
    if (response instanceof Error) throw response;
    return response ? response.clone() : Response.json({ status: true, data: { session } });
  });
  try {
    for (const authMethod of ["local", "sso"]) {
      session.authMethod = authMethod;
      for (const role of ["Lecturer", "Admin", "SCC", "HoP", "Student"]) {
        const count = calls.length;
        assert.deepEqual(await switchRole(role), { success: true, data: session, status: 200 });
        assert.equal(calls.length, count + 1);
        assert.equal(calls.at(-1).url, "http://localhost:5001/api/auth/session/role");
        assert.equal(calls.at(-1).method, "POST");
        assert.equal(calls.at(-1).credentials, "include");
        assert.deepEqual(JSON.parse(calls.at(-1).body), { role });
      }
    }

    for (const status of [401, 403, 500]) {
      response = Response.json({ status: false, errors: "Forbidden", data: null }, { status });
      assert.deepEqual(await switchRole("Admin"), { success: false, message: "Forbidden", status });
    }
    // A success-shaped error response must not replace the current session.
    response = Response.json({ status: true, data: { ActiveRole: "Admin" } }, { status: 500 });
    assert.equal((await switchRole("Admin")).success, false);
    response = new Response("<html>Backend unavailable</html>", { status: 502 });
    assert.equal((await switchRole("Admin")).success, false);
    response = new TypeError("Failed to fetch");
    assert.equal((await switchRole("Admin")).success, false);
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_BACKEND_API;
    else process.env.NEXT_PUBLIC_BACKEND_API = previous;
  }
});
