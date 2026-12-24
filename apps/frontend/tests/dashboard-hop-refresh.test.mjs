import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const dashboard = await readFile(
  new URL("../src/app/(pages)/(hop)/dashboard-hop/page.tsx", import.meta.url),
  "utf8",
);
const detail = await readFile(
  new URL("../src/app/components/dashboard-hop/ProjectDetailHop.tsx", import.meta.url),
  "utf8",
);

test("HoP finalization refreshes projects using the dashboard's current selection", () => {
  assert.match(dashboard, /const requestProjectRefresh = useCallback\(\(\) => \{\s*setProjectRefreshVersion/);
  assert.match(dashboard, /\}, \[fetchProjectData, projectRefreshVersion, attempt\]\);/);
  assert.match(dashboard, /onProjectDecisionComplete=\{requestProjectRefresh\}/);
  assert.match(detail, /props\.onProjectDecisionComplete\(\);/);
  assert.doesNotMatch(detail, /fetchProjectData/);
});
