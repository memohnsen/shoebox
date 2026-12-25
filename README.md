# Shoebox

Receipts, expenses and mileage for one business owner. An agent does the filing over MCP. The iPhone app is for looking.

| Part | Where |
| --- | --- |
| Database, file storage, MCP server, daily IRS check | `convex/` |
| iPhone app (Expo) | `src/` |
| Mail receiver (Cloudflare Worker) | `email-worker/` |

The app and the MCP server call the same Convex functions. `tests/backend.test.ts` fails if the app gains a function with no MCP tool.

## Connect an agent

The MCP address is `https://<your deployment>.convex.site/mcp`.

- **Claude Code:** make a key, then add the server.
  ```sh
  bunx convex run --prod auth:mintKey '{"name":"Claude Code"}'
  claude mcp add --scope user --transport http shoebox https://<your deployment>.convex.site/mcp --header "Authorization: Bearer <key>"
  ```
- **Claude on the web and phone, and other hosted agents:** add the address as a custom connector and enter the owner passphrase when asked.

## How things work

- **Mileage rates** come from the table on irs.gov, checked daily. Deductions are worked out from the trip date whenever they are read, so a new or mid-year rate corrects past trips by itself. Trips after the last published period use the latest rate and are marked provisional.
- **Distances** use the US Census geocoder and OpenStreetMap (Nominatim and OSRM). Addresses are sent to those services. They are free public servers with no uptime promise; passing `miles` skips them.
- **Forwarded email** becomes a draft expense with status `needs_review`. The agent checks it against the receipt and marks it ready.
- **Receipt links** are long random URLs that work for anyone who has them. CSV export links stop after 24 hours.
- **Deleted** expenses and trips can be restored for 30 days.

## Tests

Everything asynchronous is written with [Effect](https://effect.website). `convex/lib/run.ts` is the only place on the server where Effects are run.

- `bun run test` covers each function on its own.
- `bun run test:sim` runs a deterministic simulation with [tear](https://www.npmjs.com/package/@anomaly/tear). It puts the real Convex functions in a fake world with its own clock, internet and storage, then interleaves requests, crashes them part-way, and lets weeks pass.
  - `receipts.tear.ts`: no receipt is lost, no file is left behind, and no email is filed twice.
  - `books.tear.ts`: totals, mileage and rates add up after conflicting edits.
  - `access.tear.ts`: keys, sign-ins and upload links work once and stop when they should.

  A failure prints a command that replays it exactly. CI uses a new seed on every run, and more runs each night.

The simulation uses an in-memory copy of Convex (`convex-test`), so it does not test Convex itself.

## Run your own

You need free Convex and Expo accounts, and an Apple developer account for the phone app.

```sh
bun install
bunx convex dev --once                               # creates the deployment
bunx convex env set OWNER_PASSPHRASE "<a long passphrase>"
bunx convex run maintenance:seed
```

In `app.json`, replace `owner`, `projectId` and `bundleIdentifier` with yours.

```sh
bun run backend                                      # push Convex changes as you edit
bun run typecheck
node scripts/smoke.mjs <dev site url> <dev key> <dev passphrase>
bunx convex deploy                                   # production
```

### Forwarded email

Put a domain or subdomain on Cloudflare Email Routing, then:

```sh
bunx convex env set EMAIL_SECRET "<random>"
bunx convex env set INBOUND_ADDRESS "<receipts@your domain>"
cd email-worker && bunx wrangler deploy
bunx wrangler secret put ADDRESS                     # and SHOEBOX_URL, EMAIL_SECRET
```

Point a routing rule for that one address at the `shoebox-email` Worker.

## TestFlight

Set `EXPO_PUBLIC_CONVEX_URL` and `EXPO_PUBLIC_CONVEX_SITE_URL` in the EAS `production` environment, then:

```sh
eas build --platform ios --profile production --auto-submit
```

TestFlight builds stop after 90 days. To install straight on your own phone for up to a year instead, register it once and build the `phone` profile:

```sh
eas device:create
eas build --platform ios --profile phone
```
