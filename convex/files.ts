import { Effect, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { fromBase64, randomSecret, sha256Hex } from "./lib/crypto";
import { isoTime, now } from "./lib/dates";
import { detectType, MAX_FILE_BYTES } from "./lib/fileType";
import {
  act, type Act, ownerAction, ownerMutation, ownerQuery, privateMutation, privateQuery, read, refuse, type Refused, type Steps, write,
} from "./lib/run";
import { source } from "./schema";

const TICKET_TTL_MS = 60 * 60 * 1000;
const TICKET_USES = 50;

export type Stored = { fileId: Id<"files">; contentType: string; alreadyStored: boolean };

export const presentFile = (file: Doc<"files">) =>
  Effect.map(
    read((ctx) => ctx.storage.getUrl(file.storageId)),
    (url) => ({ id: file._id, name: file.name, contentType: file.contentType, size: file.size, url }),
  );

/** The files that still exist, in order. */
export const loadFiles = (ids: readonly Id<"files">[]) =>
  Effect.map(Effect.forEach(ids, (id) => read((ctx) => ctx.db.get(id)), { concurrency: "unbounded" }), (rows) => rows.filter((r) => r !== null));

/** Stores bytes once: the same file sent twice gives back the first copy. */
export const storeFile = (input: {
  bytes: Uint8Array<ArrayBuffer>;
  name: string;
  claimedType: string;
  source: "mcp" | "app" | "email";
}): Effect.Effect<Stored, Refused, Act> =>
  Effect.gen(function* () {
    if (input.bytes.length === 0) return yield* refuse("That file is empty.");
    if (input.bytes.length > MAX_FILE_BYTES) return yield* refuse("That file is over the 19 MB limit.");
    const contentType = detectType(input.bytes, input.claimedType);
    if (!contentType) return yield* refuse("Receipts must be a JPEG, PNG, WebP, GIF, HEIC, PDF, HTML or plain text file.");
    const sha256 = yield* sha256Hex(input.bytes);
    const existing: Id<"files"> | null = yield* act((ctx) => ctx.runQuery(internal.files.findByHash, { sha256 }));
    if (existing) return { fileId: existing, contentType, alreadyStored: true };
    // If this action dies here, the sweep finds the blob nothing points at.
    const storageId = yield* act((ctx) => ctx.storage.store(new Blob([input.bytes], { type: contentType })));
    const saved: { fileId: Id<"files">; alreadyStored: boolean } = yield* act((ctx) =>
      ctx.runMutation(internal.files.record, {
        storageId,
        name: input.name.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 200) || "receipt",
        contentType,
        size: input.bytes.length,
        sha256,
        source: input.source,
      }),
    );
    return { ...saved, contentType };
  });

const byHash = (sha256: string) => read((ctx) => ctx.db.query("files").withIndex("by_sha256", (q) => q.eq("sha256", sha256)).first());

export const findByHash = privateQuery({
  args: { sha256: v.string() },
  handler: function* (args) {
    return (yield* byHash(args.sha256))?._id ?? null;
  },
});

export const record = privateMutation({
  args: {
    storageId: v.id("_storage"),
    name: v.string(),
    contentType: v.string(),
    size: v.number(),
    sha256: v.string(),
    source,
  },
  handler: function* (args) {
    // The same file can be uploading twice at once, so only this check decides.
    const existing = yield* byHash(args.sha256);
    if (existing) {
      yield* write((ctx) => ctx.storage.delete(args.storageId));
      return { fileId: existing._id, alreadyStored: true };
    }
    return { fileId: yield* write((ctx) => ctx.db.insert("files", args)), alreadyStored: false };
  },
});

export const load = privateQuery({
  args: { id: v.id("files") },
  handler: function* (args) {
    return yield* read((ctx) => ctx.db.get(args.id));
  },
});

/** A short-lived link an agent can `curl` receipts to without holding a key. */
export const createUploadLink = ownerMutation({
  args: {},
  handler: function* () {
    const ticket = yield* randomSecret("up_");
    const hash = yield* sha256Hex(ticket);
    const expiresAt = (yield* now) + TICKET_TTL_MS;
    yield* write((ctx) => ctx.db.insert("uploadTickets", { hash, expiresAt, remaining: TICKET_USES }));
    const url = `${process.env.CONVEX_SITE_URL}/upload?ticket=${ticket}`;
    return {
      url,
      expiresInMinutes: TICKET_TTL_MS / 60_000,
      maxFiles: TICKET_USES,
      example: `curl -sS --data-binary @receipt.jpg -H 'Content-Type: image/jpeg' '${url}&name=receipt.jpg'`,
    };
  },
});

