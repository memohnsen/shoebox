const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

/** Trusts the bytes over whatever type the sender claimed. */
export function detectType(bytes: Uint8Array, claimed: string): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && ascii(bytes, 1, 4) === "PNG") return "image/png";
  if (ascii(bytes, 0, 4) === "GIF8") return "image/gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp";
  if (ascii(bytes, 0, 5) === "%PDF-") return "application/pdf";
  if (ascii(bytes, 4, 8) === "ftyp" && /^(hei|hev|mif1|msf1)/.test(ascii(bytes, 8, 12))) return "image/heic";
  const type = claimed.split(";")[0].trim().toLowerCase();
  if (type === "text/html" || type === "text/plain") return type;
  return null;
}

/** Image types the Claude API and MCP clients can display. */
export const VIEWABLE_IMAGES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
export type ViewableImage = (typeof VIEWABLE_IMAGES)[number];
export const isViewableImage = (type: string): type is ViewableImage =>
  (VIEWABLE_IMAGES as readonly string[]).includes(type);

export const MAX_FILE_BYTES = 19 * 1024 * 1024;
