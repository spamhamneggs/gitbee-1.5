import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import ts from "typescript";

const source = await readFile(
  new URL("../src/app/(pages)/(lecturer)/dashboard-lecturer/action.tsx", import.meta.url),
  "utf8"
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext },
});
const actions = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);

test("lecturer course lookup sends the authenticated session cookie", async (t) => {
  let options;
  t.mock.method(globalThis, "fetch", async (_input, init) => {
    options = init;
    return Response.json({ status: true, data: [] });
  });

  await actions.getCoursesByLecturer("semester", "lecturer");
  assert.equal(options.credentials, "include");
});
