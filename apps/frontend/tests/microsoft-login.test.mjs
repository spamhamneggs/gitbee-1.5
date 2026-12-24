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
  runInNewContext(outputText, { exports, process, require(name) {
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

test("Submit a project on the landing page asks Microsoft to return to the page that finishes the sign-in", async () => {
  const requests = [];
  /* eslint-disable @eslint-react/no-unnecessary-use-prefix -- These hooks are deterministic test doubles. */
  const { Hero } = await load("app/components/home/Hero.tsx", {
    "react": { useEffect() {} },
    "framer-motion": {
      motion: new Proxy({}, { get: (_target, tag) => tag }),
      useMotionValue: () => 0, useScroll: () => ({}), useTransform: () => 1,
    },
    "next/image": { __esModule: true, default: "img" },
    "react-use-measure": { __esModule: true, default: () => [null, { height: 0 }] },
    "@/app/context/AuthContext": { useAuth: () => ({ session: null }) },
    "@/lib/auth": await load("lib/auth.ts"),
    "@azure/msal-react": { useMsal: () => ({ instance: { async loginRedirect(request) { requests.push(request); } } }) },
    "../../utlis/splitStringUsingRegex": { __esModule: true, default: (value) => [...value] },
  });
  /* eslint-enable @eslint-react/no-unnecessary-use-prefix */
  const button = elements(Hero()).find((node) => node.props?.role === "button");
  button.props.onClick();
  button.props.onKeyDown({ key: "Enter", preventDefault() {} });

  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.deepEqual({ ...request, scopes: [...request.scopes] }, {
      scopes: ["openid", "profile", "email", "user.read"],
      prompt: "select_account",
      redirectStartPage: "/login/microsoft",
    });
  }
});

test("MSAL is told not to sign in through Windows accounts", async () => {
  const configs = [];
  await load("app/provider/MsalProviderWrapper.tsx", {
    "@azure/msal-browser": { PublicClientApplication: class { constructor(config) { configs.push(config); } } },
    "@azure/msal-react": {},
  });
  assert.equal(configs.length, 1);
  assert.equal(configs[0].system.allowPlatformBroker, false);
});
