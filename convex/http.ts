import { Effect, Schema } from "effect";
import { httpRouter } from "convex/server";
import PostalMime from "postal-mime";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { type Stored, storeFile } from "./files";
import { secretsMatch, sha256Hex } from "./lib/crypto";
import { now } from "./lib/dates";
import { MAX_FILE_BYTES } from "./lib/fileType";
import { act, type Act, endpoint, type Refused } from "./lib/run";
import { handleMcp } from "./mcp";

const http = httpRouter();
const site = () => process.env.CONVEX_SITE_URL!;
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });

const signedInToken = (request: Request): Effect.Effect<string | null, Refused, Act> =>
  Effect.gen(function* () {
    const token = request.headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) return null;
    const caller: { id: Id<"tokens">; stale: boolean } | null = yield* act((ctx) => ctx.runQuery(internal.auth.verify, { token }));
    if (!caller) return null;
    if (caller.stale) yield* act((ctx) => ctx.runMutation(internal.auth.touch, { id: caller.id }));
    return token;
  });

const bodyBytes = (request: Request) => act(() => request.arrayBuffer());
const bodyForm = (request: Request) => Effect.map(act(() => request.text()), (text) => new URLSearchParams(text));

// MCP

http.route({
  path: "/mcp",
  method: "POST",
  handler: endpoint(function* (request) {
    const token = yield* signedInToken(request);
    if (token) return yield* handleMcp(request, token);
    return json({ error: "invalid_token" }, 401, {
      "WWW-Authenticate": `Bearer resource_metadata="${site()}/.well-known/oauth-protected-resource"`,
    });
  }),
});
// Stateless server: no event stream to open and no session to end.
const onlyPost = endpoint(function* () {
  return json({ error: "This server only takes POST." }, 405, { Allow: "POST" });
});
for (const method of ["GET", "DELETE"] as const) http.route({ path: "/mcp", method, handler: onlyPost });

// Receipt uploads: raw bytes in the body, from the app or an agent's upload link.

http.route({
  path: "/upload",
  method: "POST",
  handler: endpoint(function* (request) {
    const params = new URL(request.url).searchParams;
    const ticket = params.get("ticket");
    const allowed: boolean = ticket
      ? yield* act((ctx) => ctx.runMutation(internal.files.useTicket, { ticket }))
      : (yield* signedInToken(request)) !== null;
    if (!allowed) return json({ error: "This upload link has expired. Ask for a new one." }, 401);
    if (Number(request.headers.get("Content-Length") ?? 0) > MAX_FILE_BYTES) return json({ error: "That file is over the 19 MB limit." }, 413);
    const bytes = new Uint8Array(yield* bodyBytes(request));
    return yield* storeFile({
      bytes,
      name: params.get("name") ?? "receipt",
      claimedType: request.headers.get("Content-Type") ?? "",
      source: ticket ? "mcp" : "app",
    }).pipe(
      Effect.map((saved: Stored) => json(saved)),
      Effect.catchTag("Refused", ({ message }) => Effect.succeed(json({ error: message }, 400))),
    );
  }),
});

// Forwarded email: the raw message, handed over by the Cloudflare Worker in email-worker/.

http.route({
  path: "/email",
  method: "POST",
  handler: endpoint(function* (request) {
    const secret = process.env.EMAIL_SECRET;
    const given = request.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
    if (!secret || !(yield* secretsMatch(given, secret))) return json({ error: "Not allowed." }, 401);
    const raw = yield* bodyBytes(request);
    const message = yield* act(() => PostalMime.parse(raw));
    const messageId = message.messageId || (yield* sha256Hex(new Uint8Array(raw)));
    const receivedAt = yield* now;
    const rawStorageId = yield* act((ctx) => ctx.storage.store(new Blob([raw], { type: "message/rfc822" })));
    yield* act((ctx) =>
      ctx.runMutation(internal.emails.receive, {
        messageId,
        rawStorageId,
        from: message.from ? `${message.from.name ?? ""} <${message.from.address ?? ""}>`.trim() : "",
        subject: message.subject ?? "",
        receivedAt,
      }),
    );
    return json({ received: true });
  }),
});

// OAuth, for hosted agents such as Claude

