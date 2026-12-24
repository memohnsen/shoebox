import { Effect } from "effect";
import { v } from "convex/values";
import { randomSecret, secretsMatch, sha256Hex } from "./lib/crypto";
import { isoTime, now } from "./lib/dates";
import { Caller, findCaller, openMutation, ownerMutation, ownerQuery, privateMutation, privateQuery, read, refuse, write } from "./lib/run";

const MAX_FAILURES = 10;
const LOCK_MS = 15 * 60 * 1000;
const STALE_MS = 60 * 60 * 1000;

/** Checks the owner passphrase, locking for a while after repeated misses. Gives back what was wrong, or null. */
export const checkPassphrase = Effect.fnUntraced(function* (passphrase: string) {
  const expected = process.env.OWNER_PASSPHRASE;
  if (!expected) return "OWNER_PASSPHRASE is not set on the Convex deployment.";
  const at = yield* now;
  const attempts = yield* read((ctx) => ctx.db.query("signInAttempts").first());
  // The count clears only after 15 minutes without a miss, so no 15 minutes can hold more than ten.
  const recent = attempts !== null && at - attempts.lastAt < LOCK_MS;
  if (recent && attempts.failures >= MAX_FAILURES) return "Too many tries. Wait 15 minutes and try again.";
  if (yield* secretsMatch(passphrase.trim(), expected)) {
    if (attempts) yield* write((ctx) => ctx.db.delete(attempts._id));
    return null;
  }
  const next = { failures: recent ? attempts.failures + 1 : 1, lastAt: at };
  if (attempts) yield* write((ctx) => ctx.db.patch(attempts._id, next));
  else yield* write((ctx) => ctx.db.insert("signInAttempts", next));
  return "That passphrase is not right.";
});

// Gives errors back instead of refusing: a refusal would roll back the failure count.
export const signIn = openMutation({
  args: { passphrase: v.string(), device: v.string() },
  handler: function* (args) {
    const error = yield* checkPassphrase(args.passphrase);
    if (error) return { ok: false as const, error };
    const token = yield* randomSecret("sbx_app_");
    const hash = yield* sha256Hex(token);
    yield* write((ctx) => ctx.db.insert("tokens", { hash, name: args.device.slice(0, 80), kind: "app" }));
    return { ok: true as const, token };
  },
});

export const listKeys = ownerQuery({
  args: {},
  handler: function* () {
    const caller = yield* Caller;
    const at = yield* now;
    const rows = yield* read((ctx) => ctx.db.query("tokens").order("desc").take(500));
    return rows
      .filter((r) => r.kind !== "refresh" && (r.expiresAt === undefined || r.expiresAt > at))
      .map((r) => ({
        id: r._id,
        name: r.name,
        kind: r.kind,
        createdAt: isoTime(r._creationTime),
        lastUsedAt: r.lastUsedAt ? isoTime(r.lastUsedAt) : null,
        current: r._id === caller.id,
      }));
  },
});

const insertKey = Effect.fnUntraced(function* (name: string) {
  const key = yield* randomSecret("sbx_mcp_");
  const hash = yield* sha256Hex(key);
  const id = yield* write((ctx) => ctx.db.insert("tokens", { hash, name: name.trim().slice(0, 80) || "MCP key", kind: "mcp" }));
  return { id, key };
});

export const createKey = ownerMutation({
  args: { name: v.string() },
  handler: function* (args) {
    return yield* insertKey(args.name);
  },
});

/** For the command line: `convex run auth:mintKey '{"name":"Claude Code"}'`. */
export const mintKey = privateMutation({
  args: { name: v.string() },
  handler: function* (args) {
    return yield* insertKey(args.name);
  },
});

export const revokeKey = ownerMutation({
  args: { id: v.id("tokens") },
  handler: function* (args) {
    const row = yield* read((ctx) => ctx.db.get(args.id));
    if (!row) return yield* refuse("That access key does not exist.");
    // An OAuth connection is an access token plus its refresh token: end both.
    const rows = row.clientId
      ? yield* read((ctx) => ctx.db.query("tokens").withIndex("by_clientId", (q) => q.eq("clientId", row.clientId)).collect())
      : [row];
    yield* Effect.forEach(rows, (r) => write((ctx) => ctx.db.delete(r._id)));
    return { revoked: row.name };
  },
});

/** Confirms a bearer token for actions and HTTP endpoints. */
export const verify = privateQuery({
  args: { token: v.string() },
  handler: function* (args) {
    const caller = yield* findCaller(args.token);
    if (!caller) return null;
    return { id: caller.id, kind: caller.kind, stale: (yield* now) - (caller.lastUsedAt ?? 0) > STALE_MS };
  },
});

export const touch = privateMutation({
  args: { id: v.id("tokens") },
  handler: function* (args) {
    const lastUsedAt = yield* now;
    if (yield* read((ctx) => ctx.db.get(args.id))) yield* write((ctx) => ctx.db.patch(args.id, { lastUsedAt }));
  },
});
