import { type Choice, g, type Gen, generated, host, test } from "@anomaly/tear/mbt";
import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { attempt, closeWorld, DAY_MS, dieAt, dueJobs, op, openWorld, passDay, type Problems, requireNone, runJob, runRound, type World } from "./world";

// Receipts must outlive everything: the same file arriving twice at once, actions
// dying halfway, files being deleted while they are attached, and months of sweeps.

const MAX_STEPS = 24;
type Dies = { dieAt: number | null };
type Op =
  | ({ do: "upload"; file: number } & Dies)
  | { do: "buy"; file: number }
  | { do: "attach"; expense: number; file: number }
  | { do: "detach"; expense: number }
  | { do: "trash"; expense: number }
  | { do: "restore"; expense: number }
  | { do: "delete file"; file: number }
  | ({ do: "email"; message: number } & Dies)
  | ({ do: "job"; pick: number } & Dies)
  | { do: "retry email"; email: number }
  | { do: "delete email"; email: number }
  | ({ do: "export" } & Dies)
  | { do: "sweep" }
  | { do: "backlog" }
  | { do: "days"; days: number }
  | { do: "settle" };

const pick = g.int(0, 5);
const file = g.int(0, 4);
const OPS: [number, Gen<Op>][] = [
  [4, op<Op>({ do: "upload", file, dieAt })],
  [4, op<Op>({ do: "buy", file })],
  [2, op<Op>({ do: "attach", expense: pick, file: pick })],
  [2, op<Op>({ do: "detach", expense: pick })],
  [3, op<Op>({ do: "trash", expense: pick })],
  [2, op<Op>({ do: "restore", expense: pick })],
  [3, op<Op>({ do: "delete file", file: pick })],
  [4, op<Op>({ do: "email", message: g.int(0, 4), dieAt })],
  [5, op<Op>({ do: "job", pick, dieAt })],
  [1, op<Op>({ do: "retry email", email: pick })],
  [1, op<Op>({ do: "delete email", email: pick })],
  [1, op<Op>({ do: "export", dieAt })],
  [2, op<Op>({ do: "sweep" })],
  [2, op<Op>({ do: "backlog" })],
  [2, op<Op>({ do: "days", days: g.element([1, 2, 31]) })],
];

const receipt = (n: number) => `Receipt ${n}\nTotal $${n + 1}.00`;
/** Emails carry the same receipts that also get uploaded, so the two paths collide. */
const MESSAGES = [[0], [1, 0], [2, 3], [], []].map((files, n) =>
  [
    `Message-ID: <${n}@mail.test>`,
    "From: Shop <shop@mail.test>",
    `Subject: Message ${n}`,
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="b"',
    "",
    "--b",
    "Content-Type: text/plain",
    "",
    n === 3 ? "Order total $9.00" : "Hello",
    ...files.flatMap((f) => ["--b", "Content-Type: text/plain", `Content-Disposition: attachment; filename="r${f}.txt"`, "Content-Transfer-Encoding: base64", "", btoa(receipt(f))]),
    "--b--",
  ].join("\r\n"),
);

type Rows = {
  at: number;
  blobs: { _id: Id<"_storage">; _creationTime: number }[];
  files: Doc<"files">[];
  expenses: Doc<"expenses">[];
  emails: Doc<"emails">[];
  exports: Doc<"exports">[];
};
type App = { w: World; before: Rows; removed: Set<string>; broken: Problems; seen: Set<string> };

const readRows = (w: World): Promise<Rows> =>
  w.backend.run(async (ctx) => ({
    at: w.clock.nowMs(),
    blobs: await ctx.db.system.query("_storage").collect(),
    files: await ctx.db.query("files").collect(),
    expenses: await ctx.db.query("expenses").collect(),
    emails: await ctx.db.query("emails").collect(),
    exports: await ctx.db.query("exports").collect(),
  }));

const missing = <T extends { _id: string }>(before: T[], after: T[]) => {
  const left = new Set(after.map((row) => row._id));
  return before.filter((row) => !left.has(row._id));
};
const say = (bad: { _id: string }[], what: string) => (bad.length > 0 ? `${bad.map((row) => row._id).join(", ")} ${what}` : null);

