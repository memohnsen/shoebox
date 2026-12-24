import { Effect } from "effect";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { insertExpense } from "./expenses";
import { loadFiles, presentFile } from "./files";
import { isoTime, now } from "./lib/dates";
import { type Db, ownerMutation, ownerQuery, privateMutation, privateQuery, read, refuse, type Steps, type Tx, write } from "./lib/run";
import { emailStatus } from "./schema";

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 60 * 1000;
/** Convex stops an action after 10 minutes, so a try older than this has died. */
const DEAD_AFTER_MS = 15 * 60 * 1000;
/** Keeps a full page of emails well inside what one Convex call may read. */
const MAX_TEXT = 20_000;

const present = (e: Doc<"emails">) => ({
  id: e._id,
  from: e.from,
  subject: e.subject,
  receivedAt: isoTime(e.receivedAt),
  status: e.status,
  detail: e.detail ?? null,
});

const find = Effect.fnUntraced(function* (id: Id<"emails">) {
  return (yield* read((ctx) => ctx.db.get(id))) ?? (yield* refuse("That email does not exist."));
});

/** Starts a try in the background. Results from any earlier try are then ignored. */
const begin = Effect.fnUntraced(function* (id: Id<"emails">, attempt: number, delayMs = 0): Effect.fn.Return<void, never, Db | Tx> {
  const startedAt = (yield* now) + delayMs;
  yield* write((ctx) => ctx.db.patch(id, { status: "processing", detail: undefined, attempt, startedAt }));
  yield* write((ctx) => ctx.scheduler.runAfter(delayMs, internal.reader.processEmail, { id, attempt }));
});

/** Called with each forwarded email. Mail servers may deliver the same one twice. */
export const receive = privateMutation({
  args: {
    messageId: v.string(),
    rawStorageId: v.id("_storage"),
    from: v.string(),
    subject: v.string(),
    receivedAt: v.number(),
  },
  handler: function* (args) {
    const seen = yield* read((ctx) => ctx.db.query("emails").withIndex("by_messageId", (q) => q.eq("messageId", args.messageId)).first());
    if (seen) return yield* write((ctx) => ctx.storage.delete(args.rawStorageId));
    const id = yield* write((ctx) => ctx.db.insert("emails", { ...args, status: "processing", fileIds: [], attempt: 1, startedAt: args.receivedAt }));
    yield* begin(id, 1);
  },
});

export const load = privateQuery({
  args: { id: v.id("emails") },
  handler: function* (args) {
    return yield* read((ctx) => ctx.db.get(args.id));
  },
});

const current = Effect.fnUntraced(function* (args: { id: Id<"emails">; attempt: number }) {
  const email = yield* read((ctx) => ctx.db.get(args.id));
  return email?.status === "processing" && email.attempt === args.attempt ? email : null;
});

export const finish = privateMutation({
  args: {
    id: v.id("emails"),
    attempt: v.number(),
    text: v.string(),
    fileIds: v.array(v.id("files")),
    expense: v.optional(
      v.object({
        merchant: v.string(),
        date: v.string(),
        total: v.optional(v.number()),
        notes: v.optional(v.string()),
        fileIds: v.array(v.id("files")),
      }),
    ),
    detail: v.optional(v.string()),
  },
  handler: function* (args) {
    const email = yield* current(args);
    if (!email) return;
    if (args.expense) {
      yield* insertExpense(
        { ...args.expense, status: "needs_review", reviewReason: "Drafted from a forwarded email. Your agent should check it against the receipt." },
        { source: "email", emailId: email._id },
      );
    }
    const { rawStorageId } = email;
    if (rawStorageId) yield* write((ctx) => ctx.storage.delete(rawStorageId));
    yield* write((ctx) =>
      ctx.db.patch(email._id, {
        status: args.expense ? "filed" : "no_receipt",
        rawStorageId: undefined,
        text: args.text.slice(0, MAX_TEXT),
        fileIds: args.fileIds,
        detail: args.detail,
      }),
    );
  },
});

const retryOrGiveUp = Effect.fnUntraced(function* (email: Doc<"emails">, error: string): Effect.fn.Return<void, never, Db | Tx> {
  if (email.attempt < MAX_ATTEMPTS) return yield* begin(email._id, email.attempt + 1, RETRY_DELAY_MS * email.attempt);
  yield* write((ctx) => ctx.db.patch(email._id, { status: "failed", detail: error.slice(0, 500) }));
});

export const failed = privateMutation({
  args: { id: v.id("emails"), attempt: v.number(), error: v.string() },
  handler: function* (args): Steps<void, Db | Tx> {
    const email = yield* current(args);
    if (email) yield* retryOrGiveUp(email, args.error);
  },
});

/** Convex runs a background action at most once, so one cut off by a crash or deploy is picked up here. */
export const resumeStuck = privateMutation({
  args: {},
  handler: function* () {
    const deadline = (yield* now) - DEAD_AFTER_MS;
    const processing = yield* read((ctx) => ctx.db.query("emails").withIndex("by_status", (q) => q.eq("status", "processing")).take(100));
    const stuck = processing.filter((e) => e.startedAt < deadline);
    yield* Effect.forEach(stuck, (e) => retryOrGiveUp(e, "Filing this email kept stopping partway."));
    return stuck.length;
  },
});

export const list = ownerQuery({
  args: { status: v.optional(emailStatus), limit: v.optional(v.number()) },
  handler: function* (args) {
    const limit = Math.min(Math.max(1, args.limit ?? 50), 200);
    const { status } = args;
    const rows = yield* read((ctx) =>
      status
        ? ctx.db.query("emails").withIndex("by_status", (q) => q.eq("status", status)).order("desc").take(limit)
        : ctx.db.query("emails").withIndex("by_receivedAt").order("desc").take(limit),
    );
    return { forwardTo: process.env.INBOUND_ADDRESS ?? null, emails: rows.map(present) };
  },
});

export const get = ownerQuery({
  args: { id: v.id("emails") },
  handler: function* (args) {
    const email = yield* find(args.id);
    const expenses = yield* read((ctx) => ctx.db.query("expenses").withIndex("by_email", (q) => q.eq("emailId", email._id)).collect());
    return {
      ...present(email),
      text: email.text ?? null,
      files: yield* Effect.forEach(yield* loadFiles(email.fileIds), presentFile),
      expenseIds: expenses.map((e) => e._id),
    };
  },
});

export const retry = ownerMutation({
  args: { id: v.id("emails") },
  handler: function* (args) {
    const email = yield* find(args.id);
    if (email.status !== "failed") {
      return yield* refuse("Only failed emails can be retried. Read this one with get_email and create the expense yourself.");
    }
    yield* begin(email._id, email.attempt + 1);
    return { retrying: email.subject };
  },
});

export const remove = ownerMutation({
  args: { id: v.id("emails") },
  handler: function* (args) {
    const email = yield* find(args.id);
    const { rawStorageId } = email;
    if (rawStorageId) yield* write((ctx) => ctx.storage.delete(rawStorageId));
    yield* write((ctx) => ctx.db.delete(email._id));
    return { deleted: email.subject, note: "Its expense and receipt files were kept." };
  },
});
