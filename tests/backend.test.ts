import { convexTest } from "convex-test";
import { getFunctionName } from "convex/server";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { beforeEach, vi } from "vitest";
import irsPage from "./fixtures/irs-standard-mileage-rates.html?raw";
import { api, internal } from "../convex/_generated/api";
import { sha256, toBase64Url } from "../convex/lib/crypto";
import { parseIrsRates } from "../convex/lib/irs";
import schema from "../convex/schema";
import { TOOLS } from "../convex/tools";
import { client, refusal } from "./client";

const modules = import.meta.glob("../convex/**/*.ts");

const setup = Effect.gen(function* () {
  const t = client(convexTest(schema, modules));
  yield* t.mutation(internal.maintenance.seed, {});
  yield* t.mutation(internal.rates.save, { rates: (yield* parseIrsRates(irsPage)) });
  const { key: token } = yield* t.mutation(internal.auth.mintKey, { name: "test" });
  return { t, token };
});

beforeEach(() => {
  vi.stubEnv("OWNER_PASSPHRASE", "correct-horse");
  vi.stubEnv("CONVEX_SITE_URL", "https://example.convex.site");
});

it.live("everything the app can call, an agent can call too", () => Effect.gen(function* () {
  // Signing in with the passphrase is the only thing left out: agents have keys.
  const notTools = new Set(["auth:signIn"]);
  const tools = new Set(TOOLS.map((x) => x.fn));
  const missing: string[] = [];
  for (const [path, load] of Object.entries(modules)) {
    if (/_generated|\/lib\/|http|crons|schema/.test(path)) continue;
    const file = path.replace("../convex/", "").replace(".ts", "");
    for (const [name, value] of Object.entries((yield* Effect.promise(load)) as Record<string, any>)) {
      if (value?.isPublic && !tools.has(`${file}:${name}`) && !notTools.has(`${file}:${name}`)) missing.push(`${file}:${name}`);
    }
  }
  expect(missing).toEqual([]);
  expect(new Set(TOOLS.map((x) => x.name)).size).toBe(TOOLS.length);
  expect(tools.has(getFunctionName(api.expenses.list))).toBe(true);
}));

it.live("every public function refuses a bad token", () => Effect.gen(function* () {
  const { t } = yield* setup;
  expect(yield* refusal(t.query(api.expenses.list, { token: "nope" }))).toMatch(/Not signed in/);
  expect(yield* refusal(t.query(api.reports.summary, { token: "", from: "2026-01-01", to: "2026-12-31" }))).toMatch(/Not signed in/);
  expect(yield* refusal(t.action(api.trips.distance, { token: "nope", stops: ["a", "b"] }))).toMatch(/Not signed in/);
  expect(yield* refusal(t.action(api.files.addFromUrl, { token: "nope", url: "https://x.test" }))).toMatch(/Not signed in/);
}));

it.live("adding the missing total clears the note that asks for it", () => Effect.gen(function* () {
  const { t, token } = yield* setup;
  const [draft] = yield* t.mutation(api.expenses.create, { token, expenses: [{ merchant: "Shop", date: "2026-12-01" }] });
  expect(draft).toMatchObject({ status: "needs_review", reviewReason: "The total is missing." });
  expect(yield* t.mutation(api.expenses.update, { token, id: draft.id, total: 12.34 })).toMatchObject({ total: 12.34, reviewReason: null });
}));

it.live("spreading guesses out does not get more than ten into 15 minutes", () => Effect.gen(function* () {
  const { t } = yield* setup;
  const minute = 60_000;
  const start = Date.now();
  const guess = t.mutation(api.auth.signIn, { passphrase: "wrong", device: "x" });
  const at = (minutes: number) => Effect.sync(() => vi.setSystemTime(start + minutes * minute));
  yield* Effect.sync(() => vi.useFakeTimers({ toFake: ["Date"] }));
  yield* Effect.gen(function* () {
    yield* at(0);
    yield* guess;
    yield* at(14);
    for (let i = 0; i < 9; i++) expect(yield* guess).toMatchObject({ error: expect.stringMatching(/not right/) });
    yield* at(16);
    expect(yield* guess).toMatchObject({ error: expect.stringMatching(/Too many/) });
    yield* at(30);
    expect(yield* guess).toMatchObject({ error: expect.stringMatching(/not right/) });
  }).pipe(Effect.ensuring(Effect.sync(() => vi.useRealTimers())));
}));