const protectedResource = endpoint(function* () {
  return json({ resource: `${site()}/mcp`, authorization_servers: [site()], bearer_methods_supported: ["header"] });
});
http.route({ path: "/.well-known/oauth-protected-resource", method: "GET", handler: protectedResource });
http.route({ path: "/.well-known/oauth-protected-resource/mcp", method: "GET", handler: protectedResource });
http.route({
  path: "/.well-known/oauth-authorization-server",
  method: "GET",
  handler: endpoint(function* () {
    return json({
      issuer: site(),
      authorization_endpoint: `${site()}/oauth/authorize`,
      token_endpoint: `${site()}/oauth/token`,
      registration_endpoint: `${site()}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });
  }),
});

const Registration = Schema.fromJsonString(
  Schema.Struct({ redirect_uris: Schema.mutable(Schema.Array(Schema.String)), client_name: Schema.optional(Schema.String) }),
);

http.route({
  path: "/oauth/register",
  method: "POST",
  handler: endpoint(function* (request) {
    const body = yield* act(() => request.text()).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Registration)),
      Effect.catchTag("SchemaError", () => Effect.succeed(null)),
    );
    if (!body) return json({ error: "invalid_client_metadata" }, 400);
    const name = body.client_name ?? "MCP client";
    const made = yield* act((ctx) => ctx.runMutation(internal.oauth.register, { name, redirectUris: body.redirect_uris }));
    if (!made) return json({ error: "invalid_redirect_uri" }, 400);
    return json(
      {
        client_id: made.clientId,
        client_name: name,
        redirect_uris: body.redirect_uris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      },
      201,
    );
  }),
});

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(content: string, status = 200) {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Shoebox</title>
<style>:root{color-scheme:light}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#e4e8f1;color:#1b2a6b;font:17px/1.45 system-ui}
main{background:#fff;padding:32px;max-width:360px;margin:16px;box-shadow:8px 8px 0 #ffe45c,16px 16px 0 #f7b3c5}h1{font-size:24px;margin:0 0 8px}
input,button{font:inherit;width:100%;box-sizing:border-box;padding:12px;border-radius:8px;border:1.5px solid #1b2a6b;margin-top:12px}
button{background:#1b2a6b;color:#fff;font-weight:600}:focus-visible{outline:3px solid #f7b3c5;outline-offset:2px}.bad{color:#b3123f}</style><main>${content}</main></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      },
    },
  );
}

const authorize = Effect.fnUntraced(function* (params: URLSearchParams, passphrase: string | null) {
  const clientId = params.get("client_id") ?? "";
  const redirectUri = params.get("redirect_uri") ?? "";
  const codeChallenge = params.get("code_challenge") ?? "";
  const state = params.get("state");
  const client = yield* act((ctx) => ctx.runQuery(internal.oauth.client, { clientId, redirectUri }));
  if (!client) return page("<h1>Unknown app</h1><p>Remove the Shoebox connection in your agent, then add it again.</p>", 400);
  if (params.get("response_type") !== "code" || params.get("code_challenge_method") !== "S256" || !codeChallenge) {
    return page("<h1>Unsupported sign-in</h1><p>This agent did not send a secure sign-in request.</p>", 400);
  }
  let error = "";
  if (passphrase !== null) {
    const result = yield* act((ctx) => ctx.runMutation(internal.oauth.approve, { passphrase, clientId, redirectUri, codeChallenge }));
    if (result.ok) {
      const to = new URL(redirectUri);
      to.searchParams.set("code", result.code);
      if (state !== null) to.searchParams.set("state", state);
      return new Response(null, { status: 302, headers: { Location: to.toString(), "Cache-Control": "no-store" } });
    }
    error = `<p class="bad" role="alert">${escapeHtml(result.error)}</p>`;
  }
  const hidden = ["client_id", "redirect_uri", "code_challenge", "code_challenge_method", "response_type", "state"]
    .filter((k) => params.has(k))
    .map((k) => `<input type="hidden" name="${k}" value="${escapeHtml(params.get(k)!)}">`)
    .join("");
  return page(
    `<h1>Connect ${escapeHtml(client.name)}?</h1><p>It will be able to read, add, change and delete everything in Shoebox. You will go back to ${escapeHtml(new URL(redirectUri).host)}.</p>${error}
<form method="post" action="/oauth/authorize">${hidden}<input type="password" name="passphrase" aria-label="Owner passphrase" placeholder="Owner passphrase" autocomplete="current-password" required autofocus><button>Connect</button></form>`,
    error ? 401 : 200,
  );
});

http.route({
  path: "/oauth/authorize",
  method: "GET",
  handler: endpoint(function* (request) {
    return yield* authorize(new URL(request.url).searchParams, null);
  }),
});
http.route({
  path: "/oauth/authorize",
  method: "POST",
  handler: endpoint(function* (request) {
    const form = yield* bodyForm(request);
    return yield* authorize(form, form.get("passphrase") ?? "");
  }),
});

http.route({
  path: "/oauth/token",
  method: "POST",
  handler: endpoint(function* (request) {
    const form = yield* bodyForm(request);
    const field = (name: string) => form.get(name) ?? "";
    const grant = field("grant_type");
    if (grant !== "authorization_code" && grant !== "refresh_token") return json({ error: "unsupported_grant_type" }, 400);
    const tokens = yield* act((ctx) =>
      grant === "authorization_code"
        ? ctx.runMutation(internal.oauth.exchangeCode, {
            code: field("code"),
            clientId: field("client_id"),
            redirectUri: field("redirect_uri"),
            verifier: field("code_verifier"),
          })
        : ctx.runMutation(internal.oauth.refresh, { refreshToken: field("refresh_token"), clientId: field("client_id") }),
    );
    return tokens ? json(tokens) : json({ error: "invalid_grant" }, 400);
  }),
});

export default http;
