import { readFile } from "node:fs/promises";
import ts from "typescript";

export const toDataUrl = (jsCode) =>
  `data:text/javascript;base64,${Buffer.from(jsCode).toString("base64")}`;

const apiFetchSource = await readFile(
  new URL("../../src/lib/apiFetch.ts", import.meta.url),
  "utf8"
);
const apiFetchJs = ts.transpileModule(apiFetchSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext },
}).outputText;

export const apiFetchModuleUrl = toDataUrl(apiFetchJs);

export async function loadActionModule(relativePathFromTests) {
  const source = await readFile(
    new URL(`../${relativePathFromTests}`, import.meta.url),
    "utf8"
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext },
  });
  const rewritten = outputText.replaceAll(
    '"@/lib/apiFetch"',
    JSON.stringify(apiFetchModuleUrl)
  );
  return import(toDataUrl(rewritten));
}
