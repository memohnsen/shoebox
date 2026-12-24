import { Effect } from "effect";
import { refuse } from "./run";

export const toCents = (dollars: number, field: string) =>
  Number.isFinite(dollars) && Math.abs(dollars) <= 10_000_000
    ? Effect.succeed(Math.round(dollars * 100))
    : refuse(`${field} is not a usable amount.`);

/** An amount that may be missing, or null to clear it. */
export const optionalCents = (dollars: number | null | undefined, field: string) =>
  dollars === undefined || dollars === null ? Effect.succeed(undefined) : toCents(dollars, field);

export const toDollars = (cents: number) => cents / 100;
