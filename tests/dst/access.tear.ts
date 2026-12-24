import { type Choice, g, type Gen, generated, host, test } from "@anomaly/tear/mbt";
import { createHash } from "node:crypto";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { attempt, closeWorld, op, openWorld, passDay, type Problems, requireNone, runRound, type World } from "./world";

// One owner, many keys. A code opens the door once, a revoked agent stays out even
// if it was renewing its key at that moment, and guessing the passphrase locks.

const LOCK_MS = 15 * 60_000;
const MAX_STEPS = 24;
type Op =
  | { do: "connect" }
  | { do: "redeem"; code: number; wrongVerifier: boolean }
  | { do: "renew"; connection: number }
  | { do: "revoke"; connection: number }
  | { do: "guess"; right: boolean; times: number }
  | { do: "upload"; times: number }
  | { do: "wait"; minutes: number }
  | { do: "days"; days: number };

const pick = g.int(0, 3);
const OPS: [number, Gen<Op>][] = [
  [4, op<Op>({ do: "connect" })],
  [6, op<Op>({ do: "redeem", code: pick, wrongVerifier: g.frequency([5, g.constant(false)], [1, g.constant(true)]) })],
  [5, op<Op>({ do: "renew", connection: pick })],
  [3, op<Op>({ do: "revoke", connection: pick })],
  [3, op<Op>({ do: "guess", right: g.element([true, false, false]), times: g.int(1, 6) })],
  [3, op<Op>({ do: "upload", times: g.int(1, 30) })],
  [2, op<Op>({ do: "wait", minutes: g.element([1, 6, 16]) })],
  [1, op<Op>({ do: "days", days: g.element([1, 31, 200]) })],
];

const REDIRECT = "https://agent.test/cb";
const VERIFIER = "v".repeat(43);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

type Connection = { clientId: string; tokens: string[]; refresh: string[]; revoked: boolean };
type App = {
  w: World;
  codes: { code: string; clientId: string; uses: number }[];
  connections: Connection[];
  ticket: string;
  uploads: number;
  /** When each wrong guess since the last right one was answered. */
  misses: number[];
  broken: Problems;
  seen: Set<string>;
};

const works = async (w: World, token: string) => (await attempt(w, () => w.backend.query(api.categories.list, { token }))).is === "done";

async function look(app: App) {
  const { w } = app;
  const report = (rule: string, problem: string | null) => {
    app.broken[rule] ??= problem;
  };
  for (const connection of app.connections) {
    for (const token of connection.refresh) report("a-renewal-key-opens-nothing", (await works(w, token)) ? "a refresh token read the data" : null);
    if (!connection.revoked) continue;
    for (const token of connection.tokens) report("revoked-means-out", (await works(w, token)) ? `${connection.clientId} still gets in` : null);
    for (const refreshToken of connection.refresh) {
      const renewed = await w.backend.mutation(internal.oauth.refresh, { refreshToken, clientId: connection.clientId });
      report("revoked-cannot-renew", renewed ? `${connection.clientId} got a new key` : null);
    }
  }
  const twice = app.codes.find((c) => c.uses > 1);
  report("a-code-works-once", twice ? `a code was used ${twice.uses} times` : null);
  report("an-upload-link-runs-out", app.uploads > 50 ? `one link took ${app.uploads} files` : null);
  report("guessing-locks", app.misses.some((at, i) => app.misses[i + 10] - at < LOCK_MS) ? "11 wrong guesses were allowed within 15 minutes" : null);
}

