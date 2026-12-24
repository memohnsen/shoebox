import { Effect } from "effect";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { categoriesById } from "./categories";
import { loadFiles } from "./files";
import { now, parseDate } from "./lib/dates";
import { toDollars } from "./lib/money";
import { act, type Act, type Db, ownerAction, ownerQuery, privateMutation, privateQuery, read, refuse, type Steps, type Tx, write } from "./lib/run";
import { allRates } from "./rates";
import { tripDeduction } from "./trips";

const EXPORT_TTL_MS = 24 * 60 * 60 * 1000;

const inRange = Effect.fnUntraced(function* (from: string, to: string) {
  yield* parseDate(from, "from");
  yield* parseDate(to, "to");
  if (from > to) return yield* refuse("from must not be after to.");
  const expenses = yield* read((ctx) => ctx.db.query("expenses").withIndex("by_date", (q) => q.gte("date", from).lte("date", to)).collect());
  const trips = yield* read((ctx) => ctx.db.query("trips").withIndex("by_date", (q) => q.gte("date", from).lte("date", to)).collect());
  return {
    expenses: expenses.filter((e) => e.deletedAt === undefined),
    trips: trips.filter((t) => t.deletedAt === undefined),
  };
});

export const summary = ownerQuery({
  args: { from: v.string(), to: v.string() },
  handler: function* (args) {
    const { expenses, trips } = yield* inRange(args.from, args.to);
    const categories = yield* categoriesById;
    const rates = yield* allRates;

    const byCategory = new Map<string, { scheduleCLine: string | null; count: number; cents: number; deductible: number }>();
    const byMonth = new Map<string, { spent: number; miles: number; mileage: number }>();
    const month = (date: string) => {
      const key = date.slice(0, 7);
      if (!byMonth.has(key)) byMonth.set(key, { spent: 0, miles: 0, mileage: 0 });
      return byMonth.get(key)!;
    };
    let spent = 0;
    let deductible = 0;
    for (const e of expenses) {
      const cents = e.totalCents ?? 0;
      const category = e.categoryId ? categories.get(e.categoryId) : undefined;
      const name = category?.name ?? "Uncategorized";
      const row = byCategory.get(name) ?? { scheduleCLine: category?.scheduleCLine ?? null, count: 0, cents: 0, deductible: 0 };
      // Uncategorized spending is not counted as deductible until it is sorted.
      const share = Math.round((cents * (category?.deductiblePercent ?? 0)) / 100);
      row.count++;
      row.cents += cents;
      row.deductible += share;
      byCategory.set(name, row);
      spent += cents;
      deductible += share;
      month(e.date).spent += cents;
    }

    const byKind = new Map<string, { trips: number; miles: number; cents: number }>();
    let mileage = 0;
    let miles = 0;
    let provisionalTrips = 0;
    for (const t of trips) {
      const d = tripDeduction(t, rates);
      const row = byKind.get(t.kind) ?? { trips: 0, miles: 0, cents: 0 };
      row.trips++;
      row.miles += t.miles;
      row.cents += d.cents;
      byKind.set(t.kind, row);
      mileage += d.cents;
      miles += t.miles;
      if (d.provisional) provisionalTrips++;
      const m = month(t.date);
      m.miles += t.miles;
      m.mileage += d.cents;
    }
    const tenths = (n: number) => Math.round(n * 10) / 10;
    const businessMileage = byKind.get("business")?.cents ?? 0;

    return {
      from: args.from,
      to: args.to,
      spent: toDollars(spent),
      expenseCount: expenses.length,
      needsReview: expenses.filter((e) => e.status === "needs_review").length,
      withoutReceipt: expenses.filter((e) => e.fileIds.length === 0).length,
      // The IRS asks for a receipt on expenses of $75 or more, and on all lodging.
      withoutReceipt75OrMore: expenses.filter((e) => e.fileIds.length === 0 && (e.totalCents ?? 0) >= 7500).length,
      miles: tenths(miles),
      tripCount: trips.length,
      mileageDeduction: toDollars(mileage),
      tripsOnProvisionalRate: provisionalTrips,
      deductibleExpenses: toDollars(deductible),
      estimatedBusinessDeductions: toDollars(deductible + businessMileage),
      byCategory: [...byCategory]
        .map(([category, r]) => ({
          category,
          scheduleCLine: r.scheduleCLine,
          count: r.count,
          spent: toDollars(r.cents),
          deductible: toDollars(r.deductible),
        }))
        .sort((a, b) => b.spent - a.spent),
      byMonth: [...byMonth]
        .map(([m, r]) => ({ month: m, spent: toDollars(r.spent), miles: tenths(r.miles), mileageDeduction: toDollars(r.mileage) }))
        .sort((a, b) => a.month.localeCompare(b.month)),
      mileageByKind: [...byKind].map(([kind, r]) => ({ kind, trips: r.trips, miles: tenths(r.miles), deduction: toDollars(r.cents) })),
    };
  },
});

