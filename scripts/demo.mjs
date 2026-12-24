// Fills a dev deployment with made-up records for looking at the app:
//   node scripts/demo.mjs <site url> <mcp key> <receipt image>
import { Effect } from "effect";
import { readFile } from "node:fs/promises";
import { connect, jsonOf, main, request } from "./client.mjs";

const [site, key, image] = process.argv.slice(2);

const regular = [["Figma", 45, "Software and subscriptions"], ["Verizon", 89.99, "Utilities"], ["Staples", 63.2, "Office expense"], ["Google Ads", 412.5, "Advertising"], ["Uber", 27.4, "Travel"]];
const day = (month, date) => `2026-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
const months = Array.from({ length: 12 }, (_, i) => i + 1).flatMap((m) =>
  regular
    .map(([merchant, base, category], i) => ({
      merchant,
      category,
      date: day(m, 3 + i * 4),
      total: Math.round(base * (1 + ((m * 7 + i * 3) % 9) / 12) * 100) / 100,
      paymentMethod: "Visa 4242",
    }))
    .filter((_, i) => (m * (i + 2)) % 5 !== 0),
);

await main(Effect.gen(function* () {
  const { call } = yield* connect(site, key);
  const { url } = yield* call("create_upload_link");
  const body = yield* Effect.promise(() => readFile(image));
  const { fileId } = yield* jsonOf(yield* request(`${url}&name=blue-heron.jpg`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body }));
  yield* call("create_expenses", {
    expenses: [
      { merchant: "Blue Heron Cafe", date: "2026-12-18", total: 48.55, tax: 2.95, tip: 7.6, category: "Meals", paymentMethod: "Visa 4242", notes: "Lunch with a client", fileIds: [fileId] },
      { merchant: "Hetzner Online", date: "2026-12-12", category: "Software and subscriptions", originalCurrency: "EUR", originalTotal: 31.9, status: "needs_review", reviewReason: "Charged in EUR. Add the US dollar amount from your card statement." },
      { merchant: "Delta Air Lines", date: "2026-09-14", total: 486.2, category: "Travel", notes: "Conference flight" },
      ...months,
    ],
  });
  const places = yield* call("list_places");
  if (!places.some((p) => p.name === "Studio")) yield* call("create_place", { name: "Studio", address: "1437 Bannock St, Denver, CO" });
  yield* Effect.forEach(
    [
      { date: "2026-12-17", purpose: "Client meeting in Boulder", stops: ["Studio", "1777 Broadway, Boulder, CO"], roundTrip: true, vehicle: "Civic" },
      { date: "2026-05-06", purpose: "Equipment pickup", stops: ["Studio", "Golden, CO", "Morrison, CO"], roundTrip: true },
      { date: "2027-01-04", purpose: "Bank and post office", stops: ["Studio", "Lakewood, CO"], roundTrip: true },
    ],
    (trip) => call("log_trip", trip),
  );
  console.log(yield* call("get_summary", { from: "2026-01-01", to: "2026-12-31" }));
}));
