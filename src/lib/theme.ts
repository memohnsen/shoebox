import { useColorScheme } from "react-native";

// Named after a three-part receipt book: white original, canary and pink copies,
// written in carbon-blue ink. Canary always means "this needs you", pink always means mileage.
const light = {
  desk: "#E4E8F1",
  sheet: "#FFFFFF",
  ink: "#1B2A6B",
  faded: "#56608C",
  rule: "#CDD4E6",
  picked: "#DCE2F5",
  canary: "#FFE45C",
  pink: "#F7B3C5",
  onCopy: "#1B2A6B",
  alert: "#B3123F",
  save: "#1B2A6B",
};
const dark: typeof light = {
  desk: "#0E1533",
  sheet: "#1A2350",
  ink: "#E3E8FF",
  faded: "#A3AEDB",
  rule: "#334079",
  picked: "#2A3673",
  canary: "#F2D64B",
  pink: "#EFA0B6",
  onCopy: "#141E4D",
  alert: "#FF8FA8",
  save: "#4A5FC1",
};

export type Theme = typeof light;
export const useTheme = (): Theme => (useColorScheme() === "dark" ? dark : light);

// Titles and amounts are condensed: a folded iPhone Duo is about as narrow as a receipt.
// Avenir sits high in its line, so the padding brings it level with the system font.
export const type = {
  figure: { fontFamily: "AvenirNextCondensed-Bold", fontSize: 52, lineHeight: 56, paddingTop: 6, fontVariant: ["tabular-nums"] },
  title: { fontFamily: "AvenirNextCondensed-DemiBold", fontSize: 28, lineHeight: 32, paddingTop: 3 },
  heading: { fontFamily: "AvenirNextCondensed-DemiBold", fontSize: 21, lineHeight: 26, paddingTop: 2 },
  body: { fontSize: 17, lineHeight: 23 },
  small: { fontSize: 14, lineHeight: 19 },
  amount: { fontFamily: "AvenirNextCondensed-DemiBold", fontSize: 20, lineHeight: 24, paddingTop: 3, fontVariant: ["tabular-nums"] },
} as const;

/** From this width up, lists show their detail beside them: iPhone Duo unfolded. */
export const WIDE = 640;