it.live("sign-in locks after repeated misses, and signing out ends the session", () => Effect.gen(function* () {
  const { t } = yield* setup;
  const good = yield* t.mutation(api.auth.signIn, { passphrase: " correct-horse ", device: "iPhone" });
  if (!good.ok) throw new Error(good.error);
  const [me] = (yield* t.query(api.auth.listKeys, { token: good.token })).filter((k) => k.current);
  yield* t.mutation(api.auth.revokeKey, { token: good.token, id: me.id });
  expect(yield* refusal(t.query(api.auth.listKeys, { token: good.token }))).toMatch(/Not signed in/);

  for (let i = 0; i < 10; i++) yield* t.mutation(api.auth.signIn, { passphrase: "wrong", device: "x" });
  expect(yield* t.mutation(api.auth.signIn, { passphrase: "correct-horse", device: "x" })).toMatchObject({ ok: false, error: expect.stringMatching(/Too many/) });
}));

describe("expenses", () => {
  it.live("create, filter, update, trash and restore", () => Effect.gen(function* () {
    const { t, token } = yield* setup;
    const [a, b] = yield* t.mutation(api.expenses.create, {
      token,
      expenses: [
        { merchant: "Delta", date: "2026-05-01", total: 310.4, category: "travel", tags: ["conf", "conf"] },
        { merchant: "Delta Air Lines", date: "2026-05-03", total: 310.4 },
      ],
    });
    expect(a).toMatchObject({ total: 310.4, category: "Travel", tags: ["conf"], status: "ready", source: "mcp" });
    expect(b.possibleDuplicates).toHaveLength(1);
    expect(yield* t.query(api.expenses.list, { token, search: "delta 310.40", category: "none" })).toMatchObject({ matching: 1 });

    const cleared = yield* t.mutation(api.expenses.update, { token, id: a.id, category: null, notes: "Seat 4A" });
    expect(cleared).toMatchObject({ category: null, notes: "Seat 4A", merchant: "Delta" });

    yield* t.mutation(api.expenses.remove, { token, id: a.id });
    expect((yield* t.query(api.expenses.list, { token })).matching).toBe(1);
    expect((yield* t.query(api.expenses.list, { token, deleted: true })).matching).toBe(1);
    yield* t.mutation(api.expenses.restore, { token, id: a.id });
    expect((yield* t.query(api.expenses.list, { token })).matchingTotal).toBe(620.8);
  }));

  it.live("a batch with one bad row saves nothing", () => Effect.gen(function* () {
    const { t, token } = yield* setup;
    expect(yield* refusal(t.mutation(api.expenses.create, {
        token,
        expenses: [
          { merchant: "Ok", date: "2026-01-01", total: 1 },
          { merchant: "Bad", date: "2026-01-01", total: 1, category: "Yachts" },
        ],
      }))).toMatch(/No category called "Yachts"/);
    expect((yield* t.query(api.expenses.list, { token })).matching).toBe(0);
  }));

  it.live("no total means it needs review, and cannot be marked ready", () => Effect.gen(function* () {
    const { t, token } = yield* setup;
    const [e] = yield* t.mutation(api.expenses.create, { token, expenses: [{ merchant: "X", date: "2026-01-01", status: "ready" }] });
    expect(e).toMatchObject({ status: "needs_review", total: null });
    expect(yield* refusal(t.mutation(api.expenses.update, { token, id: e.id, status: "ready" }))).toMatch(/Add a total/);
    expect(yield* t.mutation(api.expenses.update, { token, id: e.id, status: "ready", total: 9 })).toMatchObject({ status: "ready", reviewReason: null });
  }));
});

