// Checks email filing against a dev deployment, delivering a message the way the Cloudflare Worker does:
//   node scripts/smoke-email.mjs <site url> <mcp key> <email secret>
// Leaves one "Acme Hosting" expense behind, so do not point it at production.
import { Effect, Schedule } from "effect";
import assert from "node:assert/strict";
import { connect, main, request, step } from "./client.mjs";

const [site, key, emailSecret] = process.argv.slice(2);

const amount = (100 + Math.random() * 900).toFixed(2);
const stream = `BT /F1 18 Tf 50 700 Td (Acme Hosting invoice) Tj 0 -30 Td (Total: $${amount}) Tj ET`;
const pdf = [
  "%PDF-1.4",
  "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj",
  "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj",
  "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj",
  `4 0 obj<</Length ${stream.length}>>stream`,
  stream,
  "endstream endobj",
  "5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj",
  "trailer<</Root 1 0 R>>",
  "%%EOF",
].join("\n");

const id = Date.now();
const mail = [
  `Message-ID: <${id}@smoke>`,
  "From: Owner <owner@example.com>",
  "To: receipts@example.com",
  `Subject: Fwd: Invoice ${id}`,
  "MIME-Version: 1.0",
  'Content-Type: multipart/mixed; boundary="part"',
  "",
  "--part",
  "Content-Type: text/plain",
  "",
  "---------- Forwarded message ---------",
  "From: Acme Hosting <billing@acme.example>",
  "Date: Fri, Dec 18, 2026 at 3:04 PM",
  "",
  "Your invoice is attached.",
  "--part",
  'Content-Type: application/pdf; name="invoice.pdf"',
  "Content-Transfer-Encoding: base64",
  'Content-Disposition: attachment; filename="invoice.pdf"',
  "",
  Buffer.from(pdf).toString("base64"),
  "--part--",
].join("\r\n");

const deliver = (secret) =>
  Effect.map(request(`${site}/email`, { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: mail }), (r) => r.status);

await main(Effect.gen(function* () {
  const { call } = yield* connect(site, key);
  assert.equal(yield* deliver("wrong"), 401);
  assert.equal(yield* deliver(emailSecret), 200);
  assert.equal(yield* deliver(emailSecret), 200); // Mail servers repeat themselves.

  const find = Effect.map(call("list_emails", { limit: 5 }), ({ emails }) => emails.filter((e) => e.subject.endsWith(String(id))));
  const [email, ...copies] = yield* find.pipe(
    Effect.repeat({ schedule: Schedule.spaced("1 second"), times: 30, until: ([e]) => e !== undefined && e.status !== "processing" }),
  );
  assert.equal(email.status, "filed", email.detail);
  assert.equal(copies.length, 0);
  const { expenseIds } = yield* call("get_email", { id: email.id });
  assert.equal(expenseIds.length, 1);
  const expense = yield* call("get_expense", { id: expenseIds[0] });
  assert.deepEqual(
    [expense.merchant, expense.date, expense.total, expense.status],
    ["Acme Hosting", "2026-12-18", Number(amount), "needs_review"],
  );
  const receipt = yield* call("get_receipt_file", { id: expense.receipts[0].id });
  assert.match(receipt.text, /Acme Hosting invoice/);
  yield* step("forwarded email", `filed once as ${expense.merchant} $${amount}, PDF text readable`);
}));
