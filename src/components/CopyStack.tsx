import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useTheme } from "../lib/theme";
import { Icon, T } from "./ui";

type Copy = { label: string; value?: string; onPress: () => void };
const STEP = 8;

function Strip({ copy }: { copy?: Copy }) {
  const theme = useTheme();
  if (!copy) return <View style={{ height: 14 }} />;
  return (
    <Pressable
      onPress={copy.onPress}
      accessibilityRole="button"
      accessibilityLabel={copy.value ? `${copy.label}, ${copy.value}` : copy.label}
      style={({ pressed }) => ({
        minHeight: 48,
        paddingHorizontal: 16,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <T kind="heading" tone="onCopy" style={{ flexShrink: 1 }}>
        {copy.label}
      </T>
      {copy.value ? (
        <T kind="amount" tone="onCopy">
          {copy.value}
        </T>
      ) : (
        <Icon name="chevron.right" color={theme.onCopy} size={16} />
      )}
    </Pressable>
  );
}

/** A three-part receipt. The canary and pink copies stick out above the white original they lie behind. */
export function CopyStack({ children, canary, pink }: { children: ReactNode; canary?: Copy; pink?: Copy }) {
  const theme = useTheme();
  const forward = { marginLeft: -STEP, marginRight: STEP, marginBottom: -STEP, borderRadius: 6 };
  return (
    <View style={{ marginLeft: STEP * 2, marginBottom: STEP * 2, borderRadius: 6, backgroundColor: theme.pink }}>
      <Strip copy={pink} />
      <View style={[forward, { backgroundColor: theme.canary }]}>
        <Strip copy={canary} />
        <View style={[forward, { backgroundColor: theme.sheet }]}>{children}</View>
      </View>
    </View>
  );
}