describe("mileage", () => {
  it.live("applies the rate by date and catches up when the IRS publishes", () => Effect.gen(function* () {
    const { t, token } = yield* setup;
    const log = (date: string) => t.action(api.trips.log, { token, date, purpose: "Client", stops: ["A", "B"], miles: 100 });
    expect(yield* log("2026-06-30")).toMatchObject({ deduction: 72.5, rateIsProvisional: false, milesSource: "manual" });
    expect(yield* log("2026-07-01")).toMatchObject({ deduction: 76 });
    const next = yield* log("2027-01-05");
    expect(next).toMatchObject({ deduction: 76, rateIsProvisional: true });

    const published = [...(yield* parseIrsRates(irsPage)), { start: "2027-01-01", end: "2027-12-31", business: 78, medical: 24, charity: 14, irsNotice: "IR-X" }];
    expect(yield* t.mutation(internal.rates.save, { rates: published })).toEqual({ changed: 1 });
    expect(yield* t.query(api.trips.get, { token, id: next.id })).toMatchObject({ deduction: 78, rateIsProvisional: false });
    expect(yield* t.mutation(internal.rates.save, { rates: published })).toEqual({ changed: 0 });
  }));

  it.live("a failed check keeps the rates and reports the error", () => Effect.gen(function* () {
    const { t, token } = yield* setup;
    yield* t.mutation(internal.rates.save, { error: "irs.gov answered 503." });
    const rates = yield* t.query(api.rates.list, { token, date: "2026-12-24" });
    expect(rates.rates).toHaveLength(19);
    expect(rates).toMatchObject({ lastError: "irs.gov answered 503.", onDate: { business: { centsPerMile: 76 } } });
    expect(rates.lastSuccessAt).not.toBeNull();
  }));

  it.live("editing one field leaves the rest alone", () => Effect.gen(function* () {
    const { t, token } = yield* setup;
    const trip = yield* t.action(api.trips.log, { token, date: "2026-02-01", purpose: "Bank", stops: ["A", "B"], miles: 4, notes: "keep" });
    expect(yield* t.action(api.trips.update, { token, id: trip.id, vehicle: "Civic" })).toMatchObject({ notes: "keep", vehicle: "Civic", miles: 4, purpose: "Bank" });
    expect(yield* t.action(api.trips.update, { token, id: trip.id, notes: null })).toMatchObject({ notes: null, vehicle: "Civic" });
    expect(yield* refusal(t.action(api.trips.update, { token, id: trip.id, roundTrip: true }))).toMatch(/typed in/);
  }));
});

it.live("summary halves meals, leaves uncategorized out of deductions, and skips the trash", () => Effect.gen(function* () {
  const { t, token } = yield* setup;
  const made = yield* t.mutation(api.expenses.create, {
    token,
    expenses: [
      { merchant: "Cafe", date: "2026-03-01", total: 40, category: "Meals" },
      { merchant: "Figma", date: "2026-03-02", total: 100, category: "Software and subscriptions" },
      { merchant: "Mystery", date: "2026-04-02", total: 80 },
      { merchant: "Gone", date: "2026-04-02", total: 999 },
    ],
  });
  yield* t.mutation(api.expenses.remove, { token, id: made[3].id });
  yield* t.action(api.trips.log, { token, date: "2026-03-05", purpose: "Client", stops: ["A", "B"], miles: 10 });
  const s = yield* t.query(api.reports.summary, { token, from: "2026-01-01", to: "2026-12-31" });
  expect(s).toMatchObject({ spent: 220, deductibleExpenses: 120, mileageDeduction: 7.25, estimatedBusinessDeductions: 127.25, withoutReceipt75OrMore: 2 });
  expect(s.byMonth.map((m) => m.month)).toEqual(["2026-03", "2026-04"]);
}));

it.live("a receipt file in use cannot be deleted, and the trash empties after 30 days", () => Effect.gen(function* () {
  const { t, token } = yield* setup;
  const { fileId } = yield* t.action(api.files.addFromBase64, { token, data: btoa("Total $5.00"), name: "r.txt", contentType: "text/plain" });
  const [e] = yield* t.mutation(api.expenses.create, { token, expenses: [{ merchant: "X", date: "2026-01-01", total: 5, fileIds: [fileId] }] });
  expect(yield* refusal(t.mutation(api.files.remove, { token, id: fileId }))).toMatch(/attached to 1 expense/);
  yield* t.mutation(api.expenses.remove, { token, id: e.id });
  yield* t.mutation(internal.maintenance.sweep, {});
  expect((yield* t.query(api.expenses.list, { token, deleted: true })).matching).toBe(1);
  yield* Effect.promise(() => t.backend.run((ctx) => ctx.db.patch(e.id, { deletedAt: Date.now() - 31 * 24 * 60 * 60 * 1000 })));
  yield* t.mutation(internal.maintenance.sweep, {});
  expect((yield* t.query(api.expenses.list, { token, deleted: true })).matching).toBe(0);
  expect(yield* t.query(api.files.list, { token })).toEqual([]);
}));

