import { useColorScheme } from "react-native";

// Named after a three-part receipt book: white original, canary and pink copies,
// written in carbon-blue ink.
const light = {
  desk: "#E4E8F1",
  sheet: "#FFFFFF",
  ink: "#1B2A6B",
  faded: "#56608C",
  rule: "#CDD4E6",
  canary: "#FFE45C",
  pink: "#F7B3C5",
  onCopy: "#1B2A6B",
  alert: "#B3123F",
};
const dark: typeof light = {
  desk: "#0E1533",
  sheet: "#1A2350",
  ink: "#E3E8FF",
  faded: "#A3AEDB",
  rule: "#334079",
  canary: "#F2D64B",
  pink: "#EFA0B6",
  onCopy: "#141E4D",
  alert: "#FF8FA8",
};

export type Theme = typeof light;
export const useTheme = (): Theme => (useColorScheme() === "dark" ? dark : light);

export const type = {
  figure: { fontSize: 44, fontWeight: "700", letterSpacing: -1.2, fontVariant: ["tabular-nums"] },
  title: { fontSize: 24, fontWeight: "700", letterSpacing: -0.4 },
  heading: { fontSize: 18, fontWeight: "600" },
  body: { fontSize: 17, lineHeight: 23 },
  small: { fontSize: 14, lineHeight: 19 },
  amount: { fontSize: 17, fontWeight: "600", fontVariant: ["tabular-nums"] },
} as const;

/** From this width up, lists show their detail beside them: iPhone Duo unfolded. */
export const WIDE = 640;
