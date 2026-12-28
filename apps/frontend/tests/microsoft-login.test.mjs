import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const jsx = (type, props) => ({ type, props });

// Run a source file with the given modules in place of its imports.
async function load(path, modules = {}) {
  const source = await readFile(new URL(`../src/${path}`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const exports = {};
  runInNewContext(outputText, { exports, process, console: { error() {} }, require(name) {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
    if (!(name in modules)) throw new Error(`Unexpected import: ${name}`);
    return modules[name];
  } });
  return exports;
}

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object") return [];
  return [node, ...elements(node.props?.children)];
}

/* eslint-disable @eslint-react/no-unnecessary-use-prefix -- These hooks are deterministic test doubles. */
// The landing page's first screen, with the real login hook.
async function heroHarness({ bypass = false, inProgress = "none", loginRedirect } = {}) {
  const state = [], paths = [];
  let cursor = 0;
  const react = {
    useEffect() {},
    useState(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = initial;
      return [state[index], (next) => { state[index] = next; }];
    },
  };
  const { Hero } = await load("app/components/home/Hero.tsx", {
    react,
    "framer-motion": {
      motion: new Proxy({}, { get: (_target, tag) => tag }),
      useMotionValue: () => 0, useScroll: () => ({}), useTransform: () => 1,
    },
    "next/image": { __esModule: true, default: "img" },
    "react-use-measure": { __esModule: true, default: () => [null, { height: 0 }] },
    "@/app/context/AuthContext": { useAuth: () => ({ session: null }) },
    "@/hooks/use-microsoft-login": await load("hooks/use-microsoft-login.ts", {
      react,
      "next/navigation": { useRouter: () => ({ push: (path) => paths.push(path) }) },
      "@azure/msal-react": { useMsal: () => ({ inProgress, instance: { loginRedirect } }) },
      "@/lib/auth": { ...await load("lib/auth.ts"), SSO_BYPASS_ENABLED: bypass },
    }),
    "../../utlis/splitStringUsingRegex": { __esModule: true, default: (value) => [...value] },
  });
  const find = (role) => { cursor = 0; return elements(Hero()).find((node) => node.props?.role === role); };
  return { paths, button: () => find("button"), alert: () => find("alert")?.props.children };
}
/* eslint-enable @eslint-react/no-unnecessary-use-prefix */

test("Submit a project on the landing page asks Microsoft to return to the page that finishes the sign-in", async () => {
  const requests = [];
  const hero = await heroHarness({ async loginRedirect(request) { requests.push(request); } });
  hero.button().props.onClick();
  hero.button().props.onKeyDown({ key: "Enter", preventDefault() {} });

  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.deepEqual({ ...request, scopes: [...request.scopes] }, {
      scopes: ["openid", "profile", "email", "user.read"],
      prompt: "select_account",
      redirectStartPage: "/login/microsoft",
    });
  }
});

test("Submit a project uses the development login while that is on, even if MSAL isn't ready", async () => {
  const hero = await heroHarness({ bypass: true, inProgress: "startup", loginRedirect() { assert.fail("asked Microsoft"); } });
  assert.equal(hero.button().props["aria-disabled"], false);
  await hero.button().props.onClick();
  assert.deepEqual(hero.paths, ["/login/microsoft"]);
});

test("Submit a project waits until MSAL is ready, and says so when Microsoft sign-in can't open", async () => {
  const starting = await heroHarness({ inProgress: "startup", loginRedirect() { assert.fail("asked Microsoft too early"); } });
  assert.equal(starting.button().props["aria-disabled"], true);
  await starting.button().props.onClick();
  assert.equal(starting.alert(), undefined);

  let offline = true;
  const hero = await heroHarness({ async loginRedirect() { if (offline) throw new Error("endpoints_resolution_error"); } });
  assert.equal(hero.button().props["aria-disabled"], false);
  await hero.button().props.onClick();
  assert.equal(hero.alert(), "Couldn't open Microsoft sign-in. Please try again.");
  offline = false;
  await hero.button().props.onClick();
  assert.equal(hero.alert(), undefined);
});

test("Submit a project shows no error to someone who goes back from Microsoft or clicks twice", async () => {
  for (const errorCode of ["user_cancelled", "interaction_in_progress"]) {
    const hero = await heroHarness({ async loginRedirect() { throw Object.assign(new Error(errorCode), { errorCode }); } });
    await hero.button().props.onClick();
    assert.equal(hero.alert(), undefined, errorCode);
  }
});

test("MSAL keeps accounts across page loads and doesn't sign in through Windows accounts", async (t) => {
  const cacheLocation = process.env.NEXT_PUBLIC_CACHE_LOCATION;
  delete process.env.NEXT_PUBLIC_CACHE_LOCATION;
  t.after(() => { if (cacheLocation !== undefined) process.env.NEXT_PUBLIC_CACHE_LOCATION = cacheLocation; });
  const configs = [];
  await load("app/provider/MsalProviderWrapper.tsx", {
    "@azure/msal-browser": { PublicClientApplication: class { constructor(config) { configs.push(config); } } },
    "@azure/msal-react": {},
  });
  assert.equal(configs.length, 1);
  assert.equal(configs[0].cache.cacheLocation, "sessionStorage");
  assert.equal(configs[0].system.allowPlatformBroker, false);
});
