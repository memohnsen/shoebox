import { Effect } from "effect";
import { v } from "convex/values";
import type { Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { categoriesById, categoryByName } from "./categories";
import { loadFiles, presentFile } from "./files";
import { isoTime, now, parseDate, parseRange, shiftDate } from "./lib/dates";
import { optionalCents, toCents, toDollars } from "./lib/money";
import { Caller, ownerMutation, ownerQuery, read, refuse, write } from "./lib/run";
import { expenseStatus, source } from "./schema";

const NO_TOTAL = "The total is missing.";

/** Convex reads at most 32,000 rows per call. Stopping short of that must be said, never silent. */
export const MAX_ROWS = 15_000;
export const TOO_MANY = "That is too many records to total at once. Pick a shorter date range.";

const input = v.object({
  merchant: v.string(),
  date: v.string(),
  total: v.optional(v.number()),
  tax: v.optional(v.number()),
  tip: v.optional(v.number()),
  originalCurrency: v.optional(v.string()),
  originalTotal: v.optional(v.number()),
  category: v.optional(v.string()),
  paymentMethod: v.optional(v.string()),
  notes: v.optional(v.string()),
  tags: v.optional(v.array(v.string())),
  fileIds: v.optional(v.array(v.id("files"))),
  status: v.optional(expenseStatus),
  reviewReason: v.optional(v.string()),
});
export type ExpenseInput = Infer<typeof input>;

const cleanTags = (tags: string[]) => [...new Set(tags.map((t) => t.trim()).filter(Boolean))];

const find = Effect.fnUntraced(function* (id: Id<"expenses">) {
  return (yield* read((ctx) => ctx.db.get(id))) ?? (yield* refuse("That expense does not exist."));
});

/** Reading each file here also makes this mutation run again if one is deleted at the same moment. */
const parseFileIds = Effect.fnUntraced(function* (ids: Id<"files">[]) {
  const unique = [...new Set(ids)];
  for (const id of unique) {
    if (!(yield* read((ctx) => ctx.db.get(id)))) return yield* refuse(`Receipt file ${id} does not exist.`);
  }
  return unique;
});

const dollars = (cents: number | undefined) => (cents === undefined ? null : toDollars(cents));

function present(e: Doc<"expenses">, categories: Map<Id<"categories">, Doc<"categories">>) {
  return {
    id: e._id,
    merchant: e.merchant,
    date: e.date,
    total: dollars(e.totalCents),
    tax: dollars(e.taxCents),
    tip: dollars(e.tipCents),
    originalCurrency: e.originalCurrency ?? null,
    originalTotal: dollars(e.originalTotalCents),
    category: (e.categoryId && categories.get(e.categoryId)?.name) ?? null,
    paymentMethod: e.paymentMethod ?? null,
    notes: e.notes ?? null,
    tags: e.tags,
    receiptCount: e.fileIds.length,
    status: e.status,
    reviewReason: e.reviewReason ?? null,
    source: e.source,
    deleted: e.deletedAt !== undefined,
  };
}

const presentFull = Effect.fnUntraced(function* (e: Doc<"expenses">) {
  return {
    ...present(e, yield* categoriesById),
    emailId: e.emailId ?? null,
    createdAt: isoTime(e._creationTime),
    receipts: yield* Effect.forEach(yield* loadFiles(e.fileIds), presentFile),
  };
});

/** Same total within three days of an existing expense: probably the same purchase. */
const possibleDuplicates = Effect.fnUntraced(function* (e: Doc<"expenses">) {
  if (e.totalCents === undefined) return [];
  const near = yield* read((ctx) =>
    ctx.db
      .query("expenses")
      .withIndex("by_date", (q) => q.gte("date", shiftDate(e.date, -3)).lte("date", shiftDate(e.date, 3)))
      .collect(),
  );
  return near
    .filter((o) => o._id !== e._id && o.deletedAt === undefined && o.totalCents === e.totalCents)
    .map((o) => ({ id: o._id, merchant: o.merchant, date: o.date, total: dollars(o.totalCents) }));
});

export const insertExpense = Effect.fnUntraced(function* (
  fields: ExpenseInput,
  origin: { source: Infer<typeof source>; emailId?: Id<"emails"> },
) {
  const merchant = fields.merchant.trim();
  if (!merchant) return yield* refuse("An expense needs a merchant.");
  const missingTotal = fields.total === undefined;
  const status = missingTotal ? "needs_review" : (fields.status ?? "ready");
  const row = {
    merchant,
    date: yield* parseDate(fields.date),
    totalCents: yield* optionalCents(fields.total, "total"),
    taxCents: yield* optionalCents(fields.tax, "tax"),
    tipCents: yield* optionalCents(fields.tip, "tip"),
    originalCurrency: fields.originalCurrency?.trim().toUpperCase() || undefined,
    originalTotalCents: yield* optionalCents(fields.originalTotal, "originalTotal"),
    categoryId: fields.category ? (yield* categoryByName(fields.category))._id : undefined,
    paymentMethod: fields.paymentMethod?.trim() || undefined,
    notes: fields.notes?.trim() || undefined,
    tags: cleanTags(fields.tags ?? []),
    fileIds: yield* parseFileIds(fields.fileIds ?? []),
    status,
    reviewReason:
      status === "needs_review" ? (fields.reviewReason ?? (missingTotal ? NO_TOTAL : undefined)) : undefined,
    ...origin,
  } as const;
  return yield* find(yield* write((ctx) => ctx.db.insert("expenses", row)));
});

export const list = ownerQuery({
  args: {
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    search: v.optional(v.string()),
    category: v.optional(v.string()),
    status: v.optional(expenseStatus),
    missingReceipt: v.optional(v.boolean()),
    deleted: v.optional(v.boolean()),
    limit: v.optional(v.number()),
    offset: v.optional(v.number()),
  },
  handler: function* (args) {
    const { from, to } = yield* parseRange(args.from, args.to);
    const categories = yield* categoriesById;
    const uncategorized = args.category?.toLowerCase() === "none";
    const categoryId = args.category && !uncategorized ? (yield* categoryByName(args.category))._id : undefined;
    const words = (args.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const rows = yield* read((ctx) =>
      ctx.db
        .query("expenses")
        .withIndex("by_date", (q) => q.gte("date", from).lte("date", to))
        .order("desc")
        .take(MAX_ROWS + 1),
    );
    if (rows.length > MAX_ROWS) return yield* refuse(TOO_MANY);
    const matches = rows.filter((e) => {
      if ((e.deletedAt !== undefined) !== (args.deleted ?? false)) return false;
      if (args.status && e.status !== args.status) return false;
      if (uncategorized && e.categoryId) return false;
      if (categoryId && e.categoryId !== categoryId) return false;
      if (args.missingReceipt !== undefined && (e.fileIds.length === 0) !== args.missingReceipt) return false;
      if (words.length === 0) return true;
      const haystack = [
        e.merchant,
        e.notes,
        e.paymentMethod,
        ...e.tags,
        e.categoryId && categories.get(e.categoryId)?.name,
        e.totalCents !== undefined && toDollars(e.totalCents).toFixed(2),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return words.every((w) => haystack.includes(w));
    });
    const offset = Math.max(0, args.offset ?? 0);
    const limit = Math.min(Math.max(1, args.limit ?? 50), 500);
    return {
      expenses: matches.slice(offset, offset + limit).map((e) => present(e, categories)),
      matching: matches.length,
      matchingTotal: toDollars(matches.reduce((sum, e) => sum + (e.totalCents ?? 0), 0)),
      nextOffset: offset + limit < matches.length ? offset + limit : null,
    };
  },
});

export const get = ownerQuery({
  args: { id: v.id("expenses") },
  handler: function* (args) {
    const e = yield* find(args.id);
    return { ...(yield* presentFull(e)), possibleDuplicates: yield* possibleDuplicates(e) };
  },
});

export const create = ownerMutation({
  args: { expenses: v.array(input) },
  handler: function* (args) {
    if (args.expenses.length < 1 || args.expenses.length > 100) return yield* refuse("Send between 1 and 100 expenses at a time.");
    const { kind } = yield* Caller;
    const created = yield* Effect.forEach(args.expenses, (fields) => insertExpense(fields, { source: kind === "app" ? "app" : "mcp" }));
    const categories = yield* categoriesById;
    return yield* Effect.forEach(created, (e) =>
      Effect.map(possibleDuplicates(e), (duplicates) => ({ ...present(e, categories), possibleDuplicates: duplicates })),
    );
  },
});

export const update = ownerMutation({
  args: {
    id: v.id("expenses"),
    merchant: v.optional(v.string()),
    date: v.optional(v.string()),
    total: v.optional(v.number()),
    tax: v.optional(v.union(v.number(), v.null())),
    tip: v.optional(v.union(v.number(), v.null())),
    originalCurrency: v.optional(v.union(v.string(), v.null())),
    originalTotal: v.optional(v.union(v.number(), v.null())),
    category: v.optional(v.union(v.string(), v.null())),
    paymentMethod: v.optional(v.union(v.string(), v.null())),
    notes: v.optional(v.union(v.string(), v.null())),
    tags: v.optional(v.array(v.string())),
    status: v.optional(expenseStatus),
    addFileIds: v.optional(v.array(v.id("files"))),
    removeFileIds: v.optional(v.array(v.id("files"))),
  },
  handler: function* (args) {
    const e = yield* find(args.id);
    const patch: Partial<Doc<"expenses">> = {};
    if (args.merchant !== undefined) patch.merchant = args.merchant.trim() || (yield* refuse("An expense needs a merchant."));
    if (args.date !== undefined) patch.date = yield* parseDate(args.date);
    if (args.total !== undefined) {
      patch.totalCents = yield* toCents(args.total, "total");
      if (e.reviewReason === NO_TOTAL) patch.reviewReason = undefined;
    }
    if (args.tax !== undefined) patch.taxCents = yield* optionalCents(args.tax, "tax");
    if (args.tip !== undefined) patch.tipCents = yield* optionalCents(args.tip, "tip");
    if (args.originalCurrency !== undefined) patch.originalCurrency = args.originalCurrency?.trim().toUpperCase() || undefined;
    if (args.originalTotal !== undefined) patch.originalTotalCents = yield* optionalCents(args.originalTotal, "originalTotal");
    if (args.category !== undefined) patch.categoryId = args.category ? (yield* categoryByName(args.category))._id : undefined;
    if (args.paymentMethod !== undefined) patch.paymentMethod = args.paymentMethod?.trim() || undefined;
    if (args.notes !== undefined) patch.notes = args.notes?.trim() || undefined;
    if (args.tags !== undefined) patch.tags = cleanTags(args.tags);
    if (args.addFileIds || args.removeFileIds) {
      const removed = new Set(args.removeFileIds ?? []);
      patch.fileIds = yield* parseFileIds([...e.fileIds, ...(args.addFileIds ?? [])].filter((id) => !removed.has(id)));
    }
    if (args.status !== undefined) {
      if (args.status === "ready" && (patch.totalCents ?? e.totalCents) === undefined) {
        return yield* refuse("Add a total before marking this ready.");
      }
      patch.status = args.status;
      if (args.status === "ready") patch.reviewReason = undefined;
    }
    yield* write((ctx) => ctx.db.patch(e._id, patch));
    return yield* presentFull(yield* find(e._id));
  },
});

export const remove = ownerMutation({
  args: { id: v.id("expenses") },
  handler: function* (args) {
    const e = yield* find(args.id);
    // Deleting twice must not restart the 30 days.
    const deletedAt = e.deletedAt ?? (yield* now);
    yield* write((ctx) => ctx.db.patch(e._id, { deletedAt }));
    return { deleted: e.merchant, restorableForDays: 30 };
  },
});

export const restore = ownerMutation({
  args: { id: v.id("expenses") },
  handler: function* (args) {
    if (!(yield* read((ctx) => ctx.db.get(args.id)))) return yield* refuse("That expense does not exist, or was deleted more than 30 days ago.");
    yield* write((ctx) => ctx.db.patch(args.id, { deletedAt: undefined }));
    return yield* presentFull(yield* find(args.id));
  },
});