/** Rules that hold at every moment, whatever is in progress. */
function consistency(now: Rows): Problems {
  const blobs = new Set<string>(now.blobs.map((b) => b._id));
  const files = new Set<string>(now.files.map((f) => f._id));
  return {
    "every-file-has-its-bytes": say(now.files.filter((f) => !blobs.has(f.storageId)), "lost its bytes"),
    "every-attached-receipt-exists": say(now.expenses.filter((e) => e.fileIds.some((id) => !files.has(id))), "points at a deleted receipt"),
    "each-file-stored-once": say(now.files.filter((f) => now.files.some((o) => o !== f && o.sha256 === f.sha256)), "is stored twice"),
    "waiting-email-keeps-its-original": say(
      now.emails.filter((e) => (e.status === "processing" || e.status === "failed") && !(e.rawStorageId && blobs.has(e.rawStorageId))),
      "has no original left to file",
    ),
    "one-expense-per-email": say(now.emails.filter((e) => now.expenses.filter((x) => x.emailId === e._id).length > 1), "was filed twice"),
    "each-email-kept-once": say(now.emails.filter((e) => now.emails.some((o) => o !== e && o.messageId === e.messageId)), "is stored twice"),
  };
}

/** Nothing the owner has disappears unless they asked for that. */
function nothingLost(before: Rows, now: Rows, removed: Set<string>): Problems {
  const expired = (e: Doc<"expenses">) => e.deletedAt !== undefined && now.at - e.deletedAt >= 30 * DAY_MS;
  const goneExpenses = missing(before.expenses, now.expenses);
  const withGoneExpense = new Set<string>(goneExpenses.flatMap((e) => e.fileIds));
  return {
    "expenses-last-30-days-in-the-trash": say(goneExpenses.filter((e) => !expired(e)), "vanished early"),
    "receipts-only-go-with-their-expense": say(
      missing(before.files, now.files).filter((f) => !removed.has(f._id) && !withGoneExpense.has(f._id)),
      "vanished",
    ),
    "emails-only-go-when-deleted": say(missing(before.emails, now.emails).filter((e) => !removed.has(e._id)), "vanished"),
  };
}

/** After a sweep nothing useless is left, so storage does not grow forever. */
function nothingLeftOver(now: Rows): Problems {
  const used = new Set<string | undefined>([...now.files.map((f) => f.storageId), ...now.emails.map((e) => e.rawStorageId), ...now.exports.map((e) => e.storageId)]);
  return {
    "orphaned-bytes-are-swept": say(now.blobs.filter((b) => !used.has(b._id) && now.at - b._creationTime > DAY_MS), "is stored but nothing uses it"),
    "the-trash-is-emptied": say(now.expenses.filter((e) => e.deletedAt !== undefined && now.at - e.deletedAt > 31 * DAY_MS), "is still in the trash"),
    "old-exports-are-deleted": say(now.exports.filter((e) => e.expiresAt <= now.at), "outlived its link"),
  };
}

async function look(app: App, extra: (now: Rows) => Problems = () => ({})) {
  const now = await readRows(app.w);
  const found = { ...consistency(now), ...nothingLost(app.before, now, app.removed), ...extra(now) };
  for (const [rule, problem] of Object.entries(found)) app.broken[rule] ??= problem;
  app.before = now;
}