it.live("a forwarded email needs the shared secret, and files once however often it arrives", () => Effect.gen(function* () {
  vi.useFakeTimers();
  vi.stubEnv("EMAIL_SECRET", "s3cret");
  const { t, token } = yield* setup;
  const body = ["Message-ID: <a@x>", "From: Me <me@x.com>", "Subject: Fwd: Your trip", "", "From: Uber <r@uber.com>", "Total $23.10"].join("\r\n");
  const send = (secret: string) => t.fetch("/email", { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body });
  expect((yield* send("wrong")).status).toBe(401);
  expect((yield* send("s3cret")).status).toBe(200);
  expect((yield* send("s3cret")).status).toBe(200);
  expect((yield* t.query(api.emails.list, { token })).emails).toHaveLength(1);
  yield* Effect.promise(() => t.backend.finishAllScheduledFunctions(vi.runAllTimers));
  const { expenses } = yield* t.query(api.expenses.list, { token });
  expect(expenses).toMatchObject([{ merchant: "Uber", total: 23.1, status: "needs_review", source: "email", receiptCount: 1, notes: "Your trip" }]);
  expect((yield* t.query(api.emails.list, { token })).emails[0].status).toBe("filed");
  vi.useRealTimers();
}));

describe("oauth", () => {
  const connect = Effect.gen(function* () {
    const { t, token } = yield* setup;
    const redirectUri = "https://claude.ai/callback";
    const client = yield* t.mutation(internal.oauth.register, { name: "Claude", redirectUris: [redirectUri] });
    const verifier = "v".repeat(43);
    const codeChallenge = toBase64Url(yield* sha256(verifier));
    const args = { clientId: client!.clientId, redirectUri, codeChallenge };
    const approve = Effect.flatMap(t.mutation(internal.oauth.approve, { ...args, passphrase: "correct-horse" }), (answer) =>
      answer.ok ? Effect.succeed(answer.code) : Effect.die(answer.error),
    );
    return { t, token, verifier, args, approve };
  });

  it.live("code works once, with the right verifier", () => Effect.gen(function* () {
    const { t, args, verifier, approve } = yield* connect;
    expect(yield* t.mutation(internal.oauth.approve, { ...args, passphrase: "wrong" })).toHaveProperty("error");
    const code = yield* approve;
    const exchange = { code, clientId: args.clientId, redirectUri: args.redirectUri, verifier };
    const tokens = yield* t.mutation(internal.oauth.exchangeCode, exchange);
    expect((yield* t.query(api.expenses.list, { token: tokens!.access_token })).matching).toBe(0);
    expect(yield* t.mutation(internal.oauth.exchangeCode, exchange)).toBeNull();
    // A refresh token must not open the data itself.
    expect(yield* refusal(t.query(api.expenses.list, { token: tokens!.refresh_token }))).toMatch(/Not signed in/);

    const next = yield* t.mutation(internal.oauth.refresh, { refreshToken: tokens!.refresh_token, clientId: args.clientId });
    expect(next?.access_token).toBeTruthy();
    const second = yield* approve;
    expect(yield* t.mutation(internal.oauth.exchangeCode, { ...exchange, code: second, verifier: "x".repeat(43) })).toBeNull();
  }));

  it.live("revoking a connection kills its refresh token", () => Effect.gen(function* () {
    const { t, token, args, verifier, approve } = yield* connect;
    const code = yield* approve;
    const tokens = yield* t.mutation(internal.oauth.exchangeCode, { code, clientId: args.clientId, redirectUri: args.redirectUri, verifier });
    const key = (yield* t.query(api.auth.listKeys, { token })).find((k) => k.kind === "oauth")!;
    yield* t.mutation(api.auth.revokeKey, { token, id: key.id });
    expect(yield* t.mutation(internal.oauth.refresh, { refreshToken: tokens!.refresh_token, clientId: args.clientId })).toBeNull();
  }));

  it.live("only https or local redirects can register", () => Effect.gen(function* () {
    const { t } = yield* setup;
    for (const uri of ["http://evil.test/cb", "javascript:alert(1)", "nonsense"]) {
      expect(yield* t.mutation(internal.oauth.register, { name: "x", redirectUris: [uri] })).toBeNull();
    }
    expect(yield* t.mutation(internal.oauth.register, { name: "x", redirectUris: ["http://127.0.0.1:9/cb"] })).not.toBeNull();
  }));
});
