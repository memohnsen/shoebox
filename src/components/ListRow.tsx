import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useTheme } from "../lib/theme";
import { T } from "./ui";

export function ListRow({
  title,
  detail,
  amount,
  flag,
  selected,
  onPress,
}: {
  title: string;
  detail: string;
  amount: string;
  /** Marks a row that needs a look, in the canary of the review copy. */
  flag?: ReactNode;
  selected?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderRadius: 6,
        backgroundColor: theme.sheet,
        borderWidth: 2,
        borderColor: selected ? theme.ink : theme.sheet,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <T numberOfLines={1} style={{ fontWeight: "600" }}>
          {title}
        </T>
        <T kind="small" tone="faded" numberOfLines={1}>
          {detail}
        </T>
        {flag && (
          <View style={{ alignSelf: "flex-start", backgroundColor: theme.canary, borderRadius: 4, paddingHorizontal: 8, paddingVertical: 2, marginTop: 4 }}>
            <T kind="small" tone="onCopy" numberOfLines={1}>
              {flag}
            </T>
          </View>
        )}
      </View>
      <T kind="amount">{amount}</T>
    </Pressable>
  );
}
