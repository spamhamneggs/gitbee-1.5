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
  const compile = async (file) =>
    ts.transpileModule(await readFile(new URL(`../src/${file}`, import.meta.url), "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    }).outputText;
  const source = await compile("app/(pages)/explore/page.tsx");
  // The paging code is the real one, so the search is tested together with it.
  const paging = {
    "@/hooks/use-page-number": await compile("hooks/use-page-number.ts"),
    "@/lib/listPage": await compile("lib/listPage.ts"),
  };

  const states = [];
  const setters = [];
  const refs = [];
  const callbacks = [];
  const dependencies = [];
  const cleanups = [];
  const pendingEffects = [];
  const toasts = [];
  const timers = new Map();
  let nextTimerId = 1;
  let cursor = 0;
  let refCursor = 0;
  let callbackCursor = 0;
  let effectCursor = 0;

  const jsx = (type, props) => ({ type, props });
  const scroll = { onChange() {}, clearListeners() {} };
  const toast = (payload) => toasts.push(payload);

  const globals = {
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
      if (name in paging) return run(paging[name]);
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
          useCallback(callback, next) {
            const index = callbackCursor++;
            if (
              !callbacks[index] ||
              next.some((value, offset) => !Object.is(value, callbacks[index].next[offset]))
            ) {
              callbacks[index] = { callback, next };
            }
            return callbacks[index].callback;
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
  };
  const run = (code) => {
    const exports = {};
    runInNewContext(code, { exports, ...globals });
    return exports;
  };
  const { default: Page } = run(source);

  const render = () => {
    cursor = 0;
    refCursor = 0;
    callbackCursor = 0;
    effectCursor = 0;
    const tree = Page();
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

/** A page of search results, as the backend answers it. */
const found = (project, { page = 1, total = 1 } = {}) => ({
  success: true,
  data: { items: [project], total, page, pageSize: 12 },
  status: 200,
});

test("Explore search debounces rapid typing by 300ms before requesting /project/all (AR-18)", async () => {
  const projectCalls = [];
  const page = await exploreHarness({
    getAllCategory: async () => ({ success: true, data: [], status: 200 }),
    getAllMajor: async () => ({ success: true, data: [], status: 200 }),
    getAllTech: async () => ({ success: true, data: [], status: 200 }),
    getAllProjects: async (search, category, major, tech, page, signal) => {
      projectCalls.push({ search, category, major, tech, page, signal });
      return found({ id: 1, title: search || "initial" });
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
  assert.deepEqual(grid.props.projects.items, [{ id: 1, title: "gitbee" }]);
  page.unmount();
});

test("Explore opens a page at once, and a search typed on a later page starts at page 1", async () => {
  const projectCalls = [];
  const page = await exploreHarness({
    getAllCategory: async () => ({ success: true, data: [], status: 200 }),
    getAllMajor: async () => ({ success: true, data: [], status: 200 }),
    getAllTech: async () => ({ success: true, data: [], status: 200 }),
    getAllProjects: async (search, _category, _major, _tech, number) => {
      projectCalls.push([search, number]);
      return found({ id: number }, { page: number, total: 60 });
    },
  });
  const grid = () => elements(page.render()).find((node) => node.type === "ExploreComponent").props;
  page.render();
  await tick();

  // A page button isn't typing, so it doesn't wait.
  grid().onPage(3);
  page.render();
  await tick();
  assert.equal(page.pendingTimers().length, 0);
  assert.equal(grid().projects.page, 3);

  for (const value of ["g", "git"]) {
    elements(page.render())
      .find((node) => node.type === "input" && node.props.name === "search")
      .props.onChange({ target: { value } });
    page.render();
  }
  assert.equal(grid().projects.page, 3, "the open page stays until the results are there");
  page.flushTimers();
  await tick();
  assert.equal(grid().projects.page, 1);
  assert.deepEqual(projectCalls, [["", 1], ["", 3], ["git", 1]]);
  page.unmount();
});

test("Explore search aborts previous in-flight requests and drops out-of-order stale responses (AR-18)", async () => {
  const resolvers = new Map();
  const signals = new Map();

  const page = await exploreHarness({
    getAllCategory: async () => ({ success: true, data: [], status: 200 }),
    getAllMajor: async () => ({ success: true, data: [], status: 200 }),
    getAllTech: async () => ({ success: true, data: [], status: 200 }),
    getAllProjects: (search, _cat, _major, _tech, _page, signal) => {
      signals.set(search, signal);
      return new Promise((resolve) => {
        resolvers.set(search, resolve);
      });
    },
  });

  page.render();
  resolvers.get("")(found({ id: 0, title: "initial" }));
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
  resolvers.get("gitbee")(found({ id: 2, title: "gitbee result" }));
  await tick();

  let grid = elements(page.render()).find((node) => node.type === "ExploreComponent");
  assert.deepEqual(grid.props.projects.items, [{ id: 2, title: "gitbee result" }]);

  // Stale "gitb" response arrives LATE (both success and error shapes must be ignored).
  resolvers.get("gitb")(found({ id: 1, title: "STALE gitb result" }));
  await tick();

  grid = elements(page.render()).find((node) => node.type === "ExploreComponent");
  assert.deepEqual(grid.props.projects.items, [{ id: 2, title: "gitbee result" }]);
  assert.equal(page.toasts.length, 0);

  page.unmount();
  assert.equal(signals.get("gitbee").aborted, true);
});
