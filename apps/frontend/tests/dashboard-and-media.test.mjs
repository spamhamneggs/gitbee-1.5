import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { loadActionModule } from "./helpers/loadModule.mjs";

const tick = () => new Promise((resolve) => setImmediate(resolve));
function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object") return [];
  return [node, ...elements(node.props.children)];
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join("");
  if (node == null || typeof node === "boolean") return "";
  return typeof node === "object" ? text(node.props.children) : String(node);
}

// Run real request effects with deterministic state and UI-only module doubles.
/* eslint-disable @eslint-react/no-unnecessary-use-prefix -- These hooks are deterministic test doubles. */
async function harness(path, props = {}, imports = {}) {
  const compile = async (file) => ts.transpileModule(await readFile(new URL(`../src/${file}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const source = await compile(`app/${path}`);
  // The paging code is the real one, so every list is tested together with it.
  const paging = {
    "@/hooks/use-page-number": await compile("hooks/use-page-number.ts"),
    "@/lib/listPage": await compile("lib/listPage.ts"),
  };
  const states = [], setters = [], refs = [], callbacks = [], callbackDependencies = [], dependencies = [], cleanups = [], effects = [];
  let cursor = 0, refCursor = 0, callbackCursor = 0, effectCursor = 0;
  const scroll = { onChange() {}, clearListeners() {} };
  let focused;
  const toasts = [], scrolls = [];
  const toast = (message) => { toasts.push(message); };
  const attachedRefs = new Set();
  const jsx = (type, props, key) => {
    if (typeof type === "string" && typeof props.ref === "object" && props.ref) {
      props.ref.current = { focus: () => { focused = { type, props }; } };
    }
    if (typeof props.ref === "function" && !attachedRefs.has(props.ref)) {
      attachedRefs.add(props.ref);
      props.ref({ focus: () => { focused = { type, props }; } });
    }
    return { type, props, key };
  };
  const globals = {
    AbortController, console, confirm: () => true,
    window: { matchMedia: () => ({ matches: true }), addEventListener() {}, removeEventListener() {}, scrollTo(target) { scrolls.push(target.top); } },
    require(name) {
      if (name in imports) return imports[name];
      if (name in paging) return run(paging[name]);
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "react") return {
        useState(initial) {
          const index = cursor++;
          if (!(index in states)) states[index] = initial;
          setters[index] ??= (next) => { states[index] = typeof next === "function" ? next(states[index]) : next; };
          return [states[index], setters[index]];
        },
        useRef(initial) { const index = refCursor++; refs[index] ??= { current: initial }; return refs[index]; },
        useCallback(callback, next) {
          const index = callbackCursor++;
          if (!callbackDependencies[index] || next.some((value, offset) => !Object.is(value, callbackDependencies[index][offset]))) {
            callbacks[index] = callback; callbackDependencies[index] = next;
          }
          return callbacks[index];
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
      if (name === "framer-motion") return { motion: { div: "div" }, useScroll: () => ({ scrollYProgress: scroll }) };
      if (name === "next/link") return { __esModule: true, default: "a" };
      if (name === "next/image") return { __esModule: true, default: "Image" };
      if (name === "@/app/components/DDMenuSemester") return { __esModule: true, default: "SemesterPicker" };
      if (name === "../Card") return { __esModule: true, default: "ProjectCard" };
      if (name.startsWith("@/app/components/") || name.startsWith("../../../components/") || name.startsWith("../../../../components/")) return { __esModule: true, default: name.split("/").at(-1) };
      if (name === "@/hooks/use-toast") return { useToast: () => ({ toast }) };
      if (name.startsWith("@/components/ui/") || name.startsWith("react-icons/")) return new Proxy({}, { get: (_target, key) => key });
      throw new Error(`Unexpected import: ${name}`);
    },
  };
  const run = (code) => {
    const exports = {};
    runInNewContext(code, { exports, ...globals });
    return exports;
  };
  const { default: Component } = run(source);
  const render = () => {
    cursor = 0; refCursor = 0; callbackCursor = 0; effectCursor = 0;
    const tree = Component(props);
    for (const effect of effects.splice(0)) effect();
    return tree;
  };
  return {
    render, toasts, scrolls,
    get focused() { return focused; },
    async settle() { for (let i = 0; i < 4; i++) { render(); await tick(); } return render(); },
    unmount() { for (const cleanup of cleanups) cleanup?.(); },
  };
}
/* eslint-enable @eslint-react/no-unnecessary-use-prefix */

/** One page of a list, as the backend answers it. */
const listPage = (items, { page = 1, pageSize = 20, total = items.length } = {}) => ({ items, total, page, pageSize });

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

// Every page that shows a whole project, opened on the given projects.
async function* projectPages(projects) {
  const load = async () => ({ success: true, data: projects });
  const none = async () => ({ success: true, data: [] });
  const routeParams = () => ({ id: "42" });
  const searchParams = () => new URLSearchParams();
  const courseParams = () => new URLSearchParams({ semester_id: "2026-1", course_code: course.course_code, class_id: course.class });
  const signedIn = () => ({ session: { nim: "001", name: "Student" } });
  const pages = [
    ["components/explore/ProjectDetailComponent.tsx", detailProps, { "@/app/(pages)/explore/actions": { getProjectById: load } }],
    ["components/course-lecturer/PreviewDetailComponent.tsx", { selectedPreviewProject: projects[0] }],
    ["components/dashboard-scc/ProjectDetailScc.tsx", { selectedDetailProject: projects[0] }, { "@/app/(pages)/(scc)/dashboard-scc/actions": {} }],
    ["components/dashboard-hop/ProjectDetailHop.tsx", { selectedDetailProject: projects[0] }, { "@/app/(pages)/(hop)/dashboard-hop/actions": {} }],
    ["(pages)/(admin)/detail-admin-project/[id]/page.tsx", {}, {
      "next/navigation": { useParams: routeParams },
      "./actions": { getAllCategory: none, getAllMajor: none, getAllTech: none, getProjectDetail: load },
    }],
    ["(pages)/(lecturer)/history-lecturer/page.tsx", {}, {
      "./action": { getAllSemester: none, getCurrentSemester: async () => ({ success: true, data: { SemesterId: "2026-1" } }), getHistoryByLecturer: async () => ({ success: true, data: listPage((await load()).data) }) },
    }],
    ["(pages)/(student)/course/page.tsx", {}, {
      "./actions": { getProjectDetail: async () => ({ success: true, data: { updatedProjects: projects } }), getAllCategory: none, getAllTech: none },
      "../../explore/actions": { getAllMajor: none }, "../dashboard/action": { getTranscationByStudent: async () => ({ success: true, data: [course] }) },
      "next/navigation": { useSearchParams: courseParams },
    }],
    ["(pages)/(student)/profile/page.tsx", {}, {
      "./actions": { getCurrStudentProject: load }, "@/app/context/AuthContext": { useAuth: signedIn },
    }],
    ["(pages)/(student)/profile/[id]/page.tsx", {}, {
      "../actions": { getCurrStudentProject: load }, "next/navigation": { useParams: routeParams, useSearchParams: searchParams },
    }],
  ];
  for (const [path, props, imports] of pages) {
    const page = await harness(path, props, imports);
    try {
      await page.settle();
      elements(page.render()).find((node) => node.type === "div" && text(node).trim() === "Preview")?.props.onClick();
      yield [path, page.render()];
    } finally {
      page.unmount();
    }
  }
}

// Without its own key, an image that appears twice can stay on the page after its project changes.
test("identical gallery images and covers get their own React keys on every project page", async () => {
  const image = "data:image/png;base64,AAAA";
  const project = (id) => ({
    id, projectDetail: { title: "Twins", thumbnail: "/cover.png" }, projectGroups: [], projectTechnologies: [],
    galleries: [{ id: id + 1, image }, { id: id + 2, image }],
  });
  for await (const [path, tree] of projectPages([project(10), project(20)])) {
    const keysOf = (src) => elements(tree).filter((node) => node.type === "Image" && node.props.src === src).map((node) => node.key);
    const profile = path.includes("/profile/");
    assert.deepEqual(keysOf(image), profile ? [11, 12, 21, 22] : [11, 12], path);
    if (profile) {
      const projects = elements(tree).filter((node) => node.type === "div" && elements(node.props.children).some((child) => child.props.src === "/cover.png") && node.key !== undefined);
      assert.deepEqual(projects.map((node) => node.key), [10, 20], path);
    }
  }
});

// In development, next/image throws on a source with a space at either end.
test("every project page leaves out images without a source and trims the others", async () => {
  for (const [thumbnail, cover] of [[" ", []], [" /cover.png ", ["/cover.png"]]]) {
    const project = {
      id: 10, projectDetail: { title: "Bare", thumbnail }, projectGroups: [], projectTechnologies: [],
      galleries: [{ id: 1, image: "" }, { id: 2 }, { id: 3, image: " " }, { id: 4, image: " /valid.png\n" }],
    };
    for await (const [path, tree] of projectPages([project])) {
      const images = elements(tree).filter((node) => node.type === "Image" && node.props.alt !== "Profile photo");
      assert.deepEqual(images.map((node) => node.props.src), [...cover, "/valid.png"], path);
    }
  }
});

test("project cards omit an absent thumbnail and preserve valid media", async () => {
  for (const image of [undefined, "", " ", "/valid.png", " /valid.png "]) {
    const card = await harness("components/Card.tsx", { image, title: "Project", developers: [], delay: 0 });
    const images = elements(card.render()).filter((node) => node.type === "Image");
    assert.deepEqual(images.map((node) => node.props.src), image?.trim() ? ["/valid.png"] : []);
  }
});

test("student dashboard requests preserve session credentials and cancellation for the protected APIs", async (t) => {
  const actions = await loadActionModule("../src/app/(pages)/(student)/dashboard/action.tsx");
  const previousApi = process.env.NEXT_PUBLIC_BACKEND_API;
  process.env.NEXT_PUBLIC_BACKEND_API = "http://dashboard.example/api/";
  t.after(() => {
    if (previousApi === undefined) delete process.env.NEXT_PUBLIC_BACKEND_API;
    else process.env.NEXT_PUBLIC_BACKEND_API = previousApi;
  });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url: new URL(url), options });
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


const semesterActions = (active = "semester-A") => ({
  getAllSemester: async () => ({ success: true, data: [
    { SemesterID: "semester-A", Description: "Semester A" },
    { SemesterID: "semester-B", Description: "Semester B" },
  ] }),
  getCurrentSemester: async () => ({ success: true, data: { SemesterId: active, Description: active } }),
});

test("lecturer requests wait for semester loading and ignore a late response after switching", async () => {
  let selectActive, finishOld;
  const calls = [];
  const semesters = semesterActions();
  semesters.getCurrentSemester = () => new Promise((resolve) => { selectActive = resolve; });
  const page = await harness("(pages)/(lecturer)/dashboard-lecturer/page.tsx", {}, {
    "@/app/(pages)/(student)/dashboard/action": semesters,
    "./action": {
      getTranscationByLecturer: (semester) => {
        calls.push(semester);
        return semester === "semester-A" ? new Promise((resolve) => { finishOld = resolve; })
          : Promise.resolve({ success: true, data: [{ class: "LB01", course_code: "NEW", course_name: "New semester class" }] });
      },
      getCoursesByLecturer: async () => ({ success: true, data: [] }),
    },
  });
  await page.settle();
  assert.equal(calls.length, 0);
  selectActive({ success: true, data: { SemesterId: "semester-A", Description: "Semester A" } });
  let tree = await page.settle();
  elements(tree).find((node) => node.type === "SemesterPicker").props.setCurrentSemester({ data: { SemesterId: "semester-B" } });
  tree = await page.settle();
  assert.match(text(tree), /New semester class/);
  finishOld({ success: true, data: [{ course_name: "Old semester class" }] });
  tree = await page.settle();
  assert.doesNotMatch(text(tree), /Old semester class/);
  assert.deepEqual(calls, ["semester-A", "semester-B"]);
  page.unmount();
});

const submission = (id, version, assessment) => ({
  id, assessment, projectGroups: [], projectDetail: { group: id, version, status_id: assessment ? 2 : 1 },
});
/** The lecturer's class page. Each load of it answers with the next list of projects. */
async function lecturerClass(loads, answers = []) {
  const sent = [];
  const searchParams = () => new URLSearchParams({ semester_id: "2026-1", course_code: "COMP1", class_id: "LA01" });
  const page = await harness("(pages)/(lecturer)/course-lecturer/page.tsx", {}, {
    "lucide-react": {},
    "next/navigation": { useSearchParams: searchParams },
    "./actions": {
      // A load is the list of projects, or the whole response (e.g. with finalizedAt).
      getAllGroupByClass: async () => {
        const load = loads.shift();
        const sortedGroups = [{ group: 9, students: [] }];
        return { success: true, data: Array.isArray(load) ? { updatedProjects: load, sortedGroups } : { sortedGroups, ...load } };
      },
      deleteGroup: async () => ({ success: true }),
      finalizeClassProject: async (...args) => { sent.push(JSON.parse(JSON.stringify(args.at(-1)))); return answers.shift(); },
      correctProjectGrade: async (...args) => { sent.push({ corrected: JSON.parse(JSON.stringify(args.at(-1))) }); return answers.shift(); },
    },
  });
  const all = (type, label = /(?:)/) => elements(page.render()).filter((node) => node.type === type && label.test(text(node)));
  await page.settle();
  return {
    page, sent, all,
    rate(position, rating, reason) {
      all("Rating")[position].props.onValueChange(rating);
      if (reason) all("Textarea")[position].props.onChange({ target: { value: reason } });
    },
    popup() {
      all("button", /Finalized/)[0].props.onClick();
      const { ratings, uploadNotes, handleFinalize } = all("ConfirmationFinalized")[0].props;
      return { ratings: [...ratings], uploadNotes: [...uploadNotes], async finalize() { await handleFinalize(); await page.settle(); } };
    },
    notes: () => text(page.render()).match(/Uploaded (?:again )?after you opened this page/g) ?? [],
  };
}
const UPLOADED = "Uploaded after you opened this page. Check its preview.";
const UPLOADED_AGAIN = "Uploaded again after you opened this page. Check its preview.";

test("a refused finalize keeps the lecturer's ratings and marks the projects they haven't seen", async () => {
  // While the page is open, group 2 uploads again and group 3 uploads for the first time.
  const course = await lecturerClass([
    [submission(1, 1), submission(2, 1)],
    [submission(3, 1), submission(1, 1), submission(2, 2)],
    [submission(3, 1, { grade: 1 }), submission(1, 1, { grade: 5 }), submission(2, 2, { grade: 4 })],
  ], [{ success: false, message: "Nothing was saved" }, { success: true }]);
  course.rate(0, 5, "Works offline");
  course.rate(1, 4, "Clear design");
  let popup = course.popup();
  assert.deepEqual([popup.ratings, popup.uploadNotes], [[5, 4], ["", ""]]);
  assert.deepEqual(course.notes(), []);

  await popup.finalize();
  assert.equal(course.notes().length, 2);
  popup = course.popup();
  assert.deepEqual(popup.ratings, [1, 5, 4]);
  assert.deepEqual(popup.uploadNotes, [UPLOADED, "", UPLOADED_AGAIN]);

  // Opening a preview clears that project's mark.
  course.all("button", /Preview/)[2].props.onClick();
  course.all("PreviewDetailComponent")[0].props.setShowPreviewDetailProject(false);
  popup = course.popup();
  assert.deepEqual(popup.uploadNotes, [UPLOADED, "", ""]);

  await popup.finalize();
  assert.deepEqual(course.sent[1], [
    { project_id: "3", version: 1, grade: 1, reason: "" },
    { project_id: "1", version: 1, grade: 5, reason: "Works offline" },
    { project_id: "2", version: 2, grade: 4, reason: "Clear design" },
  ]);
  // Once graded, no project needs a mark.
  assert.deepEqual(course.notes(), []);
  course.page.unmount();
});

test("a project uploaded after the class was finalized can still be graded, on its own", async () => {
  // Group 1 was graded when the class was finalized; group 2 uploaded afterwards.
  const course = await lecturerClass([
    [submission(1, 2, { grade: 5 }), submission(2, 1)],
    [submission(1, 2, { grade: 5 }), submission(2, 2, { grade: 3 })],
  ], [{ success: true }]);
  // The first project's status used to decide, so Finalize was hidden here.
  assert.equal(course.all("button", /Finalized/).length, 1);
  assert.match(text(course.page.render()), /Not Yet Graded/);

  // Position 1: the graded project's read-only rating comes first.
  course.rate(1, 3);
  const popup = course.popup();
  assert.deepEqual(course.all("ConfirmationFinalized")[0].props.projects.map((project) => project.id), [2]);
  assert.deepEqual(popup.ratings, [3]);
  await popup.finalize();
  // Only the ungraded project, so the graded one isn't graded again.
  assert.deepEqual(course.sent, [[{ project_id: "2", version: 1, grade: 3, reason: "" }]]);

  // Once every project has a grade, Finalize goes away.
  assert.equal(course.all("button", /Finalized/).length, 0);
  course.page.unmount();
});

const graded = (id, version, grade, status_id = 2, reason = grade > 3 ? "First reason" : "") => ({
  id, assessment: { grade, reason }, projectGroups: [],
  projectDetail: { group: id, version, status_id },
});

test("a lecturer corrects a grade while the project waits for the SCC, and keeps what they typed if it's refused", async () => {
  // Group 2 was reviewed by the SCC, so its grade is final.
  const course = await lecturerClass([
    [graded(1, 2, 3), graded(2, 2, 5, 3)],
    [graded(1, 2, 3), graded(2, 2, 5, 3)],
    [graded(1, 3, 4), graded(2, 2, 5, 3)],
  ], [{ success: false, message: "Nothing was saved" }, { success: true }]);
  const editButtons = () => course.all("button", /^Edit Grade$/);
  const editable = () => course.all("Rating").filter((rating) => rating.props.onValueChange);
  assert.equal(editButtons().length, 1);
  assert.equal(editable().length, 0);

  editButtons()[0].props.onClick();
  assert.equal(editable().length, 1);
  assert.equal(editable()[0].props.value, 3);
  editable()[0].props.onValueChange(4);
  // Above 3 needs a reason, so nothing is sent without one.
  await course.all("button", /^Save Grade$/)[0].props.onClick();
  assert.deepEqual(course.sent, []);

  course.all("Textarea")[0].props.onChange({ target: { value: "Looked again" } });
  await course.all("button", /^Save Grade$/)[0].props.onClick();
  await course.page.settle();
  // Refused: the form stays open with the lecturer's grade and reason.
  assert.equal(editable()[0].props.value, 4);
  assert.equal(course.all("Textarea")[0].props.value, "Looked again");

  await course.all("button", /^Save Grade$/)[0].props.onClick();
  await course.page.settle();
  const correction = { project_id: "1", version: 2, grade: 4, reason: "Looked again" };
  assert.deepEqual(course.sent, [{ corrected: correction }, { corrected: correction }]);
  // Saved: the form closes and the page shows the reloaded grade.
  assert.equal(editable().length, 0);
  assert.match(text(course.page.render()), /4 of 5/);

  // Cancel drops the edit without sending anything.
  editButtons()[0].props.onClick();
  course.all("button", /^Cancel$/)[0].props.onClick();
  assert.equal(editable().length, 0);
  assert.equal(course.sent.length, 2);
  course.page.unmount();
});

/** Opens Edit Grade on the first card and picks `rating` stars with `reason`. */
const editFirstGrade = (course, rating, reason) => {
  course.all("button", /^Edit Grade$/)[0].props.onClick();
  course.all("Rating").find((node) => node.props.onValueChange).props.onValueChange(rating);
  if (reason !== undefined) course.all("Textarea")[0].props.onChange({ target: { value: reason } });
};
const saveGrade = async (course) => {
  await course.all("button", /^Save Grade$/)[0].props.onClick();
  await course.page.settle();
};
const CHANGED = /Graded again since you opened this: now 2 of 5\. Save Grade replaces it\./;

test("a correction refused because another lecturer changed the grade shows that grade before it can replace it", async () => {
  // The other lecturer lowered it from 5 to 2 while this form was open.
  const course = await lecturerClass([
    [graded(1, 2, 5)],
    [graded(1, 3, 2, 2, "Copied code found")],
    [graded(1, 4, 4, 2, "Looked again")],
  ], [{ success: false, message: "Nothing was saved" }, { success: true }]);
  editFirstGrade(course, 4, "Looked again");
  assert.doesNotMatch(text(course.page.render()), CHANGED);

  await saveGrade(course);
  assert.match(text(course.page.render()), CHANGED);
  // What the lecturer typed stays.
  assert.equal(course.all("Textarea")[0].props.value, "Looked again");

  // Saving again is a choice made after seeing the 2, so it sends the version that has it.
  await saveGrade(course);
  assert.deepEqual(course.sent.map(({ corrected }) => corrected.version), [2, 3]);
  assert.equal(course.all("button", /^Save Grade$/).length, 0);
  course.page.unmount();
});

test("a reload for another reason shows a grade changed meanwhile before a save can replace it", async () => {
  // Deleting a waiting group reloads the page, which brings the other lecturer's grade.
  const course = await lecturerClass([
    [graded(1, 2, 5)],
    [graded(1, 3, 2, 2, "Copied code found")],
    [graded(1, 4, 4, 2, "Looked again")],
  ], [{ success: true }]);
  editFirstGrade(course, 4, "Looked again");
  course.all("button", /Delete Group/)[0].props.onClick();
  await course.page.settle();
  // Nothing was sent, and the 2 shows before the lecturer saves.
  assert.deepEqual(course.sent, []);
  assert.match(text(course.page.render()), CHANGED);
  assert.equal(course.all("Textarea")[0].props.value, "Looked again");

  await saveGrade(course);
  assert.deepEqual(course.sent.map(({ corrected }) => corrected.version), [3]);
  course.page.unmount();
});

test("an unrelated reload doesn't move an open correction's version", async () => {
  // Nobody graded it meanwhile, so the save still says which version the form started on.
  const course = await lecturerClass([[graded(1, 2, 5)], [graded(1, 2, 5)], [graded(1, 3, 4)]], [{ success: true }]);
  editFirstGrade(course, 4, "Looked again");
  course.all("button", /Delete Group/)[0].props.onClick();
  await course.page.settle();
  assert.doesNotMatch(text(course.page.render()), /Graded again since/);
  await saveGrade(course);
  assert.deepEqual(course.sent.map(({ corrected }) => corrected.version), [2]);
  course.page.unmount();
});

test("an open correction closes once the SCC has reviewed the project", async () => {
  const course = await lecturerClass([[graded(1, 2, 5)], [graded(1, 2, 5, 3)]], [{ success: false, message: "Check them and try again." }]);
  editFirstGrade(course, 4, "Looked again");
  await saveGrade(course);
  assert.equal(course.all("button", /^Save Grade$/).length, 0);
  assert.equal(course.all("button", /^Edit Grade$/).length, 0);
  course.page.unmount();
});

test("a grade lowered to 3 stars or less is sent without the hidden reason", async () => {
  const course = await lecturerClass([[graded(1, 2, 5)], [graded(1, 3, 3)]], [{ success: true }]);
  editFirstGrade(course, 3);
  await saveGrade(course);
  assert.deepEqual(course.sent, [{ corrected: { project_id: "1", version: 2, grade: 3, reason: "" } }]);
  course.page.unmount();
});

test("Finalized At is the class's first finalization, not the latest grade", async () => {
  const course = await lecturerClass([{
    finalizedAt: "2026-03-01T08:30:00.000Z",
    updatedProjects: [{ ...graded(1, 2, 5), assessment: { grade: 5, reason: "r", created_at: "2026-05-09T10:00:00.000Z" } }],
  }]);
  const shown = text(course.page.render());
  assert.match(shown, /March 01, 2026/);
  assert.doesNotMatch(shown, /May 09, 2026/);
  course.page.unmount();
});

test("deleting a waiting group keeps the lecturer's ratings", async () => {
  const course = await lecturerClass([[submission(1, 1), submission(2, 1)], [submission(1, 1), submission(2, 1)]]);
  course.rate(0, 5, "Works offline");
  course.rate(1, 2);
  course.all("button", /Delete Group/)[0].props.onClick();
  await course.page.settle();
  assert.deepEqual(course.popup().ratings, [5, 2]);
  assert.equal(course.all("Textarea")[0].props.value, "Works offline");
  assert.deepEqual(course.notes(), []);
  course.page.unmount();
});

test("HoP requests use the selected semester, discard stale projects and refresh the current selection", async () => {
  const calls = [];
  let finishOld;
  const page = await harness("(pages)/(hop)/dashboard-hop/page.tsx", {}, {
    "@/app/(pages)/(student)/dashboard/action": semesterActions(),
    "./actions": {
      getAllCategory: async () => ({ success: true, data: [] }),
      getAllMajor: async () => ({ success: true, data: [{ id: 17, name: "Major" }] }),
      getAllTech: async () => ({ success: true, data: [] }),
      getAllProjects: (...args) => { calls.push(args); return args[2] === "semester-A" ? new Promise((resolve) => { finishOld = resolve; }) : Promise.resolve({ success: true, data: { marker: "new" } }); },
    },
  });
  let tree = await page.settle();
  assert.deepEqual(calls, [["", "17", "semester-A", "not reviewed", 1]]);
  elements(tree).find((node) => node.type === "SemesterPicker").props.setCurrentSemester({ data: { SemesterId: "semester-B" } });
  tree = await page.settle();
  finishOld({ success: true, data: { marker: "old" } });
  tree = await page.settle();
  const dashboard = elements(tree).find((node) => node.type === "DashboardHopComponent");
  assert.equal(dashboard.props.projects.marker, "new");
  dashboard.props.setShowDevelopers(true);
  const detail = elements(page.render()).find((node) => node.type === "ProjectDetailHop");
  detail.props.onProjectDecisionComplete();
  await page.settle();
  assert.equal(calls.at(-1)[2], "semester-B");
  page.unmount();
});

test("Admin detail reads the route hook ID and reports failed or empty project responses without throwing", async () => {
  for (const response of [undefined, { success: false }, { success: true, data: [] }, { success: true, data: [{ projectDetail: { title: "Admin project" }, projectGroups: [], galleries: [], is_disable: 0 }] }]) {
    const ids = [];
    const routeParams = () => ({ id: "42" });
    const page = await harness("(pages)/(admin)/detail-admin-project/[id]/page.tsx", {}, {
      "next/navigation": { useParams: routeParams },
      "./actions": {
        getAllCategory: async () => ({ success: true, data: [] }),
        getAllMajor: async () => ({ success: true, data: [] }),
        getAllTech: async () => ({ success: true, data: [] }),
        getProjectDetail: async (id) => { ids.push(id); return response; },
      },
    });
    const tree = await page.settle();
    assert.deepEqual(ids, ["42"]);
    if (response?.data?.length) assert.match(text(tree), /Admin project/);
    else assert.ok(elements(tree).some((node) => node.props.role === "alert"));
    page.unmount();
  }
});

for (const role of ["Scc", "Hop"]) {
  test(`${role} filters and project cards support keyboard activation and return focus`, async () => {
    const selected = [];
    const lists = {
      reviewed: { list: "reviewed", ...listPage([{ id: 1, projectDetail: { title: "Reviewed project" } }]) },
      "not reviewed": { list: "not reviewed", ...listPage([{ id: 2, projectDetail: { title: "Pending project" } }]) },
    };
    const props = {
      projects: lists["not reviewed"], selectedList: "not reviewed", setSelectedList(list) { props.selectedList = list; }, onPage() {},
      focusOnMount: false, showDevelopers: false, expand: true, setShowDevelopers() {},
      setSelectedDetailProject: (project) => selected.push(project.id), handleScrollToTop() {},
    };
    const page = await harness(`components/dashboard-${role.toLowerCase()}/Dashboard${role}Component.tsx`, props);
    page.render();
    assert.equal(page.focused, undefined);
    props.focusOnMount = true;
    page.render();
    assert.match(text(page.focused), /Not Yet Review/);
    for (const reviewed of [false, true]) {
      if (reviewed) {
        elements(page.render()).find((node) => node.type === "button" && text(node).startsWith("Reviewed")).props.onClick();
        // Until the other list is loaded, its tab doesn't show the projects of this one.
        assert.ok(!elements(page.render()).some((node) => node.props.role === "button"));
        props.projects = lists.reviewed;
      }
      const tree = page.render();
      assert.equal(elements(tree).filter((node) => node.type === "button" && Object.hasOwn(node.props, "aria-pressed")).length, 2);
      const card = elements(tree).find((node) => node.props.role === "button");
      assert.equal(card.props.tabIndex, 0);
      for (const key of ["Enter", " "]) {
        let prevented = false;
        card.props.onKeyDown({ key, preventDefault() { prevented = true; }, currentTarget: { click: card.props.onClick } });
        assert.equal(prevented, true);
      }
    }
    assert.deepEqual(selected, [2, 2, 1, 1]);
    page.unmount();

    // Back from a reviewed project, the focus returns to the tab that is still open.
    const reviewedPage = await harness(`components/dashboard-${role.toLowerCase()}/Dashboard${role}Component.tsx`, props);
    reviewedPage.render();
    assert.match(text(reviewedPage.focused), /^Reviewed/);
    const takesFocus = elements(reviewedPage.render()).filter((node) => node.type === "button" && node.props.ref);
    assert.deepEqual(takesFocus.map((node) => node.props["aria-pressed"]), [true]);
    reviewedPage.unmount();
  });

  test(`${role} decisions focus detail, confirm accessibly, preserve failures and refresh only after success`, async () => {
    const events = [], decisions = [];
    let respond = async () => ({ success: false });
    const page = await harness(`components/dashboard-${role.toLowerCase()}/ProjectDetail${role}.tsx`, {
      selectedDetailProject: { id: 42, projectDetail: { title: "A project" }, projectGroups: [], galleries: [] },
      setShowDevelopers: (open) => events.push(open),
      fetchProjectData: () => events.push("refresh"), onProjectDecisionComplete: () => events.push("refresh"), toast() {},
    }, {
      [`@/app/(pages)/(${role.toLowerCase()})/dashboard-${role.toLowerCase()}/actions`]: {
        setProjectStatus: async (...args) => { decisions.push(args); return respond(); },
      },
    });
    let tree = page.render();
    assert.match(text(page.focused), /Back to Dashboard/);
    const mainFinalize = () => elements(page.render()).find((node) => node.type === "button" && text(node).trim() === "Finalize");
    assert.equal(mainFinalize().props.disabled, true);
    const choices = elements(tree).filter((node) => node.type === "button" && Object.hasOwn(node.props, "aria-pressed"));
    assert.equal(choices.length, 2);
    choices[1].props.onClick();
    assert.equal(mainFinalize().props.disabled, false);
    mainFinalize().props.onClick();
    tree = page.render();
    const dialog = () => elements(page.render()).find((node) => node.type === "Dialog");
    const content = () => elements(dialog()).find((node) => node.type === "DialogContent");
    const confirm = () => elements(content()).find((node) => node.type === "button" && /Finaliz/.test(text(node)));
    assert.equal(dialog().props.open, true);
    assert.ok(elements(content()).some((node) => node.type === "DialogTitle"));
    assert.ok(elements(content()).some((node) => node.type === "DialogDescription"));
    elements(content()).find((node) => node.type === "button" && text(node).trim() === "Cancel").props.onClick();
    assert.equal(dialog().props.open, false);
    content().props.onCloseAutoFocus({ preventDefault() {} });
    assert.equal(text(page.focused).trim(), "Finalize");
    mainFinalize().props.onClick();
    for (const fail of [async () => ({ success: false }), async () => { throw new Error("Offline"); }]) {
      respond = fail;
      await confirm().props.onClick();
      assert.equal(dialog().props.open, true);
      assert.notEqual(confirm().props.disabled, true);
      assert.equal(confirm().props["aria-disabled"], false);
      assert.match(text(elements(content()).find((node) => node.props.role === "alert")), /could not be finalized/);
      assert.deepEqual(events, []);
    }
    let finish;
    respond = () => new Promise((resolve) => { finish = resolve; });
    const submit = confirm().props.onClick;
    const pending = submit();
    await submit();
    assert.equal(decisions.length, 3);
    assert.notEqual(confirm().props.disabled, true);
    assert.equal(confirm().props["aria-disabled"], true);
    dialog().props.onOpenChange(false);
    assert.equal(dialog().props.open, true);
    finish({ success: true });
    await pending;
    assert.deepEqual(decisions.at(-1), [42, 1]);
    assert.deepEqual(events, [false, "refresh"]);
    assert.equal(dialog().props.open, false);
    elements(page.render()).find((node) => node.type === "button" && text(node).includes("Back to Dashboard")).props.onClick();
    assert.equal(events.at(-1), false);
    page.unmount();
  });
}

test("user editor uses the shared modal, restores focus and preserves failed saves", async () => {
  let success = false, focused = false;
  const events = [];
  const page = await harness("components/manage-users/PopUpUsers.tsx", {
    selectedUserToUpdate: { id: 1, role: "Lecturer", name: "Lecturer" },
    setOpenPopUpUsers: (open) => events.push(open), fetchData: () => events.push("refresh"),
    restoreFocusRef: { current: { focus: () => { focused = true; } } },
  }, {
    "@/app/(pages)/(admin)/manage-users/actions": {
      getAllMajor: async () => ({ success: true, data: [] }),
      updateUserRole: async () => ({ success, message: "Please retry" }),
    },
  });
  let tree = await page.settle();
  assert.equal(tree.type, "Dialog");
  tree.props.onOpenChange(false);
  assert.deepEqual(events, [false]); events.length = 0;
  elements(tree).find((node) => node.type === "DialogContent").props.onCloseAutoFocus({ preventDefault() {} });
  assert.equal(focused, true);
  await elements(tree).find((node) => node.type === "button" && text(node).trim() === "Save").props.onClick();
  tree = page.render();
  assert.match(text(elements(tree).find((node) => node.props.role === "alert")), /Please retry/);
  assert.equal(events.length, 0);
  success = true;
  await elements(tree).find((node) => node.type === "button" && text(node).trim() === "Save").props.onClick();
  assert.deepEqual(events, ["refresh", false]);
  page.unmount();
});

test("Admin visibility buttons expose selection, block pending updates and retain failed updates", async () => {
  let finish, hidden = 0, id = "42", loaded;
  const sent = [];
  const routeParams = () => ({ id });
  const page = await harness("(pages)/(admin)/detail-admin-project/[id]/page.tsx", {}, {
    "next/navigation": { useParams: routeParams },
    "./actions": {
      getAllCategory: async () => ({ success: true, data: [] }),
      getAllMajor: async () => ({ success: true, data: [] }),
      getAllTech: async () => ({ success: true, data: [] }),
      getProjectDetail: async (project) => {
        loaded = project;
        return { success: true, data: [{ projectDetail: { title: "Project" }, is_disable: hidden, projectGroups: [], galleries: [] }] };
      },
      setProjectVisibility: (...args) => { sent.push(args); return new Promise((resolve) => { finish = resolve; }); },
    },
  });
  await page.settle();
  const buttons = () => elements(page.render()).filter((node) => node.type === "button" && /^(Show|Hide) Project$/.test(text(node).trim()));
  assert.equal(buttons().length, 2);
  assert.equal(buttons()[0].props["aria-pressed"], true);
  // Both clicks use the handlers of one render, so the second can't rely on a redraw to block it.
  const [show, hide] = buttons().map((node) => node.props.onClick);
  hide();
  show();
  assert.ok(buttons().every((node) => !node.props.disabled && node.props["aria-disabled"]));
  buttons()[1].props.onClick();
  assert.deepEqual(sent, [["42", 1]]);
  finish({ success: false });
  await page.settle();
  assert.match(text(page.render()), /visibility could not be updated/);
  assert.ok(buttons().every((node) => !node.props.disabled && !node.props["aria-disabled"]));
  assert.equal(buttons()[0].props["aria-pressed"], true);
  buttons()[1].props.onClick();
  hidden = 1;
  finish({ success: true });
  await page.settle();
  assert.equal(buttons()[1].props["aria-pressed"], true);
  assert.ok(buttons().every((node) => !node.props.disabled && !node.props["aria-disabled"]));
  assert.doesNotMatch(text(page.render()), /visibility could not be updated/);

  // Another admin may have changed it since this page loaded. So each button asks for
  // its own state, even when the page says that the project is already in it.
  sent.length = 0;
  for (const isDisable of [1, 0, 0]) {
    buttons()[isDisable].props.onClick();
    hidden = isDisable;
    finish({ success: true });
    await page.settle();
    assert.equal(buttons()[isDisable].props["aria-pressed"], true);
  }
  assert.deepEqual(sent, [["42", 1], ["42", 0], ["42", 0]]);

  // A save that ends after another project was opened leaves that project's page alone.
  const error = /visibility could not be updated/;
  for (const result of [() => ({ success: true }), () => ({ success: false }), () => Promise.reject(new Error("Offline"))]) {
    id = "42";
    await page.settle();
    buttons()[1].props.onClick();
    id = "43";
    await page.settle();
    finish(result());
    await page.settle();
    assert.equal(loaded, "43", "the first project isn't loaded again");
    assert.doesNotMatch(text(page.render()), error);
  }
  // An error that was already showing doesn't move along either.
  buttons()[1].props.onClick();
  finish({ success: false });
  await page.settle();
  assert.match(text(page.render()), error);
  id = "42";
  await page.settle();
  assert.doesNotMatch(text(page.render()), error);
  page.unmount();
});

test("a project that an admin hid says so on its students' and lecturer's own pages", async () => {
  const note = async (project) => text((await harness("components/HiddenNote.tsx", { project })).render());
  assert.equal(await note({ is_disable: 1 }), "Hidden from Explore by an admin");
  assert.equal(await note({ is_disable: 0 }), "");

  const projects = [submission(1, 1, { id: 1 }), submission(2, 1, { id: 2 })].map((project) => ({ ...project, galleries: [] }));
  const load = async () => ({ success: true, data: projects });
  const routeParams = () => ({ id: "42" });
  const searchParams = () => new URLSearchParams();
  const signedIn = () => ({ session: { nim: "001", name: "Student" } });
  const pages = {
    portfolio: await harness("(pages)/(student)/profile/page.tsx", {}, {
      "./actions": { getCurrStudentProject: load }, "@/app/context/AuthContext": { useAuth: signedIn },
    }),
    "portfolio by id": await harness("(pages)/(student)/profile/[id]/page.tsx", {}, {
      "../actions": { getCurrStudentProject: load }, "next/navigation": { useParams: routeParams, useSearchParams: searchParams },
    }),
    history: await harness("(pages)/(lecturer)/history-lecturer/page.tsx", {}, { "./action": {
      getAllSemester: async () => ({ success: true, data: semesters }),
      getCurrentSemester: async () => ({ success: true, data: { SemesterId: "2026-1" } }),
      getHistoryByLecturer: async () => ({ success: true, data: listPage(projects) }),
    } }),
    class: (await lecturerClass([projects])).page,
  };
  for (const [name, page] of Object.entries(pages)) {
    const notes = elements(await page.settle()).filter((node) => node.type === "HiddenNote");
    assert.deepEqual(notes.map((node) => node.props.project), projects, name);
    page.unmount();
  }
});

test("admin dashboard and lecturer history wait for currentSemester before fetching filtered rows", async () => {
  let resolveAdminSemester;
  const adminProjectCalls = [];
  const adminPage = await harness("(pages)/(admin)/dashboard-admin/page.tsx", {}, {
    "./actions": {
      getAllCategory: async () => ({ success: true, data: [] }),
      getAllMajor: async () => ({ success: true, data: [] }),
      getAllSemester: async () => ({ success: true, data: semesters }),
      getCurrentSemester: () => new Promise((resolve) => { resolveAdminSemester = resolve; }),
      getAllProjects: async (...args) => {
        adminProjectCalls.push(args);
        return { success: true, data: listPage([]) };
      },
    },
  });
  await adminPage.settle();
  assert.equal(adminProjectCalls.length, 0);
  resolveAdminSemester({ success: true, data: { SemesterId: "2026-1", Description: "Semester 2026-1" } });
  await adminPage.settle();
  assert.deepEqual(adminProjectCalls, [["", "", "", "2026-1", "submitted", 1]]);
  adminPage.unmount();

  let resolveLecturerSemester;
  const historyCalls = [];
  const historyPage = await harness("(pages)/(lecturer)/history-lecturer/page.tsx", {}, {
    "./action": {
      getAllSemester: async () => ({ success: true, data: semesters }),
      getCurrentSemester: () => new Promise((resolve) => { resolveLecturerSemester = resolve; }),
      getHistoryByLecturer: async (...args) => {
        historyCalls.push(args);
        return { success: true, data: listPage([]) };
      },
    },
  });
  await historyPage.settle();
  assert.equal(historyCalls.length, 0);
  resolveLecturerSemester({ success: true, data: { SemesterId: "2026-1", Description: "Semester 2026-1" } });
  await historyPage.settle();
  assert.deepEqual(historyCalls, [["2026-1", "001", "", 1]]);
  historyPage.unmount();
});

const none = async () => ({ success: true, data: [] });
const filters = { getAllCategory: none, getAllMajor: none, getAllTech: none, ...semesterActions() };
const search = (tree, value) => elements(tree).find((node) => node.type === "input").props.onChange({ target: { value } });
// Every paged list: its page, what the page's request gets before the page number, and one of its filters.
const pagedLists = {
  Explore: {
    path: "(pages)/explore/page.tsx", action: "getAllProjects", args: ["", "", "", ""], filterAt: 1,
    filter: (tree, value) => elements(tree).find((node) => node.type === "DDMenu").props.setSelectedValue(value),
  },
  "The admin dashboard": {
    path: "(pages)/(admin)/dashboard-admin/page.tsx", action: "getAllProjects", args: ["", "", "", "semester-A", "submitted"], filterAt: 0, filter: search,
  },
  "The SCC dashboard": {
    path: "(pages)/(scc)/dashboard-scc/page.tsx", action: "getAllProjects", args: ["", "", "semester-A", "not reviewed"], filterAt: 0, filter: search,
  },
  "The HoP dashboard": {
    path: "(pages)/(hop)/dashboard-hop/page.tsx", action: "getAllProjects", args: ["", "17", "semester-A", "not reviewed"], filterAt: 0, filter: search,
  },
  "Manage Transactions": {
    path: "(pages)/(admin)/manage-transactions/page.tsx", action: "getAllTransactions", args: [""], filterAt: 0, filter: search,
  },
  "The lecturer's history": {
    path: "(pages)/(lecturer)/history-lecturer/page.tsx", action: "getHistoryByLecturer", args: ["semester-A", "001", ""], filterAt: 2, filter: search,
  },
};
/** Opens a paged list. `answer` gets the page number and returns what the backend does. */
async function openList({ path, action, args }, answer = (page) => pageOf(page)) {
  const calls = [];
  const actions = {
    ...filters,
    ...(path.includes("hop") && { getAllMajor: async () => ({ success: true, data: [{ id: 17, name: "Major" }, { id: 18, name: "Other major" }] }) }),
    // Explore also passes a signal to cancel the request.
    [action]: async (...all) => { const sent = all.slice(0, args.length + 1); calls.push(sent); return answer(sent.at(-1), sent); },
  };
  const page = await harness(path, {}, {
    "./actions": actions, "./action": actions, "@/app/(pages)/(student)/dashboard/action": semesterActions(),
    "../../components/DDMenu": { __esModule: true, default: "DDMenu" },
  });
  await page.settle();
  return {
    page, calls, toasts: page.toasts,
    /** The part of the page that shows the list and its page buttons. */
    get shown() {
      const { props } = elements(page.render()).find((node) => /^(PageControls|ExploreComponent|Dashboard(Scc|Hop)Component)$/.test(node.type));
      return { ...props, list: props.projects ?? props.list };
    },
    async goTo(number) { this.shown.onPage(number); await page.settle(); },
  };
}
/** Page `page` of 60 rows. */
const pageOf = (page, total = 60) => ({ success: true, data: listPage(
  (page - 1) * 20 < total ? [{ id: page, projectDetail: { title: `Project of page ${page}` }, course_name: `Course of page ${page}` }] : [],
  { page, total },
) });

for (const [name, list] of Object.entries(pagedLists)) {
  test(`${name} loads one page at a time, and page 1 when a filter changes`, async () => {
    const open = await openList(list);
    assert.deepEqual(open.calls, [[...list.args, 1]]);
    await open.goTo(3);
    assert.equal(open.shown.list.page, 3);
    // Both the new filter and the way back to the earlier one start at page 1, with one request each.
    for (const value of ["7", ""]) {
      list.filter(open.page.render(), value);
      await open.page.settle();
      assert.equal(open.shown.list.page, 1);
    }
    assert.deepEqual(open.calls.slice(1), [
      [...list.args, 3], [...list.args.with(list.filterAt, "7"), 1], [...list.args, 1],
    ]);
    open.page.unmount();
  });

  test(`${name} falls back to the last page when the open one is gone`, async () => {
    let total = 60;
    const open = await openList(list, (page) => pageOf(page, total));
    total = 40;
    await open.goTo(3);
    assert.deepEqual(open.calls.map((call) => call.at(-1)), [1, 3, 2]);
    assert.equal(open.shown.list.page, 2);
    assert.deepEqual(open.toasts, []);
    open.page.unmount();
  });

  test(`${name} ignores a late answer for a page that was left`, async () => {
    const waiting = {};
    const open = await openList(list, (page) => page === 1 ? pageOf(1) : new Promise((resolve) => { waiting[page] = () => resolve(pageOf(page)); }));
    await open.goTo(2);
    assert.equal(open.shown.list.page, 1, "the open page stays until the next one is there");
    await open.goTo(3);
    for (const page of [3, 2]) {
      waiting[page]();
      await open.page.settle();
      assert.equal(open.shown.list.page, 3);
    }
    open.page.unmount();
  });

  test(`${name} keeps the open page and says so when another can't be loaded, and loads it on the next click`, async () => {
    let offline = true;
    const open = await openList(list, (page) => page === 2 && offline ? { success: false, message: "Offline" } : pageOf(page));
    await open.goTo(2);
    assert.equal(open.shown.list.page, 1);
    assert.equal(open.toasts.length, 1);
    assert.match(open.toasts[0].title, /^Could not load/);
    assert.equal(open.toasts[0].description, "Offline");
    offline = false;
    await open.goTo(2);
    assert.equal(open.shown.list.page, 2);
    assert.deepEqual(open.calls.map((call) => call.at(-1)), [1, 2, 2]);
    open.page.unmount();
  });

  test(`${name} says nothing about a request that fails after the user left`, async () => {
    let fail;
    const open = await openList(list, (page) => page === 1 ? pageOf(1) : new Promise((resolve) => { fail = () => resolve({ success: false, message: "Offline" }); }));
    await open.goTo(2);
    open.page.unmount();
    fail();
    await new Promise(setImmediate);
    assert.deepEqual(open.toasts, []);
  });
}

// The second tab of each dashboard: its list, and a click on it.
const secondTabs = {
  "The admin dashboard": ["graded", (open) => elements(open.page.render()).find((node) => node.type === "div" && node.props.onClick && /Graded By Lecturer/.test(text(node))).props.onClick()],
  "The SCC dashboard": ["reviewed", (open) => open.shown.setSelectedList("reviewed")],
  "The HoP dashboard": ["reviewed", (open) => open.shown.setSelectedList("reviewed")],
};
/** The page shown under the selected tab, if that tab's list is there. */
const shownTab = (name, open) => name === "The admin dashboard" ? open.shown.list : open.shown.list?.list === open.shown.selectedList && open.shown.list;

test("the dashboards load only the selected tab, from its first page", async () => {
  for (const [name, [other, select]] of Object.entries(secondTabs)) {
    let finish;
    const open = await openList(pagedLists[name], (page, sent) => sent.includes(other)
      ? new Promise((resolve) => { finish = () => resolve(pageOf(page)); })
      : { ...pageOf(page), data: { ...pageOf(page).data, "count submitted": 7, "count reviewed": 7 } });
    await open.goTo(3);
    assert.equal(shownTab(name, open).page, 3, name);
    select(open);
    await open.page.settle();
    assert.deepEqual(open.calls.at(-1), [...pagedLists[name].args.with(-1, other), 1], name);
    // The other tab's projects never show under this one. Its badge still counts.
    assert.ok(!shownTab(name, open), name);
    if (name === "The admin dashboard") {
      assert.doesNotMatch(text(open.page.render()), /Project of page|No Data/);
      assert.match(text(open.page.render()), /Submitted By Student 7/);
    } else {
      assert.equal(open.shown.projects["count reviewed"], 7);
    }
    finish();
    await open.page.settle();
    assert.equal(shownTab(name, open).page, 1, name);
    open.page.unmount();
  }
});

test("a click on the open tab of a dashboard loads it again, from its first page", async () => {
  for (const [name, [other, select]] of Object.entries(secondTabs)) {
    let offline = true;
    const open = await openList(pagedLists[name], (page, sent) => sent.includes(other) && offline ? { success: false, message: "Offline" } : pageOf(page));
    select(open);
    await open.page.settle();
    assert.ok(!shownTab(name, open), name);
    assert.equal(open.toasts.length, 1, name);
    offline = false;
    select(open);
    await open.page.settle();
    assert.equal(shownTab(name, open).page, 1, name);
    await open.goTo(3);
    select(open);
    await open.page.settle();
    assert.equal(shownTab(name, open).page, 1, name);
    // One request for each click.
    const tab = pagedLists[name].args.with(-1, other);
    assert.deepEqual(open.calls.slice(1), [[...tab, 1], [...tab, 1], [...tab, 3], [...tab, 1]], name);
    open.page.unmount();
  }
});

test("SCC and HoP find their tab and page again when they close a project", async () => {
  for (const role of ["SCC", "HoP"]) {
    const open = await openList(pagedLists[`The ${role} dashboard`]);
    open.shown.setSelectedList("reviewed");
    await open.page.settle();
    await open.goTo(2);
    const requests = open.calls.length;
    const { setShowDevelopers, setSelectedDetailProject } = open.shown;
    setSelectedDetailProject({ id: 2 });
    setShowDevelopers(true);
    const detail = elements(await open.page.settle()).find((node) => /^ProjectDetail(Scc|Hop)$/.test(node.type));
    detail.props.setShowDevelopers(false);
    await open.page.settle();
    assert.deepEqual([open.shown.selectedList, open.shown.list.page, open.shown.focusOnMount], ["reviewed", 2, true], role);
    assert.equal(open.calls.length, requests, role);
    open.page.unmount();
  }
});

test("HoP never sees one major's projects under another", async () => {
  let finish;
  const open = await openList(pagedLists["The HoP dashboard"], (page, sent) => sent[1] === "18"
    ? new Promise((resolve) => { finish = () => resolve(pageOf(page)); })
    : pageOf(page));
  await open.goTo(2);
  elements(open.page.render()).find((node) => node.type === "select").props.onChange({ target: { value: "18" } });
  await open.page.settle();
  assert.deepEqual(open.calls.at(-1), ["", "18", "semester-A", "not reviewed", 1]);
  assert.equal(open.shown.projects, undefined);
  finish();
  await open.page.settle();
  assert.equal(open.shown.list.page, 1);
  open.page.unmount();
});

test("rows keep counting on later pages, and only a loaded list can be empty", async () => {
  for (const name of ["The admin dashboard", "Manage Transactions"]) {
    const open = await openList(pagedLists[name]);
    await open.goTo(3);
    const firstCell = elements(open.page.render()).find((node) => node.type === "TableCell");
    assert.equal(text(firstCell), "41.", name);
    open.page.unmount();
  }
  for (const name of ["The admin dashboard", "Manage Transactions", "The lecturer's history"]) {
    let finish;
    const open = await openList(pagedLists[name], () => new Promise((resolve) => { finish = () => resolve(pageOf(1, 0)); }));
    assert.doesNotMatch(text(open.page.render()), /No Data/, name);
    finish();
    assert.match(text(await open.page.settle()), /No Data/, name);
    open.page.unmount();
  }
});

test("Manage Transactions shows the first page after an import or a removal, and suggests every scope", async () => {
  const scopes = { semesterIds: ["semester-B", "semester-A"], importBatchIds: ["batch-2", "batch-1"] };
  let asked = 0;
  const calls = [];
  const page = await harness("(pages)/(admin)/manage-transactions/page.tsx", {}, { "./actions": {
    getAllTransactions: async (...args) => { calls.push(args); return pageOf(args[1]); },
    getClassTransactionScopes: async () => { asked++; return asked === 3 ? { success: false, message: "Offline" } : { success: true, data: scopes }; },
  } });
  const find = (type, label = /(?:)/) => elements(page.render()).find((node) => node.type === type && label.test(text(node)));
  const removal = () => { const { availableSemesters, availableBatches, defaultBatchId } = find("PopUpConfirmation").props; return [[...availableSemesters], [...availableBatches], defaultBatchId]; };
  await page.settle();

  // The rows on screen have neither a semester nor a batch, so the suggestions can't come from them.
  assert.equal(asked, 0);
  find("button", /Remove Transactions/).props.onClick();
  await page.settle();
  assert.deepEqual(removal(), [scopes.semesterIds, scopes.importBatchIds, ""]);

  // From a later page and from the first one: each time one request, for page 1.
  for (const [start, finish] of [
    [3, () => find("PopUpConfirmation").props.onDeleted(5)],
    [3, () => { find("button", /Import CSV/).props.onClick(); find("ImportCsv").props.fetchData({ importBatchId: "batch-1" }); }],
    [1, () => find("ImportCsv").props.fetchData()],
  ]) {
    find("PageControls").props.onPage(start);
    await page.settle();
    calls.length = 0;
    finish();
    await page.settle();
    assert.deepEqual(calls, [["", 1]]);
  }
  assert.match(text(page.render()), /Removed 5 class transactions\./);

  // The batch of the last import comes first, also when the suggestions can't be loaded.
  for (const batches of [["batch-1", "batch-2"], ["batch-1", "batch-2"]]) {
    find("button", /Remove Transactions/).props.onClick();
    await page.settle();
    assert.deepEqual(removal(), [scopes.semesterIds, batches, "batch-1"]);
  }
  assert.equal(asked, 3);
  page.unmount();
});

test("page buttons show once a list has more than one page, and stop at both ends", async () => {
  const render = async (list) => {
    const pages = [];
    const view = (await harness("components/PageControls.tsx", { list, items: "projects", onPage: (page) => pages.push(page) })).render();
    const buttons = elements(view).filter((node) => node.type === "button");
    return { view, buttons, pages };
  };
  for (const list of [undefined, listPage([]), listPage([], { total: 20 })]) assert.equal((await render(list)).view, null);
  for (const [page, disabled] of [[1, [true, false]], [2, [false, false]], [3, [false, true]]]) {
    const { view, buttons, pages } = await render(listPage([], { page, total: 41 }));
    assert.equal(text(elements(view).find((node) => node.props.role === "status")), `41 projects · Page ${page} of 3`);
    assert.deepEqual(buttons.map(text), ["Previous projects page", "Next projects page"]);
    assert.deepEqual(buttons.map((button) => button.props.disabled), disabled);
    for (const button of buttons) button.props.onClick();
    assert.deepEqual(pages, [page - 1, page + 1]);
  }
});

test("Explore and the dashboards count every result and scroll up to a new page", async () => {
  for (const [path, props] of [
    ["components/explore/ExploreComponent.tsx", {}],
    ["components/dashboard-scc/DashboardSccComponent.tsx", { selectedList: "reviewed" }],
    ["components/dashboard-hop/DashboardHopComponent.tsx", { selectedList: "reviewed" }],
  ]) {
    const events = [];
    const projects = { list: "reviewed", ...listPage([{ id: 1, projectDetail: { title: "A project" } }], { page: 2, total: 41 }) };
    const view = await harness(path, { ...props, projects, onPage: (page) => events.push(page), handleScrollToTop: () => events.push("top") });
    const tree = view.render();
    if (path.includes("explore")) assert.match(text(tree), /41 Results Found/);
    const controls = elements(tree).find((node) => node.type === "PageControls");
    assert.equal(controls.props.list, projects);
    controls.props.onPage(3);
    assert.deepEqual(events, [3, "top"], path);
  }
  const loading = await harness("components/explore/ExploreComponent.tsx", { projects: undefined });
  assert.match(text(loading.render()), /0 Results Found/);

  const admin = await openList(pagedLists["The admin dashboard"]);
  await admin.goTo(2);
  assert.deepEqual(admin.page.scrolls, [0]);
  admin.page.unmount();
});
