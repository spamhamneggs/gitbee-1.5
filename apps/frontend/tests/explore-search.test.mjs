import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const tick = () => new Promise((resolve) => setImmediate(resolve));

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object") return [];
  return [node, ...elements(node.props?.children)];
}

/* eslint-disable @eslint-react/no-unnecessary-use-prefix -- Deterministic hook doubles for unit testing. */
async function exploreHarness(actionsMock) {
  const source = await readFile(
    new URL("../src/app/(pages)/explore/page.tsx", import.meta.url),
    "utf8"
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  });

  const states = [];
  const setters = [];
  const refs = [];
  const dependencies = [];
  const cleanups = [];
  const pendingEffects = [];
  const toasts = [];
  const timers = new Map();
  let nextTimerId = 1;
  let cursor = 0;
  let refCursor = 0;
  let effectCursor = 0;

  const jsx = (type, props) => ({ type, props });
  const scroll = { onChange() {}, clearListeners() {} };
  const toast = (payload) => toasts.push(payload);
  const exports = {};

  runInNewContext(outputText, {
    exports,
    AbortController,
    console,
    setTimeout(callback, delay) {
      const id = nextTimerId++;
      timers.set(id, { callback, delay, cleared: false });
      return id;
    },
    clearTimeout(id) {
      const entry = timers.get(id);
      if (entry) entry.cleared = true;
      timers.delete(id);
    },
    window: {
      matchMedia: () => ({ matches: true }),
      addEventListener() {},
      removeEventListener() {},
      scrollTo() {},
    },
    require(name) {
      if (name === "./actions") return actionsMock;
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "react") {
        return {
          default: {},
          useState(initial) {
            const index = cursor++;
            if (!(index in states)) states[index] = initial;
            setters[index] ??= (next) => {
              states[index] = typeof next === "function" ? next(states[index]) : next;
            };
            return [states[index], setters[index]];
          },
          useRef(initial) {
            const index = refCursor++;
            refs[index] ??= { current: initial };
            return refs[index];
          },
          useEffect(callback, next) {
            const index = effectCursor++;
            if (
              !dependencies[index] ||
              next.some((value, offset) => !Object.is(value, dependencies[index][offset]))
            ) {
              dependencies[index] = next;
              pendingEffects.push(() => {
                cleanups[index]?.();
                cleanups[index] = callback();
              });
            }
          },
        };
      }
      if (name === "framer-motion") {
        return { motion: { div: "div" }, useScroll: () => ({ scrollYProgress: scroll }) };
      }
      if (name === "@/hooks/use-toast") return { useToast: () => ({ toast }) };
      if (name === "../../components/DDMenu") return { __esModule: true, default: "DDMenu" };
      if (name === "@/app/components/explore/ExploreComponent") {
        return { __esModule: true, default: "ExploreComponent" };
      }
      if (name === "@/app/components/explore/ProjectDetailComponent") {
        return { __esModule: true, default: "ProjectDetailComponent" };
      }
      if (name.startsWith("react-icons/")) {
        return new Proxy({}, { get: (_target, key) => key });
      }
      throw new Error(`Unexpected import: ${name}`);
    },
  });

  const render = () => {
    cursor = 0;
    refCursor = 0;
    effectCursor = 0;
    const tree = exports.default();
    for (const effect of pendingEffects.splice(0)) effect();
    return tree;
  };

  return {
    render,
    toasts,
    pendingTimers: () => [...timers.values()],
    flushTimers() {
      const queued = [...timers.entries()];
      timers.clear();
      for (const [, entry] of queued) {
        if (!entry.cleared) entry.callback();
      }
    },
    unmount() {
      for (const cleanup of cleanups) cleanup?.();
    },
  };
}
/* eslint-enable @eslint-react/no-unnecessary-use-prefix */

