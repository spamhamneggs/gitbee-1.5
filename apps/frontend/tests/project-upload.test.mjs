import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const sources = Object.fromEntries(await Promise.all(["PopUpInsert", "PopUpJoinGroup"].map(async (name) => {
  const source = await readFile(new URL(`../src/app/components/course/${name}.tsx`, import.meta.url), "utf8");
  return [name, ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText];
})));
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
const control = (tree, label) => elements(tree).find((node) => ["button", "Button"].includes(node.type) && text(node).trim() === label);
const member = { student_id: "2702000001", student_name: "Andi Wijaya", group: 1 };
const defaultProps = {
  course_code: "COMP6047", semester_id: "2026-1", class_id: "LA65E", lecturer_id: "D1", userId: member.student_id,
  groupMembers: [], group: 1, majors: [{ id: 1, name: "Computer Science" }], listStudent: [member], categories: [{ id: 1, name: "Web" }], technologies: [{ id: 1, name: "React" }],
  fetchData() {}, toast() {}, setCurrentStep() {}, setLoading() {}, setShowInsertForm() {},
};

/* eslint-disable @eslint-react/no-unnecessary-use-prefix -- These hooks are deterministic test doubles. */
function harness(name, overrides = {}, actions = {}) {
  const state = [], hooks = [], effects = [], openUrls = new Set();
  let cursor = 0, hookCursor = 0, urls = 0;
  const changed = (index, next) => !hooks[index] || next.some((value, i) => !Object.is(value, hooks[index].next[i]));
  const jsx = (type, props, key) => ({ type, props, key });
  const props = { ...defaultProps, ...overrides };
  const exports = {};
  runInNewContext(sources[name], {
    exports, console,
    URL: {
      createObjectURL() { const url = `blob:${++urls}`; openUrls.add(url); return url; },
      revokeObjectURL: (url) => openUrls.delete(url),
    },
    FileReader: class {
      readAsDataURL() { this.result = "data:application/pdf;base64,JVBERg=="; queueMicrotask(() => this.onload()); }
    },
    require(module) {
      if (module === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (module === "react") return {
        useState(initial) {
          const index = cursor++;
          if (!(index in state)) state[index] = initial;
          return [state[index], (next) => { state[index] = typeof next === "function" ? next(state[index]) : next; }];
        },
        useRef: (current) => ({ current }),
        useMemo(callback, next) {
          const index = hookCursor++;
          if (changed(index, next)) hooks[index] = { next, value: callback() };
          return hooks[index].value;
        },
        useEffect(effect, next) {
          const index = hookCursor++;
          if (!changed(index, next)) return;
          const cleanup = hooks[index]?.cleanup;
          hooks[index] = { next };
          effects.push(() => { cleanup?.(); hooks[index].cleanup = effect(); });
        },
      };
      if (module === "@/app/context/AuthContext") return { useAuth: () => ({ session: { nim: member.student_id } }) };
      if (module === "@/app/(pages)/(student)/course/actions") return { getStudentDataInClass: async () => ({ data: [] }), ...actions };
      if (module === "@/lib/utils") return { cn: (...names) => names.filter(Boolean).join(" ") };
      if (module === "framer-motion") return { motion: { div: "div" } };
      if (module.startsWith("@/components/ui/") || module.startsWith("react-icons/") || ["lucide-react", "next/link", "next/image", "./PopUpJoinGroup"].includes(module)) {
        return new Proxy({ __esModule: true }, { get: (target, key) => key in target ? target[key] : key === "default" ? module.split("/").at(-1) : key });
      }
      throw new Error(`Unexpected module: ${module}`);
    },
  });
  const render = () => {
    cursor = 0; hookCursor = 0;
    const tree = exports.default(props);
    for (const effect of effects.splice(0)) effect();
    return tree;
  };
  const unmount = () => { for (const hook of hooks) hook.cleanup?.(); };
  return { render, unmount, openUrls, props };
}
/* eslint-enable @eslint-react/no-unnecessary-use-prefix */

test("group creation names the actual class and requires consent", async () => {
  const messages = [];
  let created = false;
  const group = harness("PopUpJoinGroup", { toast: (message) => messages.push(message) }, {
    createGroup: async () => { created = true; },
  });
  assert.match(text(group.render()), /Class LA65E/);
  assert.doesNotMatch(text(group.render()), /B012/);
  await control(group.render(), "Create group").props.onClick();
  assert.equal(created, false);
  assert.match(messages[0].description, /agree/);
});

for (const success of [false, true]) {
  test(`group creation ${success ? "refreshes before advancing" : "keeps the current step and shows the failure"}`, async () => {
    const events = [];
    const group = harness("PopUpJoinGroup", {
      setLoading: (busy) => events.push(`busy:${busy}`),
      setCurrentStep: (step) => events.push(`step:${step}`),
      fetchData: async () => { events.push("refresh"); },
      toast: (message) => events.push(message.variant ?? "success"),
    }, { createGroup: async () => ({ success, message: "Student is not enrolled" }) });
    elements(group.render()).find((node) => node.type === "input").props.onChange({ target: { checked: true } });
    await control(group.render(), "Create group").props.onClick();
    assert.deepEqual(events, success
      ? ["busy:true", "success", "refresh", "step:2", "busy:false"]
      : ["busy:true", "destructive", "busy:false"]);
  });
}

test("an existing group opens its review and the dialog restores focus to Upload", () => {
  let focused = false;
  let closed = false;
  const upload = harness("PopUpInsert", {
    groupMembers: [member], restoreFocusRef: { current: { focus: () => { focused = true; } } },
    setShowInsertForm: (open) => { closed = !open; },
  });
  assert.match(text(upload.render()), /Review your group/);
  assert.ok(!elements(upload.render()).some((node) => node.type === "PopUpJoinGroup"));
  const content = elements(upload.render()).find((node) => node.type === "DialogContent");
  content.props.onCloseAutoFocus({ preventDefault() {} });
  assert.equal(focused, true);
  upload.render().props.onOpenChange(false);
  assert.equal(closed, true);
});

test("a failed project submission keeps the filled preview open for retry, without leaking file links", async () => {
  let closed = false;
  let refreshed = false;
  const messages = [];
  const upload = harness("PopUpInsert", {
    groupMembers: [member], setShowInsertForm: () => { closed = true; },
    fetchData: () => { refreshed = true; }, toast: (message) => messages.push(message),
  }, { insertProject: async () => ({ success: false, message: "Please retry" }) });
  control(upload.render(), "Continue to project details").props.onClick();
  for (const [id, value] of [["project_name", "Campus Connect"], ["project_description", "A".repeat(110)], ["github_link", "https://github.com/example/project"], ["project_link", "https://example.com"]]) {
    elements(upload.render()).find((node) => node.props.id === id).props.onChange({ target: { value } });
  }
  // The second gallery choice replaces the first.
  for (const id of ["cover", "gallery", "gallery", "documentation"]) {
    const file = new File(["sample"], id === "documentation" ? "project.pdf" : "project.png");
    const files = id === "gallery" ? [file, new File(["another folder"], file.name)] : [file];
    elements(upload.render()).find((node) => node.props.id === id).props.onChange({ target: { files } });
  }
  elements(upload.render()).find((node) => node.props.id === "category").props.onChange({ target: { value: "1" } });
  elements(upload.render()).find((node) => node.props.id === "major").props.onChange({ target: { value: "1" } });
  await control(upload.render(), "Review project").props.onClick();
  assert.ok(control(upload.render(), "Submit project"), "valid files reach the preview");
  assert.match(text(upload.render()), /Major: Computer Science/);
  const previews = () => elements(upload.render()).filter((node) => /^Gallery Image/.test(node.props.alt)).map(({ key, props }) => [key, props.src]);
  const shown = previews();
  assert.equal(new Set(shown.map(([key]) => key)).size, 2, "files with the same name get their own keys");
  await control(upload.render(), "Submit project").props.onClick();
  assert.equal(closed, false);
  assert.equal(refreshed, false);
  assert.equal(messages.at(-1).variant, "destructive");
  assert.match(text(upload.render()), /Campus Connect/);
  const alert = elements(upload.render()).find((node) => node.props.role === "alert");
  assert.match(text(alert), /Project could not be submitted.*Please retry/);
  assert.ok(control(upload.render(), "Submit project"));
  assert.deepEqual(previews(), shown, "the retry shows the same images");
  assert.equal(upload.openUrls.size, 3, "one link for the cover and one for each gallery image");
  upload.unmount();
  assert.equal(upload.openUrls.size, 0, "closing the form releases the links");
});


test("invalid project fields keep the form open and expose their error messages", async () => {
  const upload = harness("PopUpInsert", { groupMembers: [member] });
  control(upload.render(), "Continue to project details").props.onClick();
  await control(upload.render(), "Review project").props.onClick();
  const nodes = elements(upload.render());
  const category = nodes.find((node) => node.props.id === "category");
  assert.equal(category.props["aria-invalid"], true);
  const error = nodes.find((node) => node.props.id === category.props["aria-describedby"]);
  assert.match(text(error), /Choose a category/);
  assert.equal(error.props.role, "alert");
  assert.equal(control(upload.render(), "Submit project"), undefined);
  assert.match(text(nodes.find((node) => node.props.id === "cover-error")), /Project cover is required/);
  assert.doesNotMatch(text(nodes.find((node) => node.props.id === "cover-error")), /500KB/);
  assert.match(text(nodes.find((node) => node.props.id === "major-error")), /Choose your major/);
  nodes.find((node) => node.props.id === "cover").props.onChange({ target: { files: [new File([new Uint8Array(500 * 1024 + 1)], "cover.png")] } });
  await control(upload.render(), "Review project").props.onClick();
  assert.match(text(elements(upload.render()).find((node) => node.props.id === "cover-error")), /exceeds.*500KB/);
});


test("group messages stay inside the dialog and outside its inert loading content", () => {
  const upload = harness("PopUpInsert");
  const group = elements(upload.render()).find((node) => node.type === "PopUpJoinGroup");
  for (const message of [
    { title: "Agreement Required", description: "Please agree", variant: "destructive" },
    { title: "Group could not be created", description: "Try again", variant: "destructive" },
    { title: "Group created", description: "Review your group" },
  ]) {
    group.props.toast(message);
    const tree = upload.render();
    const announced = elements(tree).find((node) => node.props.role === (message.variant ? "alert" : "status"));
    assert.match(text(announced), new RegExp(message.title));
    const busyContent = elements(tree).find((node) => Object.hasOwn(node.props, "inert"));
    assert.ok(!elements(busyContent).includes(announced));
  }
  group.props.setCurrentStep(2);
  assert.match(text(elements(upload.render()).find((node) => node.props.role === "status")), /Group created/);
  control(upload.render(), "Continue to project details").props.onClick();
  assert.doesNotMatch(text(upload.render()), /Group created/);
});
