import { Clock, Effect } from "effect";
import { refuse } from "./run";

export const parseDate = (value: string, field = "date") => {
  const parsed = new Date(`${value}T00:00:00Z`);
  const real =
    /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  return real ? Effect.succeed(value) : refuse(`${field} must be a real date written YYYY-MM-DD, got "${value}".`);
};

/** The first and last day to list. A side left out is open. */
export const parseRange = (from?: string, to?: string) =>
  Effect.all({
    from: from ? parseDate(from, "from") : Effect.succeed("0000"),
    to: to ? parseDate(to, "to") : Effect.succeed("9999"),
  });

export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const isoTime = (ms: number) => new Date(ms).toISOString();
export const now = Clock.currentTimeMillis;