export const useTicket = privateMutation({
  args: { ticket: v.string() },
  handler: function* (args) {
    const hash = yield* sha256Hex(args.ticket);
    const row = yield* read((ctx) => ctx.db.query("uploadTickets").withIndex("by_hash", (q) => q.eq("hash", hash)).unique());
    if (!row || row.expiresAt < (yield* now) || row.remaining < 1) return false;
    yield* write((ctx) => ctx.db.patch(row._id, { remaining: row.remaining - 1 }));
    return true;
  },
});

const lastPart = (url: URL) => {
  const part = url.pathname.split("/").pop() || "receipt";
  return Effect.try({ try: () => decodeURIComponent(part), catch: (error) => error }).pipe(Effect.catch(() => Effect.succeed(part)));
};
const parseLink = Schema.decodeUnknownEffect(Schema.URLFromString);

export const addFromUrl = ownerAction({
  args: { url: v.string(), name: v.optional(v.string()) },
  handler: function* (args): Steps<Stored, Act | HttpClient.HttpClient> {
    const url: URL = yield* parseLink(args.url).pipe(Effect.catch(() => refuse("That is not a valid URL.")));
    if (url.protocol !== "https:") return yield* refuse("Only https links can be fetched.");
    const response: HttpClientResponse.HttpClientResponse = yield* HttpClient.get(url).pipe(
      Effect.timeout("30 seconds"),
      Effect.catch(() => refuse("The link did not answer, so nothing was saved.")),
    );
    if (response.status < 200 || response.status > 299) return yield* refuse(`The link answered ${response.status}, so nothing was saved.`);
    if (Number(response.headers["content-length"] ?? 0) > MAX_FILE_BYTES) return yield* refuse("That file is over the 19 MB limit.");
    const body: ArrayBuffer = yield* response.arrayBuffer.pipe(
      Effect.timeout("60 seconds"),
      Effect.catch(() => refuse("The download broke off, so nothing was saved. Try again.")),
    );
    return yield* storeFile({
      bytes: new Uint8Array(body),
      name: args.name ?? (yield* lastPart(url)),
      claimedType: response.headers["content-type"] ?? "",
      source: "mcp",
    });
  },
});

export const addFromBase64 = ownerAction({
  args: { data: v.string(), name: v.string(), contentType: v.optional(v.string()) },
  handler: function* (args): Steps<Stored, Act> {
    const bytes: Uint8Array<ArrayBuffer> = yield* Effect.try({
      try: () => fromBase64(args.data.replace(/^data:[^,]*,/, "").replace(/\s/g, "")),
      catch: (error) => error,
    }).pipe(Effect.catch(() => refuse("data is not valid base64.")));
    return yield* storeFile({ bytes, name: args.name, claimedType: args.contentType ?? "", source: "mcp" });
  },
});

export const list = ownerQuery({
  args: { unattachedOnly: v.optional(v.boolean()), limit: v.optional(v.number()) },
  handler: function* (args) {
    const limit = Math.min(Math.max(1, args.limit ?? 50), 200);
    const used = new Map<Id<"files">, Id<"expenses">[]>();
    for (const e of yield* read((ctx) => ctx.db.query("expenses").collect())) {
      for (const id of e.fileIds) used.set(id, [...(used.get(id) ?? []), e._id]);
    }
    const files = yield* read(async (ctx) => {
      const found: Doc<"files">[] = [];
      for await (const file of ctx.db.query("files").order("desc")) {
        if (args.unattachedOnly && used.has(file._id)) continue;
        found.push(file);
        if (found.length >= limit) break;
      }
      return found;
    });
    return yield* Effect.forEach(files, (file) =>
      Effect.map(presentFile(file), (shown) => ({
        ...shown,
        addedAt: isoTime(file._creationTime),
        source: file.source,
        expenseIds: used.get(file._id) ?? [],
      })),
    );
  },
});

/** Removes the row and its bytes together, so neither can be left without the other. */
export const deleteFile = Effect.fnUntraced(function* (id: Id<"files">) {
  const file = yield* read((ctx) => ctx.db.get(id));
  if (!file) return;
  yield* write((ctx) => ctx.storage.delete(file.storageId));
  yield* write((ctx) => ctx.db.delete(id));
});

export const remove = ownerMutation({
  args: { id: v.id("files") },
  handler: function* (args) {
    const file = yield* read((ctx) => ctx.db.get(args.id));
    if (!file) return yield* refuse("That receipt file does not exist.");
    // Expenses in the trash count too: restoring one must bring its receipt back.
    const users = (yield* read((ctx) => ctx.db.query("expenses").collect())).filter((e) => e.fileIds.includes(args.id));
    if (users.length > 0) {
      const names = users.map((u) => (u.deletedAt === undefined ? u.merchant : `${u.merchant} (in the trash)`)).join(", ");
      return yield* refuse(`${file.name} is attached to ${users.length} expense(s): ${names}. Detach it first.`);
    }
    yield* deleteFile(args.id);
    return { deleted: file.name };
  },
});