test("Explore search debounces rapid typing by 300ms before requesting /project/all (AR-18)", async () => {
  const projectCalls = [];
  const page = await exploreHarness({
    getAllCategory: async () => ({ success: true, data: [], status: 200 }),
    getAllMajor: async () => ({ success: true, data: [], status: 200 }),
    getAllTech: async () => ({ success: true, data: [], status: 200 }),
    getAllProjects: async (search, category, major, tech, signal) => {
      projectCalls.push({ search, category, major, tech, signal });
      return { success: true, data: [{ id: 1, title: search || "initial" }], status: 200 };
    },
  });

  // Initial mount fetches immediately without waiting for a debounce timer.
  let tree = page.render();
  await tick();
  assert.equal(projectCalls.length, 1);
  assert.equal(projectCalls[0].search, "");

  // Simulate typing "gitbee" one keystroke at a time.
  const searchInput = () =>
    elements(page.render()).find((node) => node.type === "input" && node.props.name === "search");

  for (const partial of ["g", "gi", "git", "gitb", "gitbe", "gitbee"]) {
    searchInput().props.onChange({ target: { value: partial } });
    page.render();
  }

  // No extra requests should have fired before the 300ms debounce expires.
  assert.equal(projectCalls.length, 1);
  assert.equal(page.pendingTimers().length, 1);
  assert.equal(page.pendingTimers()[0].delay, 300);

  // Flush the debounce timer: only one request fires for the final query.
  page.flushTimers();
  await tick();
  tree = page.render();
  assert.equal(projectCalls.length, 2);
  assert.equal(projectCalls[1].search, "gitbee");

  const grid = elements(tree).find((node) => node.type === "ExploreComponent");
  assert.deepEqual(grid.props.projects, [{ id: 1, title: "gitbee" }]);
  page.unmount();
});

test("Explore search aborts previous in-flight requests and drops out-of-order stale responses (AR-18)", async () => {
  const resolvers = new Map();
  const signals = new Map();

  const page = await exploreHarness({
    getAllCategory: async () => ({ success: true, data: [], status: 200 }),
    getAllMajor: async () => ({ success: true, data: [], status: 200 }),
    getAllTech: async () => ({ success: true, data: [], status: 200 }),
    getAllProjects: (search, _cat, _major, _tech, signal) => {
      signals.set(search, signal);
      return new Promise((resolve) => {
        resolvers.set(search, resolve);
      });
    },
  });

  page.render();
  resolvers.get("")({ success: true, data: [{ id: 0, title: "initial" }], status: 200 });
  await tick();

  const setSearch = (value) => {
    const input = elements(page.render()).find(
      (node) => node.type === "input" && node.props.name === "search"
    );
    input.props.onChange({ target: { value } });
    page.render();
  };

  // Start request for "gitb" (still in-flight).
  setSearch("gitb");
  page.flushTimers();
  assert.equal(signals.get("gitb").aborted, false);

  // User continues typing "gitbee" -> previous "gitb" signal is aborted immediately!
  setSearch("gitbee");
  assert.equal(signals.get("gitb").aborted, true);

  // Debounce expires -> "gitbee" request fires and resolves FIRST.
  page.flushTimers();
  resolvers.get("gitbee")({
    success: true,
    data: [{ id: 2, title: "gitbee result" }],
    status: 200,
  });
  await tick();

  let grid = elements(page.render()).find((node) => node.type === "ExploreComponent");
  assert.deepEqual(grid.props.projects, [{ id: 2, title: "gitbee result" }]);

  // Stale "gitb" response arrives LATE (both success and error shapes must be ignored).
  resolvers.get("gitb")({
    success: true,
    data: [{ id: 1, title: "STALE gitb result" }],
    status: 200,
  });
  await tick();

  grid = elements(page.render()).find((node) => node.type === "ExploreComponent");
  assert.deepEqual(grid.props.projects, [{ id: 2, title: "gitbee result" }]);
  assert.equal(page.toasts.length, 0);

  page.unmount();
  assert.equal(signals.get("gitbee").aborted, true);
});
