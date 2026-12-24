import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useTheme } from "../lib/theme";
import { T } from "./ui";

type Copy = { label: string; value: string; onPress: () => void };

function Strip({ copy, color, depth }: { copy?: Copy; color: string; depth: number }) {
  return (
    <Pressable
      disabled={!copy}
      onPress={copy?.onPress}
      accessibilityRole={copy ? "button" : undefined}
      accessibilityLabel={copy && `${copy.label}, ${copy.value}`}
      style={({ pressed }) => ({
        marginLeft: depth * 8,
        marginRight: -depth * 8,
        marginTop: -6,
        paddingTop: copy ? 18 : 14,
        paddingBottom: copy ? 12 : 0,
        paddingHorizontal: 20,
        backgroundColor: color,
        borderBottomLeftRadius: 6,
        borderBottomRightRadius: 6,
        borderTopRightRadius: 6,
        zIndex: -depth,
        flexDirection: "row",
        justifyContent: "space-between",
        gap: 12,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      {copy && (
        <>
          <T tone="onCopy" style={{ flexShrink: 1 }}>
            {copy.label}
          </T>
          <T kind="amount" tone="onCopy">
            {copy.value}
          </T>
        </>
      )}
    </Pressable>
  );
}

/** A three-part receipt: the white original over its canary and pink copies. */
export function CopyStack({ children, canary, pink }: { children: ReactNode; canary?: Copy; pink?: Copy }) {
  const theme = useTheme();
  return (
    <View style={{ marginRight: 16, zIndex: 0 }}>
      <View style={{ backgroundColor: theme.sheet, borderRadius: 6 }}>{children}</View>
      <Strip copy={canary} color={theme.canary} depth={1} />
      <Strip copy={pink} color={theme.pink} depth={2} />
    </View>
  );
}
