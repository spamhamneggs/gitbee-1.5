import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

async function load(relativePath, modules) {
  const source = await readFile(new URL(`../src/app/${relativePath}`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const exports = {};
  runInNewContext(outputText, { exports, require(name) {
    if (!(name in modules)) throw new Error(`Unexpected import: ${name}`);
    return modules[name];
  } });
  return exports;
}
function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object") return [];
  return [node, ...elements(node.props.children)];
}

test("the shared shell keeps providers, one main content area, navigation, footer and toast host", async () => {
  const jsx = (type, props) => ({ type, props });
  const font = () => ({ variable: "font" });
  const { default: Layout } = await load("layout.tsx", {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "next/font/local": { __esModule: true, default: font },
    "next/font/google": { Montserrat: font, Outfit: font, Poppins: font },
    "./globals.css": {},
    "./components/layout/Header": { __esModule: true, default: "Header" },
    "./components/layout/Footer": { __esModule: true, default: "Footer" },
    "./provider/MsalProviderWrapper": { __esModule: true, default: "MsalProviderWrapper" },
    "./context/AuthContext": { AuthProvider: "AuthProvider" },
    "@/components/ui/toaster": { Toaster: "Toaster" },
  });
  const tree = Layout({ children: "page content" });
  const nodes = elements(tree);
  const auth = nodes.find((node) => node.type === "AuthProvider");
  const msal = auth.props.children;
  assert.equal(msal.type, "MsalProviderWrapper");
  assert.deepEqual(Array.from(msal.props.children, (node) => node.type), ["Header", "main", "Footer", "Toaster"]);
  assert.equal(nodes.filter((node) => node.type === "main").length, 1);
  assert.equal(nodes.find((node) => node.type === "main").props.children, "page content");
  assert.match(nodes.find((node) => node.type === "body").props.className, /min-h-screen.*flex.*flex-col/);

  for (const page of ["explore", "(student)/course", "(lecturer)/course-lecturer", "(scc)/dashboard-scc", "(hop)/dashboard-hop"]) {
    const source = await readFile(new URL(`../src/app/(pages)/${page}/page.tsx`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /<Toaster\b/, `${page} uses the shared toast host`);
  }
});

for (const role of ["admin", "student", "lecturer", "scc", "hop"]) {
  test(`the (${role}) route group uses the existing session content gate`, async () => {
    const SessionContent = () => {};
    const { default: Layout } = await load(`(pages)/(${role})/layout.tsx`, {
      "@/app/context/AuthContext": { SessionContent },
    });
    assert.equal(Layout, SessionContent);
  });
}
