import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const tick = () => new Promise((resolve) => setImmediate(resolve));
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

// Run real request effects with deterministic state and UI-only module doubles.
/* eslint-disable @eslint-react/no-unnecessary-use-prefix -- These hooks are deterministic test doubles. */
async function harness(path, props = {}, imports = {}) {
  const source = await readFile(new URL(`../src/app/${path}`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const states = [], dependencies = [], cleanups = [], effects = [];
  let cursor = 0, effectCursor = 0;
  const jsx = (type, props) => ({ type, props });
  const exports = {};
  runInNewContext(outputText, {
    exports, AbortController, console,
    require(name) {
      if (name in imports) return imports[name];
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "react") return {
        useState(initial) {
          const index = cursor++;
          if (!(index in states)) states[index] = initial;
          return [states[index], (next) => { states[index] = typeof next === "function" ? next(states[index]) : next; }];
        },
        useEffect(callback, next) {
          const index = effectCursor++;
          if (!dependencies[index] || next.some((value, offset) => value !== dependencies[index][offset])) {
            dependencies[index] = next;
            effects.push(() => { cleanups[index]?.(); cleanups[index] = callback(); });
          }
        },
      };
      if (name === "@/app/context/AuthContext") return { useAuth: () => ({ session: { nim: "001", activeRole: "Lecturer" } }) };
      if (name === "framer-motion") return { motion: { div: "div" } };
      if (name === "next/link") return { __esModule: true, default: "a" };
      if (name === "next/image") return { __esModule: true, default: "Image" };
      if (name === "@/app/components/DDMenuSemester") return { __esModule: true, default: "SemesterPicker" };
      if (name.startsWith("@/components/ui/") || name.startsWith("react-icons/")) return new Proxy({}, { get: (_target, key) => key });
      throw new Error(`Unexpected import: ${name}`);
    },
  });
  const render = () => {
    cursor = 0; effectCursor = 0;
    const tree = exports.default(props);
    for (const effect of effects.splice(0)) effect();
    return tree;
  };
  return {
    render,
    async settle() { for (let i = 0; i < 4; i++) { render(); await tick(); } return render(); },
    unmount() { for (const cleanup of cleanups) cleanup?.(); },
  };
}
/* eslint-enable @eslint-react/no-unnecessary-use-prefix */

const semesters = [{ SemesterID: "2026-1", Description: "Semester 2026-1" }];
const course = { course_code: "COMP1", course_name: "Computing", class: "LA01" };
const dashboard = (overrides = {}) => harness("(pages)/(student)/dashboard/page.tsx", {}, { "./action": {
  getAllSemester: async () => ({ success: true, data: semesters }),
  getCurrentSemester: async () => ({ success: true, data: { SemesterId: "2026-1", Description: "Semester 2026-1" } }),
  getTranscationByStudent: async () => ({ success: true, data: [course] }),
  ...overrides,
} });

test("the dashboard waits for a valid semester and loads the student's saved classes", async () => {
  const requests = [];
  const page = await dashboard({ getTranscationByStudent: async (...args) => { requests.push(args); return { success: true, data: [course] }; } });
  assert.match(text(page.render()), /Loading your courses/);
  const tree = await page.settle();
  assert.match(text(tree), /Computing/);
  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], "2026-1");
  assert.equal(requests[0][1], "001");
  const link = elements(tree).find((node) => node.type === "a");
  assert.equal(link.props.href.query.semester_id, "2026-1");
  page.unmount();
});

test("semester failures are visible and retry recovers the dashboard", async () => {
  let failed = true;
  const page = await dashboard({ getAllSemester: async () => failed ? { success: false } : { success: true, data: semesters } });
  let tree = await page.settle();
  assert.ok(elements(tree).some((node) => node.props.role === "alert"));
  assert.doesNotMatch(text(tree), /No courses in/);
  failed = false;
  elements(tree).find((node) => node.type === "button" && text(node) === "Retry").props.onClick();
  tree = await page.settle();
  assert.match(text(tree), /Computing/);
  page.unmount();
});

test("no local semesters and no enrolments have distinct empty states", async () => {
  for (const emptySemesters of [true, false]) {
    let requests = 0;
    const page = await dashboard({
      getAllSemester: async () => ({ success: true, data: emptySemesters ? [] : semesters }),
      getCurrentSemester: async () => ({ success: true, data: emptySemesters ? null : { SemesterId: "2026-1" } }),
      getTranscationByStudent: async () => { requests++; return { success: true, data: [] }; },
    });
    assert.match(text(await page.settle()), emptySemesters ? /No semesters available yet/ : /No courses in this semester/);
    assert.equal(requests, emptySemesters ? 0 : 1);
    page.unmount();
  }
});

test("a late course response cannot replace the newly selected semester", async () => {
  let finish;
  const page = await dashboard({ getTranscationByStudent: async (id) => id === "2026-1"
    ? new Promise((resolve) => { finish = resolve; })
    : { success: true, data: [{ ...course, course_name: "New semester course" }] } });
  let tree = await page.settle();
  elements(tree).find((node) => node.type === "SemesterPicker").props.setCurrentSemester({ data: { SemesterId: "2026-2" } });
  tree = await page.settle();
  assert.match(text(tree), /New semester course/);
  finish({ success: true, data: [{ ...course, course_name: "Old semester course" }] });
  tree = await page.settle();
  assert.doesNotMatch(text(tree), /Old semester course/);
  page.unmount();
});

