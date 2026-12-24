import { Effect, Schedule, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { describeCause, refuse } from "./run";

export type Point = { address: string; lat: number; lng: number };

const METERS_PER_MILE = 1609.344;

const CensusAnswer = Schema.Struct({
  result: Schema.Struct({
    addressMatches: Schema.Array(
      Schema.Struct({ matchedAddress: Schema.String, coordinates: Schema.Struct({ x: Schema.Finite, y: Schema.Finite }) }),
    ),
  }),
});
const OpenStreetMapAnswer = Schema.Array(
  Schema.Struct({ display_name: Schema.String, lat: Schema.FiniteFromString, lon: Schema.FiniteFromString }),
);
const RouteAnswer = Schema.Struct({
  code: Schema.String,
  routes: Schema.optional(Schema.Array(Schema.Struct({ distance: Schema.Finite }))),
});

/** These are free public services, so a busy one gets two more tries and then we say so. */
const getJson = <S extends Schema.Top & { readonly DecodingServices: never }>(url: string, params: Record<string, string>, schema: S) =>
  Effect.gen(function* () {
    const client = (yield* HttpClient.HttpClient).pipe(
      HttpClient.retryTransient({ schedule: Schedule.exponential("300 millis"), times: 2 }),
    );
    // Nominatim and OSRM ask callers to identify the app.
    const response = yield* client.get(url, { urlParams: params, headers: { "User-Agent": "shoebox-expenses/1.0" } });
    return yield* HttpClientResponse.schemaBodyJson(schema)(response);
  }).pipe(Effect.timeout("15 seconds"));

/** US Census: the best free source for exact US street addresses. */
const census = (query: string) =>
  getJson(
    "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress",
    { address: query, benchmark: "Public_AR_Current", format: "json" },
    CensusAnswer,
  ).pipe(
    Effect.map(({ result: { addressMatches: [match] } }): Point | null =>
      match ? { address: match.matchedAddress, lat: match.coordinates.y, lng: match.coordinates.x } : null,
    ),
  );

/** OpenStreetMap: businesses, landmarks and towns. Prefers results near `near`. */
const openStreetMap = (query: string, near?: Point) =>
  getJson(
    "https://nominatim.openstreetmap.org/search",
    {
      q: query,
      format: "jsonv2",
      limit: "1",
      ...(near && { viewbox: [near.lng - 1, near.lat + 1, near.lng + 1, near.lat - 1].join(",") }),
    },
    OpenStreetMapAnswer,
  ).pipe(Effect.map(([match]): Point | null => (match ? { address: match.display_name, lat: match.lat, lng: match.lon } : null)));

export const geocode = Effect.fnUntraced(function* (query: string, near?: Point) {
  const coordinates = query.match(/^\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*$/);
  if (coordinates) return { address: query.trim(), lat: Number(coordinates[1]), lng: Number(coordinates[2]) };
  const isStreetAddress = /^\s*\d+\s+\S+/.test(query);
  const errors: string[] = [];
  for (const source of isStreetAddress ? [census(query), openStreetMap(query, near)] : [openStreetMap(query, near)]) {
    const found = yield* source.pipe(
      Effect.catchCause((cause) => Effect.sync(() => void errors.push(describeCause(cause)))),
    );
    if (found) return found;
  }
  return yield* refuse(
    errors.length > 0
      ? `The map service is not answering (${errors.join("; ")}). Try again, or pass miles yourself.`
      : `Could not find "${query}" on the map. Use a full street address with city and state, "lat,lng", or pass miles yourself.`,
  );
});

/** Driving distance through the points in order, in miles to one decimal. */
export const drivingMiles = Effect.fnUntraced(function* (points: readonly { lat: number; lng: number }[]) {
  const path = points.map((p) => `${p.lng},${p.lat}`).join(";");
  const answer = yield* getJson(`https://router.project-osrm.org/route/v1/driving/${path}`, { overview: "false" }, RouteAnswer).pipe(
    Effect.catchCause((cause) => refuse(`The routing service is not answering (${describeCause(cause)}). Try again, or pass miles yourself.`)),
  );
  const route = answer.code === "Ok" ? answer.routes?.[0] : undefined;
  if (!route) return yield* refuse("No driving route joins those stops. Check the addresses, or pass miles yourself.");
  return Math.round((route.distance / METERS_PER_MILE) * 10) / 10;
});
