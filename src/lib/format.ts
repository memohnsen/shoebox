export const money = (value: number, whole = false) =>
  value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });

export const miles = (value: number) => `${value.toLocaleString("en-US", { maximumFractionDigits: 1 })} mi`;

// Dates are plain days, so read and write them in local time and never through UTC.
export function toDate(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}
export function toDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
export const today = () => toDay(new Date());

export const longDate = (day: string) =>
  toDate(day).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
export const shortDate = (day: string) =>
  toDate(day).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(day.slice(0, 4) !== today().slice(0, 4) && { year: "numeric" }),
  });

/** "12.5" to 12.5. Undefined when it is not an amount. */
export function parseAmount(text: string): number | undefined {
  const clean = text.replace(/[$,\s]/g, "");
  return /^-?(\d+\.?\d*|\.\d+)$/.test(clean) ? Number(clean) : undefined;
}

export function errorText(e: unknown): string {
  if (e && typeof e === "object" && "data" in e && typeof e.data === "string") return e.data;
  return e instanceof Error ? e.message : String(e);
}
