/** A rough first draft of a forwarded email. The agent corrects it against the receipt. */
export function guessFromEmail(email: { from: string; subject: string; text: string; receivedOn: string }) {
  const forwarded = email.text.match(/^[>\s*]*From:[*\s]*(.+)$/im)?.[1] ?? email.from;
  const displayName = forwarded.match(/^\s*"?([^"<]+?)"?\s*</)?.[1];
  const domain = forwarded.match(/@([\w.-]+)/)?.[1]?.split(".").slice(-2, -1)[0];
  const merchant = displayName?.trim() || (domain ? domain[0].toUpperCase() + domain.slice(1) : "") || "Unknown merchant";

  const amounts = [
    ...email.text.matchAll(/\b(?:grand total|order total|amount paid|total(?: paid| charged| due)?|amount)\b[^\d$\n]{0,20}(?:\n\s*)?(?:US)?\$\s?(\d[\d,]*\.\d{2})/gi),
  ].map((m) => Number(m[1].replace(/,/g, "")));
  // "Date: Fri, Dec 18, 2026 at 3:04 PM" in the forwarded header.
  const sent = email.text.match(/^[>\s*]*(?:Date|Sent):[*\s]*(.+)$/im)?.[1].replace(/\s+at\s.*$/, "");
  const sentAt = sent ? new Date(`${sent} UTC`) : null;
  return {
    merchant: merchant.slice(0, 120),
    date: sentAt && !Number.isNaN(sentAt.getTime()) ? sentAt.toISOString().slice(0, 10) : email.receivedOn,
    total: amounts.length > 0 ? Math.max(...amounts) : undefined,
    notes: email.subject.replace(/^\s*((fwd?|re)\s*:\s*)+/i, "").slice(0, 300) || undefined,
  };
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#36;/g, "$")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}
