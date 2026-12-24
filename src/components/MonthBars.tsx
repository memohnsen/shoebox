import { useState } from "react";
import { Pressable, View } from "react-native";
import { money } from "../lib/format";
import { useTheme } from "../lib/theme";
import { T } from "./ui";

const NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const HEIGHT = 96;

/** Spending per month. Tap a month to read its amount. */
export function MonthBars({ year, months }: { year: number; months: { month: string; spent: number }[] }) {
  const theme = useTheme();
  const [picked, setPicked] = useState<number | null>(null);
  const values = NAMES.map((_, i) => months.find((m) => m.month === `${year}-${String(i + 1).padStart(2, "0")}`)?.spent ?? 0);
  const max = Math.max(...values, 1);
  return (
    <View style={{ gap: 8 }}>
      <T kind="small" tone="faded">
        {picked === null ? "Tap a month for its total" : `${NAMES[picked]}: ${money(values[picked])}`}
      </T>
      <View style={{ flexDirection: "row", gap: 2 }}>
        {values.map((value, i) => (
          <Pressable
            key={NAMES[i]}
            accessibilityRole="button"
            accessibilityLabel={`${NAMES[i]}, ${money(value)}`}
            accessibilityState={{ selected: picked === i }}
            onPress={() => setPicked(picked === i ? null : i)}
            style={{ flex: 1, alignItems: "center", gap: 4 }}
          >
            <View style={{ height: HEIGHT, width: "100%", maxWidth: 24, justifyContent: "flex-end" }}>
              <View
                style={{
                  height: value > 0 ? Math.max(4, (value / max) * HEIGHT) : 1,
                  backgroundColor: value > 0 ? theme.ink : theme.rule,
                  borderTopLeftRadius: 4,
                  borderTopRightRadius: 4,
                  opacity: picked === null || picked === i ? 1 : 0.35,
                }}
              />
            </View>
            <T kind="small" tone={picked === i ? "ink" : "faded"} style={{ fontSize: 12 }}>
              {NAMES[i][0]}
            </T>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