export function csv(rows: (string | number | null | undefined)[][]): string {
  const cell = (value: string | number | null | undefined) => {
    if (typeof value === "number") return String(value);
    let text = value ?? "";
    // Merchant names come from emails, so stop spreadsheets running them as formulas.
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

const exportKind = v.union(v.literal("expenses"), v.literal("mileage"));
type Rows = (string | number | null)[][];
const dollars = (cents?: number) => (cents === undefined ? null : toDollars(cents));

export const rowsForExport = privateQuery({
  args: { kind: exportKind, from: v.string(), to: v.string() },
  handler: function* (args): Steps<Rows, Db> {
    const { expenses, trips } = yield* inRange(args.from, args.to);
    if (args.kind === "expenses") {
      const categories = yield* categoriesById;
      const rows: Rows = [
        ["Date", "Merchant", "Total", "Tax", "Tip", "Category", "Schedule C line", "Deductible %", "Payment method", "Notes", "Tags", "Status", "Receipts"],
      ];
      for (const e of expenses) {
        const c = e.categoryId ? categories.get(e.categoryId) : undefined;
        const urls = yield* Effect.forEach(yield* loadFiles(e.fileIds), (f) => read((ctx) => ctx.storage.getUrl(f.storageId)));
        rows.push([
          e.date, e.merchant, dollars(e.totalCents), dollars(e.taxCents), dollars(e.tipCents),
          c?.name ?? "Uncategorized", c?.scheduleCLine ?? null, c?.deductiblePercent ?? null,
          e.paymentMethod ?? null, e.notes ?? null, e.tags.join("; "),
          e.status === "ready" ? "Ready" : "Needs review", urls.filter(Boolean).join(" "),
        ]);
      }
      return rows;
    }
    const rates = yield* allRates;
    const rows: Rows = [
      ["Date", "Purpose", "Kind", "Stops", "Round trip", "Miles", "IRS cents per mile", "Deduction", "Rate status", "Vehicle", "Notes"],
    ];
    for (const t of trips) {
      const d = tripDeduction(t, rates);
      rows.push([
        t.date, t.purpose, t.kind, t.stops.map((s) => s.label ? `${s.label} (${s.address})` : s.address).join(" > "),
        t.roundTrip ? "Yes" : "No", t.miles, d.centsPerMile, toDollars(d.cents),
        d.provisional ? "Waiting for IRS rate" : "Published", t.vehicle ?? null, t.notes ?? null,
      ]);
    }
    return rows;
  },
});

type Export = { rows: number; url: string | null; urlExpiresInHours: number; csv: string };

export const exportCsv = ownerAction({
  args: { kind: exportKind, from: v.string(), to: v.string() },
  handler: function* (args): Steps<Export, Act> {
    const rows: Rows = yield* act((ctx) => ctx.runQuery(internal.reports.rowsForExport, args));
    const text = csv(rows);
    const storageId: Id<"_storage"> = yield* act((ctx) => ctx.storage.store(new Blob([text], { type: "text/csv" })));
    yield* act((ctx) => ctx.runMutation(internal.reports.shareExport, { storageId }));
    return { rows: rows.length - 1, url: yield* act((ctx) => ctx.storage.getUrl(storageId)), urlExpiresInHours: 24, csv: text };
  },
});

export const shareExport = privateMutation({
  args: { storageId: v.id("_storage") },
  handler: function* (args): Steps<void, Db | Tx> {
    const expiresAt = (yield* now) + EXPORT_TTL_MS;
    yield* write((ctx) => ctx.db.insert("exports", { storageId: args.storageId, expiresAt }));
    yield* write((ctx) => ctx.scheduler.runAt(expiresAt, internal.reports.expireExports, {}));
  },
});

export const expireExports = privateMutation({
  args: {},
  handler: function* () {
    const at = yield* now;
    const expired = yield* read((ctx) => ctx.db.query("exports").withIndex("by_expiresAt", (q) => q.lte("expiresAt", at)).take(100));
    for (const row of expired) {
      yield* write((ctx) => ctx.storage.delete(row.storageId));
      yield* write((ctx) => ctx.db.delete(row._id));
    }
  },
});
