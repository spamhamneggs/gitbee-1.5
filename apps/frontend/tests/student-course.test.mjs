import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const source = await readFile(new URL("../src/app/(pages)/(student)/course/page.tsx", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
});
const settle = () => new Promise((resolve) => setImmediate(resolve));
const response = (projects) => ({ success: true, data: {
  updatedProjects: projects, classTransactions: { lecturer_code: "D5001" },
} });
const project = (status) => ({
  id: 42, student_leader_id: "2702000001", created_at: "2026-11-29T10:00:00Z",
  projectDetail: { title: "Student Gallery", status_id: status, group: 1 },
  projectGroups: [{ student_id: "2702000001", student_name: "STUDENT", group: 1 }],
  projectTechnologies: [], galleries: [],
});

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
const button = (tree, label) => elements(tree).find((node) => node.type === "button" && text(node) === label);

// Execute the page's fetch and controls with stable hook state and controlled API responses.
/* eslint-disable @eslint-react/no-unnecessary-use-prefix -- These hooks are deterministic test doubles. */
function courseHarness(getProjects = async () => response([]), options = {}) {
  const state = [], setters = [], refs = [], callbacks = [], callbackDeps = [], effectDeps = [];
  const effects = [];
  const requests = [];
  let cursor = 0, refCursor = 0, callbackCursor = 0, effectCursor = 0;
  const body = {};
  const document = { body, activeElement: body };
  const attachedRefs = new Set();
  const jsx = (type, props, key) => {
    if (props.ref && typeof props.ref === "object") props.ref.current = {
      focus() { if (!props.disabled) document.activeElement = { type, props }; },
    };
    if (typeof props.ref === "function" && !attachedRefs.has(props.ref)) {
      attachedRefs.add(props.ref);
      props.ref({});
    }
    return { type, props, key };
  };
  const modules = {
    react: {
      useState(initial) {
        const index = cursor++;
        if (!(index in state)) state[index] = initial;
        setters[index] ??= (next) => { state[index] = typeof next === "function" ? next(state[index]) : next; };
        return [state[index], setters[index]];
      },
      useRef(initial) { const index = refCursor++; refs[index] ??= { current: initial }; return refs[index]; },
      useCallback(callback, next) {
        const index = callbackCursor++;
        if (!callbackDeps[index] || next.some((value, i) => !Object.is(value, callbackDeps[index][i]))) {
          callbacks[index] = callback; callbackDeps[index] = next;
        }
        return callbacks[index];
      },
      useEffect(effect, next) {
        const index = effectCursor++;
        if (!effectDeps[index] || next.some((value, i) => !Object.is(value, effectDeps[index][i]))) {
          effectDeps[index] = next;
          effects.push(effect);
        }
      },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "framer-motion": { motion: { div: "div" }, useScroll: () => ({ scrollYProgress: {} }) },
    "@/hooks/use-toast": { useToast: () => ({ toast() {} }) },
    "@/components/ui/breadcrumb": Object.fromEntries(
      ["Breadcrumb", "BreadcrumbItem", "BreadcrumbLink", "BreadcrumbList", "BreadcrumbPage", "BreadcrumbSeparator"].map((name) => [name, name])
    ),
    "@/components/ui/table": Object.fromEntries(
      ["Table", "TableBody", "TableCell", "TableHead", "TableHeader", "TableRow"].map((name) => [name, name])
    ),
    "@/app/components/course/PopUpInsert": { __esModule: true, default: "PopUpInsert" },
    "../../explore/actions": { getAllMajor: options.getMajors ?? (async () => ({ success: true, data: [{ id: 1, name: "Computer Science" }] })) },
    "../dashboard/action": {
      getTranscationByStudent: options.getCourses ?? (async () => ({ success: true, data: [{ course_code: "COMP1", class: "T01" }] })),
    },
    "./actions": {
      async getProjectDetail(...args) { requests.push(args); return getProjects(); },
      getGroupDetail: options.getGroup ?? (async () => ({ success: true, data: [] })),
      getAllCategory: async () => ({ success: true, data: [] }),
      getAllTech: async () => ({ success: true, data: [] }),
    },
    "@/app/context/AuthContext": { useAuth: () => ({ session: { nim: "2702000001" } }) },
    "@/app/components/HiddenNote": { __esModule: true, default: "HiddenNote" },
    "@/app/components/Loading": { __esModule: true, default: "Loading" },
    "next/link": { __esModule: true, default: "a" },
    "next/image": { __esModule: true, default: "img" },
    "next/navigation": { useSearchParams: () => new URLSearchParams(options.params ?? {
      course_code: "COMP1", course_name: "Computing", semester_id: "2026-1", class_id: "T01",
    }) },
    "react-icons/si": { SiGithub: "SiGithub" },
    "react-icons/bs": { BsGlobe2: "BsGlobe2" },
    "react-icons/io": { IoIosVideocam: "IoIosVideocam" },
    "react-icons/md": { MdDelete: "MdDelete" },
  };
  const exports = {};
  runInNewContext(outputText, {
    exports, console, document,
    window: { matchMedia: () => ({ matches: true }), addEventListener() {} },
    require(name) {
      if (!(name in modules)) throw new Error(`Unexpected import: ${name}`);
      return modules[name];
    },
  });
  const render = () => {
    cursor = 0; refCursor = 0; callbackCursor = 0; effectCursor = 0;
    const tree = exports.default();
    for (const effect of effects.splice(0)) effect();
    return tree;
  };
  return {
    render, requests, document,
    async load() {
      render();
      for (const effect of effects.splice(0)) effect();
      await settle();
      return render();
    },
  };
}
/* eslint-enable @eslint-react/no-unnecessary-use-prefix */

test("pending submissions do not show an empty state or allow uploads", async () => {
  let finish;
  const course = courseHarness(() => new Promise((resolve) => { finish = resolve; }));
  const pending = await course.load();
  assert.ok(elements(pending).some((node) => node.props.role === "status"));
  assert.doesNotMatch(text(pending), /No projects submitted/);
  assert.equal(button(pending, "Upload project"), undefined);
  finish(response([]));
  await settle();
  assert.ok(button(course.render(), "Upload project"));
});

test("identical gallery images get their own React keys, so a re-upload can't leave one behind", async () => {
  const image = "data:image/png;base64,AAAA";
  const course = courseHarness(async () => response([{ ...project(1), galleries: [{ id: 7, image }, { id: 8, image }] }]));
  const images = elements(await course.load()).filter((node) => node.props.src === image);
  assert.deepEqual(images.map((node) => node.key), [7, 8]);
});

test("an empty course shows a real empty state and opens the first upload", async () => {
  const course = courseHarness();
  const tree = await course.load();
  assert.match(text(tree), /No projects submitted yet/);
  assert.doesNotMatch(text(tree), /Project-1|10 December 2024|DEADLINE/);
  button(tree, "Upload project").props.onClick();
  const upload = elements(course.render()).find((node) => node.type === "PopUpInsert");
  assert.equal(upload.props.lecturer_id, "D5001");
  assert.equal(upload.props.userId, "2702000001");
  assert.equal(upload.props.groupMembers.length, 0);
  assert.deepEqual(course.requests, [["2026-1", "COMP1", "T01", "2702000001"]]);
});

for (const [status, label] of [[1, "Submitted"], [2, "Graded"], [3, "Reviewed"], [4, "Finalized"], [99, "Unknown"]]) {
  test(`status ${status} displays ${label} and ${status === 1 ? "allows" : "hides"} Upload`, async () => {
    const course = courseHarness(async () => response([project(status)]));
    const tree = await course.load();
    const table = elements(tree).find((node) => node.type === "TableBody" && text(node).includes("Student Gallery"));
    assert.ok(table, "the table uses the saved project title");
    assert.ok(elements(table).some((node) => node.type === "span" && text(node) === label));
    assert.match(text(table), /2702000001/);
    assert.doesNotMatch(text(tree), /Project-1|10 December 2024|DEADLINE/);
    assert.equal(Boolean(button(tree, "Upload project")), status === 1);
  });
}

test("failed or malformed responses show a retryable error, never a fake empty course", async () => {
  for (const failed of [undefined, { success: false }, { success: true, data: {} }, new Error("Offline")]) {
    let result = failed;
    const course = courseHarness(async () => {
      if (result instanceof Error) throw result;
      return result;
    });
    const tree = await course.load();
    assert.ok(elements(tree).some((node) => node.props.role === "alert"));
    assert.equal(button(tree, "Upload project"), undefined);
    assert.ok(!elements(tree).some((node) => node.type === "Loading"));
    assert.doesNotMatch(text(tree), /No projects submitted/);
    result = response([]);
    await button(tree, "Retry").props.onClick();
    assert.ok(button(course.render(), "Upload project"));
  }
});

test("a refresh after grading hides Upload and an already-open upload form", async () => {
  let status = 1;
  const course = courseHarness(async () => response([project(status)]));
  button(await course.load(), "Upload project").props.onClick();
  const upload = elements(course.render()).find((node) => node.type === "PopUpInsert");
  assert.equal(upload.props.groupMembers[0].student_id, "2702000001");
  status = 2;
  await upload.props.fetchData();
  assert.equal(button(course.render(), "Upload project"), undefined);
  assert.ok(!elements(course.render()).some((node) => node.type === "PopUpInsert"));
});

test("a hidden project stays on the course page, marked, and can still be uploaded again", async () => {
  const hidden = { ...project(1), is_disable: 1 };
  const tree = await courseHarness(async () => response([hidden])).load();
  assert.match(text(tree), /Student Gallery/);
  assert.deepEqual(elements(tree).filter((node) => node.type === "HiddenNote").map((node) => node.props.project), [hidden]);
  assert.ok(button(tree, "Upload project"));
});

test("refreshing a group keeps the open wizard mounted while its data loads", async () => {
  let finish;
  let calls = 0;
  const course = courseHarness(() => ++calls === 1 ? response([]) : new Promise((resolve) => { finish = resolve; }));
  button(await course.load(), "Upload project").props.onClick();
  const upload = elements(course.render()).find((node) => node.type === "PopUpInsert");
  const pending = upload.props.fetchData();
  assert.ok(elements(course.render()).some((node) => node.type === "PopUpInsert"));
  await settle();
  finish(response([]));
  await pending;
  assert.ok(elements(course.render()).some((node) => node.type === "PopUpInsert"));
});

test("missing and blank course parameters show Course not found without loading submissions", async () => {
  for (const params of [{}, { course_code: "COMP1", semester_id: "2026-1" }, { course_code: " ", semester_id: "2026-1", class_id: "T01" }]) {
    const course = courseHarness(undefined, { params });
    const tree = await course.load();
    assert.match(text(tree), /Course not found/);
    assert.equal(button(tree, "Upload project"), undefined);
    assert.equal(course.requests.length, 0);
    assert.ok(elements(tree).some((node) => node.props.href === "/dashboard"));
  }
});

test("a course outside the student's saved enrolments shows Course not found", async () => {
  const course = courseHarness(undefined, {
    getCourses: async () => ({ success: true, data: [{ course_code: "OTHER", class: "T01" }] }),
  });
  const tree = await course.load();
  assert.match(text(tree), /Course not found/);
  assert.doesNotMatch(text(tree), /No projects submitted/);
  assert.equal(button(tree, "Upload project"), undefined);
  assert.equal(course.requests.length, 0);
});

test("an enrolment lookup failure stays retryable and cannot enable Upload", async () => {
  let failed = true;
  const course = courseHarness(undefined, {
    getCourses: async () => failed ? { success: false } : { success: true, data: [{ course_code: "COMP1", class: "T01" }] },
  });
  const tree = await course.load();
  assert.ok(elements(tree).some((node) => node.props.role === "alert"));
  assert.doesNotMatch(text(tree), /Course not found|No projects submitted/);
  assert.equal(button(tree, "Upload project"), undefined);
  failed = false;
  await button(tree, "Retry").props.onClick();
  assert.ok(button(course.render(), "Upload project"));
});

test("a group lookup failure cannot turn an empty course into an uploadable one", async () => {
  const course = courseHarness(undefined, { getGroup: async () => ({ success: false }) });
  const tree = await course.load();
  assert.ok(elements(tree).some((node) => node.props.role === "alert"));
  assert.equal(button(tree, "Upload project"), undefined);
  assert.doesNotMatch(text(tree), /No projects submitted/);
});


test("documentation is embedded only after the student requests a preview", async () => {
  const saved = project(2);
  saved.projectDetail.documentation = "/project.pdf";
  const course = courseHarness(async () => response([saved]));
  const tree = await course.load();
  assert.ok(!elements(tree).some((node) => node.type === "iframe"));
  button(tree, "Preview documentation").props.onClick();
  assert.equal(elements(course.render()).find((node) => node.type === "iframe").props.src, "/project.pdf");
  button(course.render(), "Hide documentation").props.onClick();
  assert.ok(!elements(course.render()).some((node) => node.type === "iframe"));
});


test("a failed or empty majors list disables Upload without hiding saved submissions", async () => {
  for (const result of [undefined, { success: false }, { success: true, data: [] }]) {
    for (const status of [1, 2, 3, 4]) {
      const course = courseHarness(async () => response([project(status)]), { getMajors: async () => result });
      const tree = await course.load();
      assert.match(text(tree), /Student Gallery/);
      assert.match(text(tree), new RegExp({ 1: "Submitted", 2: "Graded", 3: "Reviewed", 4: "Finalized" }[status]));
      assert.ok(elements(tree).some((node) => node.type === "article"));
      if (status === 1) assert.equal(button(tree, "Upload project").props.disabled, true);
      else {
        assert.equal(button(tree, "Upload project"), undefined);
        assert.doesNotMatch(text(tree), /Project majors are unavailable/);
        assert.equal(button(tree, "Retry majors"), undefined);
      }
    }
  }
});

test("majors Retry restores Upload while an empty course stays readable", async () => {
  let failed = true;
  const course = courseHarness(undefined, { getMajors: async () => failed ? { success: false } : { success: true, data: [{ id: 1, name: "Major" }] } });
  let tree = await course.load();
  assert.match(text(tree), /No projects submitted yet/);
  assert.equal(button(tree, "Upload project").props.disabled, true);
  assert.ok(elements(tree).some((node) => node.props.role === "alert"));
  failed = false;
  await button(tree, "Retry majors").props.onClick();
  tree = course.render();
  assert.equal(button(tree, "Upload project").props.disabled, false);
});

test("Retry majors stays focusable while busy, blocks duplicate retries and restores focus after recovery", async () => {
  let finish, calls = 0;
  const course = courseHarness(undefined, {
    getMajors: () => ++calls === 1 ? Promise.resolve({ success: false }) : new Promise((resolve) => { finish = resolve; }),
  });
  let tree = await course.load();
  button(tree, "Retry majors").props.onClick();
  await settle();
  tree = course.render();
  const retry = button(tree, "Retry majors");
  assert.ok(retry, "the pressed Retry button remains mounted");
  assert.notEqual(retry.props.disabled, true);
  assert.equal(retry.props["aria-disabled"], true);
  retry.props.onClick();
  await settle();
  assert.equal(calls, 2);
  finish({ success: false });
  await settle();
  tree = course.render();
  assert.equal(button(tree, "Retry majors").props["aria-disabled"], false);
  button(tree, "Retry majors").props.onClick();
  await settle();
  course.render();
  finish({ success: true, data: [{ id: 1, name: "Major" }] });
  await settle();
  tree = course.render();
  assert.equal(button(tree, "Retry majors"), undefined);
  assert.equal(button(tree, "Upload project").props.disabled, false);
  assert.equal(text(course.document.activeElement), "Upload project");
});

test("majors recovery preserves focus when the user has moved to another control", async () => {
  let finish, calls = 0;
  const course = courseHarness(undefined, { getMajors: () => ++calls === 1
    ? Promise.resolve({ success: false }) : new Promise((resolve) => { finish = resolve; }) });
  const tree = await course.load();
  button(tree, "Retry majors").props.onClick();
  await settle();
  course.render();
  const otherControl = {};
  course.document.activeElement = otherControl;
  finish({ success: true, data: [{ id: 1, name: "Major" }] });
  await settle();
  course.render();
  assert.equal(course.document.activeElement, otherControl);
});

test("a majors retry returning a graded submission moves focus to the submission heading", async () => {
  let finish, calls = 0, status = 1;
  const course = courseHarness(async () => response([project(status)]), { getMajors: () => ++calls === 1
    ? Promise.resolve({ success: false }) : new Promise((resolve) => { finish = resolve; }) });
  const tree = await course.load();
  status = 2;
  button(tree, "Retry majors").props.onClick();
  await settle();
  course.render();
  finish({ success: true, data: [{ id: 1, name: "Major" }] });
  await settle();
  const graded = course.render();
  assert.equal(button(graded, "Retry majors"), undefined);
  assert.equal(button(graded, "Upload project"), undefined);
  assert.equal(text(course.document.activeElement), "Project submission");
});

test("each failed majors retry announces progress and the repeated error without removing Retry", async () => {
  let finish, calls = 0;
  const course = courseHarness(undefined, { getMajors: () => ++calls === 1
    ? Promise.resolve({ success: false }) : new Promise((resolve) => { finish = resolve; }) });
  let tree = await course.load();
  const alertText = (view) => text(elements(view).find((node) => node.props.role === "alert"));
  const failure = alertText(tree);
  for (let attempt = 0; attempt < 2; attempt++) {
    button(tree, "Retry majors").props.onClick();
    await settle();
    tree = course.render();
    assert.ok(button(tree, "Retry majors"));
    assert.equal(alertText(tree), "");
    assert.match(text(elements(tree).filter((node) => node.props.role === "status")), /Checking project majors/);
    finish({ success: false });
    await settle();
    tree = course.render();
    assert.equal(alertText(tree), failure);
    assert.doesNotMatch(text(tree), /Checking project majors/);
    assert.equal(button(tree, "Retry majors").props["aria-disabled"], false);
  }
});