async function run(app: App, action: Op): Promise<string> {
  const { w } = app;
  const { backend, token } = w;
  const upload = (n: number) => () =>
    backend.fetch(`/upload?name=r${n}.txt`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "text/plain" }, body: receipt(n) });
  const at = <T>(rows: T[], n: number): T | undefined => rows[n % Math.max(1, rows.length)];
  const { files, expenses, emails } = app.before;

  switch (action.do) {
    case "upload": {
      const sent = await attempt(w, upload(action.file), action.dieAt);
      return sent.is === "done" ? `answered ${sent.value.status}` : sent.is;
    }
    case "buy": {
      const sent = await attempt(w, upload(action.file));
      if (sent.is !== "done") return sent.is;
      const { fileId } = (await sent.value.json()) as { fileId: Id<"files"> };
      const expense = { merchant: "Shop", date: "2026-01-01", total: action.file + 1, fileIds: [fileId] };
      return (await attempt(w, () => backend.mutation(api.expenses.create, { token, expenses: [expense] }))).is;
    }
    case "attach": {
      const [e, f] = [at(expenses, action.expense), at(files, action.file)];
      return e && f ? (await attempt(w, () => backend.mutation(api.expenses.update, { token, id: e._id, addFileIds: [f._id] }))).is : "nothing there";
    }
    case "detach": {
      const e = at(expenses, action.expense);
      return e ? (await attempt(w, () => backend.mutation(api.expenses.update, { token, id: e._id, removeFileIds: e.fileIds }))).is : "nothing there";
    }
    case "trash":
    case "restore": {
      const e = at(expenses, action.expense);
      const fn = action.do === "trash" ? api.expenses.remove : api.expenses.restore;
      return e ? (await attempt(w, () => backend.mutation(fn as typeof api.expenses.remove, { token, id: e._id }))).is : "nothing there";
    }
    case "delete file": {
      const f = at(files, action.file);
      if (!f) return "nothing there";
      const outcome = await attempt(w, () => backend.mutation(api.files.remove, { token, id: f._id }));
      if (outcome.is === "done") app.removed.add(f._id);
      return outcome.is;
    }
    case "email": {
      const sent = await attempt(
        w,
        () => backend.fetch("/email", { method: "POST", headers: { Authorization: "Bearer s3cret" }, body: MESSAGES[action.message] }),
        action.dieAt,
      );
      return sent.is === "done" ? `answered ${sent.value.status}` : sent.is;
    }
    case "job": {
      const job = at(dueJobs(w), action.pick);
      return job ? `${job.name} ${(await runJob(w, job, action.dieAt)).is}` : "nothing due";
    }
    case "retry email": {
      const e = at(emails, action.email);
      return e ? (await attempt(w, () => backend.mutation(api.emails.retry, { token, id: e._id }))).is : "nothing there";
    }
    case "delete email": {
      const e = at(emails, action.email);
      if (!e) return "nothing there";
      const outcome = await attempt(w, () => backend.mutation(api.emails.remove, { token, id: e._id }));
      if (outcome.is === "done") app.removed.add(e._id);
      return outcome.is;
    }
    case "export":
      return (await attempt(w, () => backend.action(api.reports.exportCsv, { token, kind: "expenses", from: "2026-01-01", to: "2026-12-31" }), action.dieAt)).is;
    case "sweep":
      return (await attempt(w, () => backend.mutation(internal.maintenance.sweep, {}))).is;
    case "backlog":
      // Convex is running late: the half-hourly check happens, but due jobs still wait.
      await w.clock.advanceMs(20 * 60_000);
      return (await attempt(w, () => backend.mutation(internal.emails.resumeStuck, {}))).is;
    case "days":
      await look(app);
      for (let day = 0; day < action.days; day++) await passDay(w);
      await look(app, nothingLeftOver);
      return "passed";
    case "settle":
      await look(app);
      for (let day = 0; day < 8; day++) await passDay(w);
      await look(app, (now) => ({
        ...nothingLeftOver(now),
        "every-email-is-dealt-with": say(now.emails.filter((e) => e.status === "processing"), "never finished"),
      }));
      return "settled";
  }
}

async function note(app: App, action: Op) {
  const reply = await run(app, action);
  app.seen.add(`${action.do}: ${reply}`);
  return reply;
}

const app = host<App, Op, string, { problems: Problems; seen: string[] }>({
  clock: "virtual",
  open: async (ctx) => {
    const w = await openWorld(ctx.clock);
    return { w, before: await readRows(w), removed: new Set(), broken: {}, seen: new Set() };
  },
  scheduler: ({ w }) => w.gates,
  act: (state, action) => note(state, action),
  round: (state, actions) => runRound(actions, (action) => note(state, action), (action) => ["backlog", "days", "settle"].includes(action.do)),
  settle: async (state) => {
    await look(state);
    await state.w.clock.advanceMs(30_000);
  },
  observe: (state) => ({ problems: { ...state.broken }, seen: [...state.seen] }),
  close: ({ w }) => closeWorld(w),
});

export default test<Op, null, { app: typeof app }>({
  id: "receipts",
  description: "Receipts, their expenses and forwarded emails stay whole through overlapping uploads, crashes and months of sweeps.",
  maxSteps: MAX_STEPS,
  concurrency: 3,
  hosts: { app },
  // The states these rules are about. A change that stops reaching one fails here.
  cover: {
    "upload: died": 20,
    "email: died": 5,
    "job: reader:processEmail done": 50,
    "job: reader:processEmail died": 30,
    "delete file: done": 20,
    "delete file: refused": 50,
  },
  choices(w): Choice<Op>[] {
    if (w.step >= MAX_STEPS - 1) return [generated("settle", g.constant<Op>({ do: "settle" }))];
    return OPS.map(([weight, gen], i) => generated(`op${i}`, gen, weight));
  },
  act(w, action) {
    w.hosts.app.send(action);
  },
  check(w) {
    for (const label of w.snapshots.app.seen) w.collect(label);
    requireNone(w.snapshots.app.problems);
  },
});