test("semester selection supports both API ID spellings and labels a missing selection", async () => {
  let chosen;
  for (const idKey of ["SemesterID", "SemesterId"]) {
    const picker = await harness("components/DDMenuSemester.tsx", {
      options: { data: [{ [idKey]: "2026-2", Description: "Semester 2026-2" }] },
      currentSemester: null, filter: "Semester", setCurrentSemester: (value) => { chosen = value; },
    });
    const tree = picker.render();
    assert.match(text(tree), /Semester/);
    elements(tree).find((node) => node.type === "DropdownMenuRadioGroup").props.onValueChange("2026-2");
    assert.equal(chosen.data.SemesterId, "2026-2");
  }
});

const detailProps = { selectedProjectId: "42", setSelectedProjectId() {}, setShowDevelopers() {}, showDevelopers: true, expand: true };
test("Explore renders no empty image or document sources while loading or after a project without media loads", async () => {
  let finish;
  const page = await harness("components/explore/ProjectDetailComponent.tsx", detailProps, {
    "@/app/(pages)/explore/actions": { getProjectById: () => new Promise((resolve) => { finish = resolve; }) },
  });
  assert.ok(!elements(page.render()).some((node) => node.type === "Image"));
  finish({ success: true, data: [{ projectDetail: { title: "Real project", thumbnail: "", documentation: "" }, projectGroups: [], galleries: [{ image: "" }, {}, { image: "/valid.png" }] }] });
  const tree = await page.settle();
  const images = elements(tree).filter((node) => node.type === "Image");
  assert.equal(images.length, 1);
  assert.equal(images[0].props.src, "/valid.png");
  assert.ok(!elements(tree).some((node) => node.type === "iframe"));
  assert.doesNotMatch(text(tree), /Kelson/);
  page.unmount();
});

test("a missing or unavailable project has a visible error and no broken media", async () => {
  for (const response of [{ success: false, message: "Unavailable" }, { success: true, data: [] }]) {
    const page = await harness("components/explore/ProjectDetailComponent.tsx", detailProps, {
      "@/app/(pages)/explore/actions": { getProjectById: async () => response },
    });
    const tree = await page.settle();
    assert.ok(elements(tree).some((node) => node.props.role === "alert"));
    assert.ok(!elements(tree).some((node) => node.type === "Image"));
    assert.match(text(tree), /Back to Explore/);
    page.unmount();
  }
});

test("project cards omit an absent thumbnail and preserve valid media", async () => {
  for (const image of [undefined, "", " ", "/valid.png"]) {
    const card = await harness("components/Card.tsx", { image, title: "Project", developers: [], delay: 0 });
    const images = elements(card.render()).filter((node) => node.type === "Image");
    assert.equal(images.length, image === "/valid.png" ? 1 : 0);
  }
});

test("student dashboard requests preserve session credentials and cancellation for the protected APIs", async (t) => {
  const source = await readFile(new URL("../src/app/(pages)/(student)/dashboard/action.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } });
  const actions = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
  const previousApi = process.env.NEXT_PUBLIC_BACKEND_API;
  process.env.NEXT_PUBLIC_BACKEND_API = "http://dashboard.example/api/";
  t.after(() => {
    if (previousApi === undefined) delete process.env.NEXT_PUBLIC_BACKEND_API;
    else process.env.NEXT_PUBLIC_BACKEND_API = previousApi;
  });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, options });
    return Response.json({ status: true, data: [] });
  });
  const controller = new AbortController();
  await actions.getAllSemester(controller.signal);
  await actions.getCurrentSemester(controller.signal);
  await actions.getTranscationByStudent("2026-1", "student+1", controller.signal);
  assert.equal(requests.length, 3);
  for (const { options } of requests) {
    assert.equal(options.credentials, "include");
    assert.equal(options.signal, controller.signal);
  }
  assert.equal(requests[2].url.searchParams.get("student_id"), "student+1");
  assert.equal(requests[2].url.searchParams.get("semester_id"), "2026-1");
});

test("Explore only links a developer's portfolio for the student who owns it", async () => {
  for (const session of [
    { activeRole: "Student", nim: "001" },
    { activeRole: "Student", nim: "002" },
    { activeRole: "Lecturer", nim: "001" },
    null,
  ]) {
    const getAuth = () => ({ session });
    const page = await harness("components/explore/ProjectDetailComponent.tsx", detailProps, {
      "@/app/context/AuthContext": { useAuth: getAuth },
      "@/app/(pages)/explore/actions": { getProjectById: async () => ({ success: true, data: [{
        projectDetail: { title: "Real project" },
        projectGroups: [{ student_id: "001", student_name: "Student One" }],
        galleries: [],
      }] }) },
    });
    const tree = await page.settle();
    const portfolios = elements(tree).filter((node) => node.type === "a" && node.props.href?.pathname === "/profile/001");
    assert.equal(portfolios.length, session?.activeRole === "Student" && session.nim === "001" ? 1 : 0);
    assert.match(text(tree), /Student One/);
    page.unmount();
  }
});


test("an unavailable active semester is an error rather than an empty local dashboard", async () => {
  const page = await dashboard({
    getAllSemester: async () => ({ success: true, data: [] }),
    getCurrentSemester: async () => ({ success: false }),
  });
  const tree = await page.settle();
  assert.ok(elements(tree).some((node) => node.props.role === "alert"));
  assert.doesNotMatch(text(tree), /No semesters available/);
  page.unmount();
});
