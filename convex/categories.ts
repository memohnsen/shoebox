import { Effect } from "effect";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { ownerMutation, ownerQuery, read, refuse, write } from "./lib/run";

/** Schedule C (Form 1040) Part II lines. */
export const DEFAULTS: { name: string; scheduleCLine: string; deductiblePercent: number }[] = [
  { name: "Advertising", scheduleCLine: "8", deductiblePercent: 100 },
  { name: "Car and truck", scheduleCLine: "9", deductiblePercent: 100 },
  { name: "Commissions and fees", scheduleCLine: "10", deductiblePercent: 100 },
  { name: "Contract labor", scheduleCLine: "11", deductiblePercent: 100 },
  { name: "Equipment", scheduleCLine: "13", deductiblePercent: 100 },
  { name: "Insurance", scheduleCLine: "15", deductiblePercent: 100 },
  { name: "Legal and professional", scheduleCLine: "17", deductiblePercent: 100 },
  { name: "Office expense", scheduleCLine: "18", deductiblePercent: 100 },
  { name: "Rent or lease", scheduleCLine: "20", deductiblePercent: 100 },
  { name: "Repairs and maintenance", scheduleCLine: "21", deductiblePercent: 100 },
  { name: "Supplies", scheduleCLine: "22", deductiblePercent: 100 },
  { name: "Taxes and licenses", scheduleCLine: "23", deductiblePercent: 100 },
  { name: "Travel", scheduleCLine: "24a", deductiblePercent: 100 },
  { name: "Meals", scheduleCLine: "24b", deductiblePercent: 50 },
  { name: "Utilities", scheduleCLine: "25", deductiblePercent: 100 },
  { name: "Software and subscriptions", scheduleCLine: "27b", deductiblePercent: 100 },
  { name: "Other", scheduleCLine: "27b", deductiblePercent: 100 },
];

export const allCategories = read((ctx) => ctx.db.query("categories").withIndex("by_name").collect());

export const categoriesById = Effect.map(allCategories, (all) => new Map(all.map((c) => [c._id, c])));

/** Matches a category by name, ignoring case. */
export const categoryByName = Effect.fnUntraced(function* (name: string) {
  const all = yield* allCategories;
  const wanted = name.trim().toLowerCase();
  const match = all.find((c) => c.name.toLowerCase() === wanted);
  if (match) return match;
  const names = all.filter((c) => !c.archived).map((c) => c.name).join(", ");
  return yield* refuse(`No category called "${name}". Use one of: ${names}. Or create it first.`);
});

const present = (c: Doc<"categories">) => ({
  id: c._id,
  name: c.name,
  scheduleCLine: c.scheduleCLine ?? null,
  deductiblePercent: c.deductiblePercent,
  archived: c.archived,
});

const find = Effect.fnUntraced(function* (id: Id<"categories">) {
  return (yield* read((ctx) => ctx.db.get(id))) ?? (yield* refuse("That category does not exist."));
});

const parsePercent = (value: number) =>
  value >= 0 && value <= 100 ? Effect.succeed(value) : refuse("deductiblePercent must be between 0 and 100.");

const parseNewName = Effect.fnUntraced(function* (name: string, except?: Id<"categories">) {
  const clean = name.trim();
  if (!clean) return yield* refuse("A category needs a name.");
  // "none" is how list_expenses asks for expenses without a category.
  if (/^(none|uncategorized)$/i.test(clean)) return yield* refuse(`"${clean}" already means no category. Pick another name.`);
  const clash = (yield* allCategories).find((c) => c._id !== except && c.name.toLowerCase() === clean.toLowerCase());
  return clash ? yield* refuse(`There is already a category called "${clash.name}".`) : clean;
});

export const list = ownerQuery({
  args: { includeArchived: v.optional(v.boolean()) },
  handler: function* (args) {
    return (yield* allCategories).filter((c) => args.includeArchived || !c.archived).map(present);
  },
});

export const create = ownerMutation({
  args: { name: v.string(), scheduleCLine: v.optional(v.string()), deductiblePercent: v.optional(v.number()) },
  handler: function* (args) {
    const deductiblePercent = yield* parsePercent(args.deductiblePercent ?? 100);
    const name = yield* parseNewName(args.name);
    const id = yield* write((ctx) =>
      ctx.db.insert("categories", { name, scheduleCLine: args.scheduleCLine, deductiblePercent, archived: false }),
    );
    return present(yield* find(id));
  },
});

export const update = ownerMutation({
  args: {
    id: v.id("categories"),
    name: v.optional(v.string()),
    scheduleCLine: v.optional(v.string()),
    deductiblePercent: v.optional(v.number()),
    archived: v.optional(v.boolean()),
  },
  handler: function* (args) {
    const row = yield* find(args.id);
    const patch: Partial<Doc<"categories">> = {};
    if (args.name !== undefined) patch.name = yield* parseNewName(args.name, row._id);
    if (args.scheduleCLine !== undefined) patch.scheduleCLine = args.scheduleCLine || undefined;
    if (args.deductiblePercent !== undefined) patch.deductiblePercent = yield* parsePercent(args.deductiblePercent);
    if (args.archived !== undefined) patch.archived = args.archived;
    yield* write((ctx) => ctx.db.patch(row._id, patch));
    return present(yield* find(row._id));
  },
});

export const remove = ownerMutation({
  args: { id: v.id("categories") },
  handler: function* (args) {
    const row = yield* find(args.id);
    const used = yield* read((ctx) => ctx.db.query("expenses").withIndex("by_category", (q) => q.eq("categoryId", row._id)).first());
    if (used) return yield* refuse(`"${row.name}" is used by expenses. Archive it instead, or move those expenses first.`);
    yield* write((ctx) => ctx.db.delete(row._id));
    return { deleted: row.name };
  },
});
