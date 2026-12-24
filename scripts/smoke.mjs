// End-to-end check against a dev deployment:
//   node scripts/smoke.mjs <site url> <mcp key> <passphrase>
// Adds a few "Smoke test" records and leaves them there, so do not point it at production.
import { Effect } from "effect";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";
import { connect, jsonOf, main, request, step, textOf } from "./client.mjs";

const [site, key, passphrase] = process.argv.slice(2);

// A 1x1 PNG with a random colour, so reruns do not hit the same-file check.
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}
const png = Buffer.concat([
  Buffer.from("89504e470d0a1a0a", "hex"),
  chunk("IHDR", Buffer.from("00000001000000010802000000", "hex")),
  chunk("IDAT", deflateSync(Buffer.from([0, ...randomBytes(3)]))),
  chunk("IEND", Buffer.alloc(0)),
]);

await main(Effect.gen(function* () {
  const { call, raw, tools: listTools } = yield* connect(site, key);
  const tools = yield* listTools;
  yield* step("tools/list", `${tools.length} tools`);

  const denied = yield* request(`${site}/mcp`, { method: "POST", body: "{}" });
  assert.equal(denied.status, 401);
  assert.match(denied.headers.get("www-authenticate"), /resource_metadata/);
  yield* step("no key gets 401");

  const link = yield* call("create_upload_link");
  const upload = Effect.flatMap(request(`${link.url}&name=smoke.png`, { method: "POST", body: png }), jsonOf);
  const file = yield* upload;
  assert.equal(file.contentType, "image/png");
  assert.deepEqual(yield* upload, { ...file, alreadyStored: true });
  const junk = { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: "MZ junk" };
  assert.equal((yield* request(`${link.url}&name=x`, junk)).status, 400);
  assert.equal((yield* request(`${site}/upload?ticket=up_fake`, { method: "POST", body: png })).status, 401);
  yield* step("upload link");

  const [expense] = yield* call("create_expenses", {
    expenses: [{ merchant: "Smoke test cafe", date: "2026-12-01", total: 18.42, category: "Meals", fileIds: [file.fileId] }],
  });
  const image = yield* raw("get_receipt_file", { id: file.fileId });
  assert.equal(image.content[1].type, "image");
  const badDate = yield* raw("update_expense", { id: expense.id, date: "12/01/2026" });
  assert.equal(badDate.isError, true);
  assert.match(badDate.content[0].text, /YYYY-MM-DD/);
  assert.equal((yield* raw("get_expense", { id: "nonsense" })).isError, true);
  yield* step("expense with receipt", `sample error: ${badDate.content[0].text}`);

  const placeName = `Smoke ${Date.now()}`;
  yield* call("create_place", { name: placeName, address: "1600 Pennsylvania Ave NW, Washington, DC" });
  const trip = yield* call("log_trip", {
    date: "2026-06-30",
    purpose: "Smoke test",
    stops: [placeName.toLowerCase(), "Lincoln Memorial, Washington DC"],
    roundTrip: true,
  });
  assert.ok(trip.miles > 2 && trip.miles < 12, `${trip.miles} miles`);
  assert.equal(trip.irsCentsPerMile, 72.5);
  const july = yield* call("update_trip", { id: trip.id, date: "2026-07-01", roundTrip: false });
  assert.equal(july.irsCentsPerMile, 76);
  assert.ok(july.miles < trip.miles);
  yield* step("trip measured", `${trip.miles} mi round trip $${trip.deduction}, then ${july.miles} mi one way in July $${july.deduction}`);

  const summary = yield* call("get_summary", { from: "2026-01-01", to: "2026-12-31" });
  assert.ok(summary.spent >= 18.42);
  const exported = yield* call("export_csv", { kind: "expenses", from: "2026-12-01", to: "2026-12-01" });
  assert.match(exported.csv, /Smoke test cafe,18.42/);
  assert.equal(yield* textOf(yield* request(exported.url)), exported.csv);
  yield* step("summary and csv");

  const redirect = "http://localhost:9999/cb";
  const registration = yield* request(`${site}/oauth/register`, {
    method: "POST",
    body: JSON.stringify({ client_name: "Smoke & test", redirect_uris: [redirect] }),
  });
  const { client_id } = yield* jsonOf(registration);
  const verifier = randomBytes(32).toString("base64url");
  const params = {
    client_id,
    redirect_uri: redirect,
    response_type: "code",
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    state: "s&1",
  };
  const form = yield* textOf(yield* request(`${site}/oauth/authorize?${new URLSearchParams(params)}`));
  assert.ok(form.includes("Smoke &#38; test"));
  const approve = (attempt) =>
    request(`${site}/oauth/authorize`, {
      method: "POST",
      redirect: "manual",
      body: new URLSearchParams({ ...params, passphrase: attempt }),
    });
  assert.equal((yield* approve("wrong")).status, 401);
  const location = new URL((yield* approve(passphrase)).headers.get("location"));
  assert.equal(location.searchParams.get("state"), "s&1");
  const exchange = yield* request(`${site}/oauth/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: location.searchParams.get("code"),
      client_id,
      redirect_uri: redirect,
      code_verifier: verifier,
    }),
  });
  const { access_token } = yield* jsonOf(exchange);
  const viaOauth = yield* connect(site, access_token);
  assert.equal((yield* viaOauth.tools).length, tools.length);
  yield* step("oauth sign-in reaches the same tools");
}));
