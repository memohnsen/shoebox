import { Effect } from "effect";
import { v } from "convex/values";
import { checkPassphrase } from "./auth";
import { randomSecret, secretsMatch, sha256, sha256Hex, toBase64Url } from "./lib/crypto";
import { now } from "./lib/dates";
import { privateMutation, privateQuery, read, write } from "./lib/run";

// A one-owner OAuth 2.1 server, so Claude and other hosted agents can connect
// to the MCP endpoint. Signing in means typing the owner passphrase.
const ACCESS_TTL_MS = 24 * 60 * 60 * 1000;
const REFRESH_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const CODE_TTL_MS = 5 * 60 * 1000;
const ROTATION_GRACE_MS = 60 * 1000;
const MAX_CLIENTS = 200;

function redirectAllowed(uri: string): boolean {
  if (uri.length >= 1000 || !URL.canParse(uri)) return false;
  const url = new URL(uri);
  if (url.hash) return false;
  return url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
}

const findClient = (clientId: string) =>
  read((ctx) => ctx.db.query("oauthClients").withIndex("by_clientId", (q) => q.eq("clientId", clientId)).unique());

export const register = privateMutation({
  args: { name: v.string(), redirectUris: v.array(v.string()) },
  handler: function* (args) {
    if (args.redirectUris.length < 1 || args.redirectUris.length > 10 || !args.redirectUris.every(redirectAllowed)) return null;
    if ((yield* read((ctx) => ctx.db.query("oauthClients").take(MAX_CLIENTS))).length >= MAX_CLIENTS) return null;
    const clientId = yield* randomSecret("client_");
    yield* write((ctx) => ctx.db.insert("oauthClients", { clientId, name: args.name.slice(0, 80), redirectUris: args.redirectUris }));
    return { clientId };
  },
});

export const client = privateQuery({
  args: { clientId: v.string(), redirectUri: v.string() },
  handler: function* (args) {
    const row = yield* findClient(args.clientId);
    return row?.redirectUris.includes(args.redirectUri) ? { name: row.name } : null;
  },
});

export const approve = privateMutation({
  args: { passphrase: v.string(), clientId: v.string(), redirectUri: v.string(), codeChallenge: v.string() },
  handler: function* ({ passphrase, ...request }) {
    const error = yield* checkPassphrase(passphrase);
    if (error) return { ok: false as const, error };
    const code = yield* randomSecret("code_");
    const hash = yield* sha256Hex(code);
    const expiresAt = (yield* now) + CODE_TTL_MS;
    yield* write((ctx) => ctx.db.insert("oauthCodes", { hash, ...request, expiresAt }));
    return { ok: true as const, code };
  },
});

const issue = Effect.fnUntraced(function* (clientId: string, name: string) {
  const access = yield* randomSecret("sbx_oauth_");
  const refresh = yield* randomSecret("sbx_refresh_");
  const at = yield* now;
  const accessRow = { hash: yield* sha256Hex(access), name, kind: "oauth", clientId, expiresAt: at + ACCESS_TTL_MS } as const;
  const refreshRow = { hash: yield* sha256Hex(refresh), name, kind: "refresh", clientId, expiresAt: at + REFRESH_TTL_MS } as const;
  yield* write((ctx) => ctx.db.insert("tokens", accessRow));
  yield* write((ctx) => ctx.db.insert("tokens", refreshRow));
  return { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: ACCESS_TTL_MS / 1000 };
});

export const exchangeCode = privateMutation({
  args: { code: v.string(), clientId: v.string(), redirectUri: v.string(), verifier: v.string() },
  handler: function* (args) {
    const hash = yield* sha256Hex(args.code);
    const row = yield* read((ctx) => ctx.db.query("oauthCodes").withIndex("by_hash", (q) => q.eq("hash", hash)).unique());
    if (!row) return null;
    yield* write((ctx) => ctx.db.delete(row._id)); // One use, even if the rest fails.
    if (row.expiresAt < (yield* now) || row.clientId !== args.clientId || row.redirectUri !== args.redirectUri) return null;
    if (!(yield* secretsMatch(toBase64Url(yield* sha256(args.verifier)), row.codeChallenge))) return null;
    return yield* issue(args.clientId, (yield* findClient(args.clientId))?.name ?? "MCP client");
  },
});

export const refresh = privateMutation({
  args: { refreshToken: v.string(), clientId: v.string() },
  handler: function* (args) {
    const hash = yield* sha256Hex(args.refreshToken);
    const row = yield* read((ctx) => ctx.db.query("tokens").withIndex("by_hash", (q) => q.eq("hash", hash)).unique());
    const at = yield* now;
    if (!row || row.kind !== "refresh" || row.clientId !== args.clientId || (row.expiresAt ?? 0) < at) return null;
    // Agents can refresh twice at once, so the old token lives a moment longer.
    yield* write((ctx) => ctx.db.patch(row._id, { expiresAt: Math.min(row.expiresAt ?? at, at + ROTATION_GRACE_MS) }));
    return yield* issue(args.clientId, row.name);
  },
});
