import { DbGates } from "@anomaly/tear/host/db";
import { assert, g, type Gen, type VirtualHostClock } from "@anomaly/tear/mbt";
import { convexTest, type TestConvex } from "convex-test";
import { getFunctionName, makeFunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";

// The real backend on a simulated machine. Time moves only when a test moves it.
// Each step an action takes (a query, a mutation, storing a file) waits its turn,
// and tear picks whose turn is next. An action can also die before any step, the
// way a crash or a deploy ends one: what it already committed stays, and nothing
// after that happens.

export const DAY_MS = 24 * 60 * 60 * 1000;
const CONVEX = fileURLToPath(new URL("../../convex/", import.meta.url));
const modules: Record<string, () => Promise<any>> = Object.fromEntries(
  readdirSync(CONVEX, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.[jt]s$/.test(path) && !path.endsWith(".d.ts"))
    .map((path) => [`../../convex/${path}`, async () => gateActions(await import(`${CONVEX}${path}`))]),
);
export const irsPage = readFileSync(new URL("../fixtures/irs-standard-mileage-rates.html", import.meta.url), "utf8");

type Job = { name: string; args: any; dueAt: number };
type Running = { name: string; steps: number; dieAt: number | null; dead: boolean };
export type World = {
  backend: TestConvex<typeof schema>;
  clock: VirtualHostClock;
  gates: DbGates;
  /** Background work that is waiting for its time. Tests decide when it runs, and how far it gets. */
  jobs: Job[];
  /** The key the app or agent holds. */
  token: string;
  started: number;
  active: number;
  fetch: (url: URL) => Response;
};

class Died extends Error {}
const running = new AsyncLocalStorage<Running>();
const uncommitted = new AsyncLocalStorage<Job[]>();
let world: World | null = null;

async function takeStep(label: string) {
  const action = running.getStore();
  if (!action || !world) return;
  action.steps++;
  if (action.steps === action.dieAt) action.dead = true;
  if (action.dead) throw new Died();
  await takeTurn(world, action, label);
}

/** Alone, there is nobody to take turns with. */
const takeTurn = async (w: World, action: Running, label: string) => {
  if (w.active > 1) await w.gates.reached(`${action.name} ${label}`);
};

/** Jobs a mutation schedules exist only if it commits. */
async function commit<A>(mutation: () => Promise<A>): Promise<A> {
  const jobs: Job[] = [];
  const result = await uncommitted.run(jobs, mutation);
  world?.jobs.push(...jobs);
  return result;
}

const gated = new WeakSet<object>();

/** Puts a turn before everything an action does that commits by itself. */
function gateActions(module: any) {
  const routes = module.default?.isRouter ? module.default.getRoutes().map(([, , handler]: [string, string, unknown]) => handler) : [];
  for (const fn of [...Object.values<any>(module), ...routes]) {
    if (!(fn?.isAction || fn?.isHttp) || gated.has(fn)) continue;
    gated.add(fn);
    const handler = fn._handler;
    fn._handler = (ctx: any, args: unknown) =>
      handler(
        {
          ...ctx,
          runQuery: async (ref: any, input: unknown) => {
            await takeStep(`reads ${getFunctionName(ref)}`);
            return ctx.runQuery(ref, input);
          },
          runMutation: async (ref: any, input: unknown) => {
            await takeStep(`runs ${getFunctionName(ref)}`);
            return commit(() => ctx.runMutation(ref, input));
          },
          storage: {
            ...ctx.storage,
            store: async (blob: Blob) => {
              await takeStep("stores a blob");
              return ctx.storage.store(blob);
            },
            get: async (id: any) => {
              await takeStep("reads a blob");
              return ctx.storage.get(id);
            },
          },
        },
        args,
      );
  }
  return module;
}

let installed = false;
function installOnce() {
  if (installed) return;
  installed = true;
  const real = Reflect.get(globalThis, "Convex");
  const convex = {
    get syscall() {
      return real.syscall;
    },
    get asyncSyscall() {
      const next = real.asyncSyscall;
      return async (op: string, json: string) => {
        if (op !== "1.0/schedule") return next(op, json);
        const { name, args, ts } = JSON.parse(json);
        const jobs = uncommitted.getStore();
        assert(jobs !== undefined, "schedules-in-mutations", `${name} was scheduled outside a mutation`);
        jobs.push({ name, args, dueAt: Math.round(ts * 1000) });
        return JSON.stringify("job");
      };
    },
    get jsSyscall() {
      return real.jsSyscall;
    },
  };
  Reflect.set(globalThis, "Convex", convex);
}

/** tear gives every trial fresh globals, so these are put in place for each one. */
function replaceTheOutsideWorld() {
  // The native digest finishes on another thread, at a time no seed controls.
  Reflect.set(crypto.subtle, "digest", (_: string, data: ArrayBuffer | Uint8Array) => {
    const hash = createHash("sha256").update(data instanceof ArrayBuffer ? new Uint8Array(data) : data).digest();
    return Promise.resolve(new Uint8Array(hash).buffer);
  });
  globalThis.fetch = (async (input: string | URL | Request) => {
    assert(world !== null, "fetch-in-world", "a request went out after the world closed");
    return world.fetch(new URL(input instanceof Request ? input.url : input));
  }) as typeof fetch;
}

export async function openWorld(clock: VirtualHostClock | undefined): Promise<World> {
  assert(clock !== undefined, "virtual-clock", "a world needs a host with clock: virtual");
  process.env.OWNER_PASSPHRASE = "correct-horse";
  process.env.EMAIL_SECRET = "s3cret";
  process.env.CONVEX_SITE_URL = "https://shoebox.test";
  const backend = convexTest(schema, modules);
  installOnce();
  replaceTheOutsideWorld();
  const opened: World = {
    backend, clock, gates: new DbGates(), jobs: [], token: "", started: 0, active: 0,
    fetch: (url) => new Response(`nothing at ${url.hostname}`, { status: 404 }),
  };
  world = opened;
  await backend.mutation(internal.maintenance.seed, {});
  opened.token = (await backend.mutation(internal.auth.mintKey, { name: "agent" })).key;
  return opened;
}

export function closeWorld(closing: World) {
  closing.gates.teardown();
  if (world === closing) world = null;
}

export type Outcome<A> = { is: "done"; value: A } | { is: "refused"; why: string } | { is: "died" };

/** Runs one call to its end, or to the step it dies at. Any error that is not a refusal is a bug. */
export async function attempt<A>(w: World, call: () => Promise<A>, dieAt: number | null = null): Promise<Outcome<A>> {
  const action: Running = { name: `#${++w.started}`, steps: 0, dieAt, dead: false };
  w.active++;
  try {
    const value = await running.run(action, () =>
      w.gates.task(action.name, async () => {
        await takeTurn(w, action, "starts");
        return commit(call);
      }),
    );
    return action.dead ? { is: "died" } : { is: "done", value };
  } catch (error) {
    if (action.dead) return { is: "died" };
    if (error instanceof ConvexError) return { is: "refused", why: String(error.data) };
    throw error;
  } finally {
    w.active--;
  }
}

export async function runJob(w: World, job: Job, dieAt: number | null = null) {
  w.jobs.splice(w.jobs.indexOf(job), 1);
  const [file, name] = job.name.split(":");
  const isAction = (await modules[`../../convex/${file}.ts`]())[name].isAction === true;
  return await attempt(
    w,
    () =>
      isAction
        ? w.backend.action(makeFunctionReference<"action">(job.name) as any, job.args)
        : w.backend.mutation(makeFunctionReference<"mutation">(job.name) as any, job.args),
    dieAt,
  );
}

export const dueJobs = (w: World) => w.jobs.filter((job) => job.dueAt <= w.clock.nowMs());

/** Lets one day pass the way it does in production: jobs run when due, and the daily and half-hourly tasks run. */
export async function passDay(w: World) {
  await w.clock.advanceMs(DAY_MS);
  for (const job of dueJobs(w)) await runJob(w, job);
  await attempt(w, () => w.backend.mutation(internal.maintenance.sweep, {}));
  await attempt(w, () => w.backend.mutation(internal.emails.resumeStuck, {}));
  for (const job of dueJobs(w)) await runJob(w, job);
}

/** Runs the actions of one round at the same time, except days, which pass once everything else is over. */
export async function runRound<Op extends { do: string }>(ops: Op[], run: (op: Op) => Promise<string>, waits: (op: Op) => boolean) {
  const replies = new Map<Op, string>();
  const go = async (op: Op) => void replies.set(op, await run(op));
  await Promise.all(ops.filter((op) => !waits(op)).map(go));
  for (const op of ops.filter(waits)) await go(op);
  return ops.map((op) => replies.get(op)!);
}

/** Lives, or dies before its first, second, ... step. */
export const dieAt = g.frequency<number | null>([1, g.constant(null)], [1, g.int(1, 6)]);
export const op = <T>(fields: { [K in keyof T]: T[K] | Gen<any> }) => g.object(fields as any) as unknown as Gen<T>;

/** What is wrong, by rule name. A rule that holds is null. */
export type Problems = Record<string, string | null>;
export const requireNone = (problems: Problems) => {
  for (const [rule, problem] of Object.entries(problems)) assert(problem === null, rule, problem ?? undefined);
};