async function run(app: App, action: Op): Promise<string> {
  const { w } = app;
  const { backend, token } = w;
  const at = <T>(list: T[], n: number): T | undefined => list[n % Math.max(1, list.length)];

  switch (action.do) {
    case "connect": {
      const made = await attempt(w, () => backend.mutation(internal.oauth.register, { name: "Agent", redirectUris: [REDIRECT] }));
      if (made.is !== "done" || !made.value) return "not registered";
      const { clientId } = made.value;
      const approved = await attempt(w, () =>
        backend.mutation(internal.oauth.approve, { passphrase: "correct-horse", clientId, redirectUri: REDIRECT, codeChallenge: CHALLENGE }),
      );
      if (approved.is !== "done" || !approved.value.ok) return "locked out";
      app.misses = [];
      app.codes.push({ code: approved.value.code, clientId, uses: 0 });
      return "approved";
    }
    case "redeem": {
      const held = at(app.codes.slice(-3), action.code);
      if (!held) return "no code";
      const answer = await attempt(w, () =>
        backend.mutation(internal.oauth.exchangeCode, {
          code: held.code, clientId: held.clientId, redirectUri: REDIRECT, verifier: action.wrongVerifier ? "x".repeat(43) : VERIFIER,
        }),
      );
      if (answer.is !== "done" || !answer.value) return "turned away";
      held.uses++;
      app.connections.push({ clientId: held.clientId, tokens: [answer.value.access_token], refresh: [answer.value.refresh_token], revoked: false });
      return action.wrongVerifier ? "let in with the wrong verifier" : "let in";
    }
    case "renew": {
      const connection = at(app.connections, action.connection);
      if (!connection) return "not connected";
      const answer = await attempt(w, () =>
        backend.mutation(internal.oauth.refresh, { refreshToken: connection.refresh.at(-1)!, clientId: connection.clientId }),
      );
      if (answer.is !== "done" || !answer.value) return "turned away";
      connection.tokens.push(answer.value.access_token);
      connection.refresh.push(answer.value.refresh_token);
      return "renewed";
    }
    case "revoke": {
      const connection = at(app.connections, action.connection);
      if (!connection) return "not connected";
      const row = await backend.run((ctx) => ctx.db.query("tokens").withIndex("by_clientId", (q) => q.eq("clientId", connection.clientId)).first());
      if (!row) return "already gone";
      const id: Id<"tokens"> = row._id;
      const answer = await attempt(w, () => backend.mutation(api.auth.revokeKey, { token, id }));
      if (answer.is === "done") connection.revoked = true;
      return answer.is;
    }
    case "guess": {
      let last = "";
      for (let i = 0; i < action.times; i++) {
        const answer = await backend.mutation(api.auth.signIn, { passphrase: action.right ? "correct-horse" : "wrong", device: "Phone" });
        last = answer.ok ? "let in" : answer.error;
        if (answer.ok) app.misses = [];
        else if (/not right/.test(answer.error)) app.misses.push(w.clock.nowMs());
      }
      return last;
    }
    case "upload": {
      let taken = 0;
      for (let i = 0; i < action.times; i++) if (await backend.mutation(internal.files.useTicket, { ticket: app.ticket })) taken++;
      app.uploads += taken;
      return taken === action.times ? "all taken" : "link ran out";
    }
    case "wait":
      await w.clock.advanceMs(action.minutes * 60_000);
      return "waited";
    case "days": {
      for (let i = 0; i < action.days; i++) await passDay(w);
      app.misses = [];
      const now = w.clock.nowMs();
      const stale = await backend.run(async (ctx) =>
        [...(await ctx.db.query("tokens").collect()), ...(await ctx.db.query("oauthCodes").collect()), ...(await ctx.db.query("uploadTickets").collect())].filter(
          (row) => row.expiresAt !== undefined && row.expiresAt < now,
        ),
      );
      app.broken["expired-access-is-swept"] ??= stale.length > 0 ? `${stale.length} expired rows were kept` : null;
      return "passed";
    }
  }
}

async function note(app: App, action: Op) {
  const reply = await run(app, action);
  app.seen.add(`${action.do}: ${reply}`);
  if (reply === "let in with the wrong verifier") app.broken["the-verifier-matters"] ??= reply;
  return reply;
}

const app = host<App, Op, string, { problems: Problems; seen: string[] }>({
  clock: "virtual",
  open: async (ctx) => {
    const w = await openWorld(ctx.clock);
    const { url } = await w.backend.mutation(api.files.createUploadLink, { token: w.token });
    return { w, codes: [], connections: [], ticket: new URL(url).searchParams.get("ticket")!, uploads: 0, misses: [], broken: {}, seen: new Set() };
  },
  scheduler: ({ w }) => w.gates,
  act: note,
  round: (state, actions) => runRound(actions, (action) => note(state, action), (action) => action.do === "days" || action.do === "wait"),
  settle: look,
  observe: (state) => ({ problems: { ...state.broken }, seen: [...state.seen] }),
  close: ({ w }) => closeWorld(w),
});

export default test<Op, null, { app: typeof app }>({
  id: "access",
  description: "Codes work once, revoked agents stay out, upload links run out and guessing the passphrase locks.",
  maxSteps: MAX_STEPS,
  concurrency: 3,
  hosts: { app },
  cover: { "redeem: let in": 60, "redeem: turned away": 40, "renew: renewed": 40, "revoke: done": 40, "upload: link ran out": 20 },
  choices: () => OPS.map(([weight, gen], i): Choice<Op> => generated(`op${i}`, gen, weight)),
  act(w, action) {
    w.hosts.app.send(action);
  },
  check(w) {
    for (const label of w.snapshots.app.seen) w.collect(label);
    requireNone(w.snapshots.app.problems);
  },
});
