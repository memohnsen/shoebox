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

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "2026-03" to "March", or "March 2025" when it is not this year. */
export function monthName(month: string): string {
  const [y, m] = month.split("-");
  return y === today().slice(0, 4) ? MONTHS[Number(m) - 1] : `${MONTHS[Number(m) - 1]} ${y}`;
}
/** "2026-02" to "2026-02-28". */
export const lastDay = (month: string) => toDay(new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0));

const KEEP = /^(N|S|E|W|NE|NW|SE|SW)$/;
/** The Census writes "100 MAIN ST, DENVER, CO, 80202". Quieten it, leaving states and compass points alone. */
export const calmAddress = (address: string) =>
  address !== address.toUpperCase()
    ? address
    : address
        .split(", ")
        .map((part) =>
          /^[A-Z]{2}$/.test(part) ? part : part.replace(/[A-Z]+/g, (word) => (KEEP.test(word) ? word : word[0] + word.slice(1).toLowerCase())),
        )
        .join(", ");

/** "12.5" to 12.5. Undefined when it is not an amount. */
export function parseAmount(text: string): number | undefined {
  const clean = text.replace(/[$,\s]/g, "");
  return /^-?(\d+\.?\d*|\.\d+)$/.test(clean) ? Number(clean) : undefined;
}

export function errorText(e: unknown): string {
  if (e && typeof e === "object" && "data" in e && typeof e.data === "string") return e.data;
  return e instanceof Error ? e.message : String(e);
}
