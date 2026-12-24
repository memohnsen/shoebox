import { Effect } from "effect";
import type { Id } from "./_generated/dataModel";
import { allCategories, DEFAULTS } from "./categories";
import { deleteFile } from "./files";
import { now } from "./lib/dates";
import { privateMutation, read, write } from "./lib/run";

const DAY_MS = 24 * 60 * 60 * 1000;
const TRASH_MS = 30 * DAY_MS;
const UNUSED_CLIENT_MS = DAY_MS;
/** Longer than any upload or email takes, so a blob still on its way into a record is never touched. */
const SETTLED_MS = DAY_MS;
/** Blobs are looked at for a week after they settle, so a few missed sweeps do not matter. */
const LOOK_BACK_MS = 8 * DAY_MS;

/** Run once on a new deployment: `convex run maintenance:seed`. */
export const seed = privateMutation({
  args: {},
  handler: function* () {
    if ((yield* allCategories).length > 0) return "Already set up.";
    yield* Effect.forEach(DEFAULTS, (c) => write((ctx) => ctx.db.insert("categories", { ...c, archived: false })));
    return `Added ${DEFAULTS.length} categories.`;
  },
});

const emptyTrash = Effect.fnUntraced(function* (before: number) {
  const expired = yield* read((ctx) =>
    ctx.db.query("expenses").withIndex("by_deletedAt", (q) => q.gt("deletedAt", 0).lt("deletedAt", before)).take(200),
  );
  if (expired.length > 0) {
    const gone = new Set(expired.map((e) => e._id));
    const everyExpense = yield* read((ctx) => ctx.db.query("expenses").collect());
    const kept = new Set(everyExpense.filter((e) => !gone.has(e._id)).flatMap((e) => e.fileIds));
    for (const e of expired) {
      yield* Effect.forEach(e.fileIds.filter((id) => !kept.has(id)), deleteFile);
      yield* write((ctx) => ctx.db.delete(e._id));
    }
  }
  const trips = yield* read((ctx) =>
    ctx.db.query("trips").withIndex("by_deletedAt", (q) => q.gt("deletedAt", 0).lt("deletedAt", before)).take(200),
  );
  yield* Effect.forEach(trips, (t) => write((ctx) => ctx.db.delete(t._id)));
});

const isPointedAt = Effect.fnUntraced(function* (storageId: Id<"_storage">) {
  return (
    (yield* read((ctx) => ctx.db.query("files").withIndex("by_storageId", (q) => q.eq("storageId", storageId)).first())) !== null ||
    (yield* read((ctx) => ctx.db.query("emails").withIndex("by_rawStorageId", (q) => q.eq("rawStorageId", storageId)).first())) !== null ||
    (yield* read((ctx) => ctx.db.query("exports").withIndex("by_storageId", (q) => q.eq("storageId", storageId)).first())) !== null
  );
});

/** An action that dies between storing bytes and recording them leaves a blob nothing points at. */
const deleteOrphanedBlobs = Effect.fnUntraced(function* (at: number) {
  const settled = yield* read((ctx) =>
    ctx.db.system
      .query("_storage")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", at - LOOK_BACK_MS).lt("_creationTime", at - SETTLED_MS))
      .take(1000),
  );
  for (const blob of settled) if (!(yield* isPointedAt(blob._id))) yield* write((ctx) => ctx.storage.delete(blob._id));
});

const dropExpiredAccess = Effect.fnUntraced(function* (at: number) {
  for (const t of yield* read((ctx) => ctx.db.query("tokens").collect())) {
    if (t.expiresAt !== undefined && t.expiresAt < at) yield* write((ctx) => ctx.db.delete(t._id));
  }
  for (const t of yield* read((ctx) => ctx.db.query("uploadTickets").collect())) {
    if (t.expiresAt < at) yield* write((ctx) => ctx.db.delete(t._id));
  }
  for (const c of yield* read((ctx) => ctx.db.query("oauthCodes").collect())) {
    if (c.expiresAt < at) yield* write((ctx) => ctx.db.delete(c._id));
  }
  for (const c of yield* read((ctx) => ctx.db.query("oauthClients").take(500))) {
    if (at - c._creationTime < UNUSED_CLIENT_MS) continue;
    const used = yield* read((ctx) => ctx.db.query("tokens").withIndex("by_clientId", (q) => q.eq("clientId", c.clientId)).first());
    if (!used) yield* write((ctx) => ctx.db.delete(c._id));
  }
});

export const sweep = privateMutation({
  args: {},
  handler: function* () {
    const at = yield* now;
    yield* emptyTrash(at - TRASH_MS);
    yield* deleteOrphanedBlobs(at);
    yield* dropExpiredAccess(at);
  },
});
