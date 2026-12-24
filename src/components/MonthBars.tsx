import { Pressable, View } from "react-native";
import { money, monthName, today } from "../lib/format";
import { useTheme } from "../lib/theme";
import { T } from "./ui";

const HEIGHT = 104;

/** Spending per month, with the biggest one named. Tap a month to see what was in it. */
export function MonthBars({ year, months, onPress }: { year: number; months: { month: string; spent: number }[]; onPress: (month: string) => void }) {
  const theme = useTheme();
  const bars = Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, "0")}`;
    return { month, spent: months.find((m) => m.month === month)?.spent ?? 0 };
  });
  const max = Math.max(...bars.map((b) => b.spent), 1);
  const peak = bars.findIndex((b) => b.spent === max);
  const now = today().slice(0, 7);
  return (
    <View style={{ flexDirection: "row", gap: 3 }}>
      {bars.map(({ month, spent }, i) => (
        <Pressable
          key={month}
          accessibilityRole="button"
          accessibilityLabel={`${monthName(month)}, ${money(spent)}`}
          disabled={spent <= 0}
          onPress={() => onPress(month)}
          style={({ pressed }) => ({ flex: 1, alignItems: "center", gap: 4, opacity: pressed ? 0.5 : 1 })}
        >
          <View style={{ height: HEIGHT + 24, width: "100%", justifyContent: "flex-end" }}>
            {i === peak && (
              // Wider than its bar, so it hangs over the neighbours and is kept inside at the ends.
              <View style={{ width: 80, alignSelf: i > 9 ? "flex-end" : i < 2 ? "flex-start" : "center", alignItems: i > 9 ? "flex-end" : i < 2 ? "flex-start" : "center" }}>
                <T kind="amount" numberOfLines={1}>
                  {money(spent, true)}
                </T>
              </View>
            )}
            <View
              style={{
                height: spent > 0 ? Math.max(4, (spent / max) * HEIGHT) : 2,
                backgroundColor: spent > 0 ? theme.ink : theme.rule,
                borderTopLeftRadius: spent > 0 ? 3 : 0,
                borderTopRightRadius: spent > 0 ? 3 : 0,
              }}
            />
          </View>
          <T kind="small" tone={month === now ? "ink" : "faded"} style={month === now && { fontWeight: "700" }}>
            {monthName(month)[0]}
          </T>
        </Pressable>
      ))}
    </View>
  );
}
