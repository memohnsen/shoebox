import * as Effect from "effect/Effect";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { type ReactNode, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  type StyleProp,
  Text,
  TextInput,
  type TextInputProps,
  type TextStyle,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { type, useTheme, WIDE } from "../lib/theme";
import { start, type Task } from "../lib/effect";

export function T({
  kind = "body",
  tone = "ink",
  style,
  ...rest
}: {
  kind?: keyof typeof type;
  tone?: "ink" | "faded" | "onCopy" | "alert";
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  selectable?: boolean;
  adjustsFontSizeToFit?: boolean;
  accessibilityRole?: "header" | "alert";
  children: ReactNode;
}) {
  const theme = useTheme();
  return <Text {...rest} style={[type[kind], { color: theme[tone] }, style]} />;
}

export const Icon = ({ name, color, size = 20 }: { name: SymbolViewProps["name"]; color: string; size?: number }) => (
  <SymbolView name={name} tintColor={color} size={size} />
);

/** Side padding that clears the iPhone Duo's vertical status bar. */
export function useGutters(edges: "both" | "left" | "right" = "both") {
  const insets = useSafeAreaInsets();
  return {
    paddingLeft: 16 + (edges === "right" ? 0 : insets.left),
    paddingRight: 16 + (edges === "left" ? 0 : insets.right),
  };
}

/** Unfolded, a form is a centred sheet that the status bar does not reach, so it measures its own insets. */
export const FormSheet = ({ children }: { children: ReactNode }) => <SafeAreaProvider>{children}</SafeAreaProvider>;

export const useWide = () => useWindowDimensions().width >= WIDE;

export function Sheet({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const theme = useTheme();
  return <View style={[{ backgroundColor: theme.sheet, borderRadius: 6, overflow: "hidden" }, style]}>{children}</View>;
}

export function Rule() {
  const theme = useTheme();
  return <View style={{ height: 1, backgroundColor: theme.rule, marginLeft: 16 }} />;
}

/** One line of a sheet: what it is on the left, its value on the right. */
export function Line({
  label,
  value,
  onPress,
  icon,
}: {
  label: string;
  value?: ReactNode;
  onPress?: () => void;
  icon?: SymbolViewProps["name"];
}) {
  const theme = useTheme();
  return (
    <Pressable
      disabled={!onPress}
      onPress={onPress}
      accessibilityRole={onPress ? "button" : undefined}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 16,
        paddingHorizontal: 16,
        paddingVertical: 12,
        minHeight: 48,
        opacity: pressed ? 0.55 : 1,
      })}
    >
      <T tone={value === undefined ? "ink" : "faded"} style={{ flexShrink: 0, maxWidth: "50%" }}>
        {label}
      </T>
      <View style={{ flex: 1, alignItems: "flex-end" }}>
        {typeof value === "string" ? (
          <T selectable={!onPress} style={{ textAlign: "right" }}>
            {value}
          </T>
        ) : (
          value
        )}
      </View>
      {icon && <Icon name={icon} color={theme.faded} size={18} />}
    </Pressable>
  );
}

export function Button({
  label,
  onPress,
  quiet,
  danger,
  icon,
}: {
  label: string;
  onPress: () => Task | void;
  quiet?: boolean;
  danger?: boolean;
  icon?: SymbolViewProps["name"];
}) {
  const theme = useTheme();
  const [busy, setBusy] = useState(false);
  const color = danger ? theme.alert : quiet ? theme.ink : theme.sheet;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy }}
      disabled={busy}
      onPress={() => {
        const task = onPress();
        if (!task) return;
        setBusy(true);
        start(Effect.ensuring(task, Effect.sync(() => setBusy(false))));
      }}
      style={({ pressed }) => ({
        minHeight: 50,
        paddingHorizontal: 20,
        borderRadius: 25,
        flexDirection: "row",
        gap: 8,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: quiet || danger ? "transparent" : theme.ink,
        borderWidth: quiet || danger ? 1.5 : 0,
        borderColor: danger ? theme.alert : theme.ink,
        opacity: pressed || busy ? 0.6 : 1,
      })}
    >
      {busy ? <ActivityIndicator color={color} /> : icon && <Icon name={icon} color={color} />}
      <Text style={[type.body, { fontWeight: "600", color }]}>{label}</Text>
    </Pressable>
  );
}

export function Field({ label, style, ...input }: { label: string } & TextInputProps) {
  const theme = useTheme();
  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 2 }}>
      <T kind="small" tone="faded">
        {label}
      </T>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={theme.faded}
        {...input}
        style={[type.body, { lineHeight: undefined, color: theme.ink, paddingVertical: 4 }, style]}
      />
    </View>
  );
}

export function Chips({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string | null;
  onChange: (value: string) => void;
}) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(o.value)}
            style={{
              paddingHorizontal: 14,
              minHeight: 44,
              justifyContent: "center",
              borderRadius: 22,
              backgroundColor: selected ? theme.ink : theme.sheet,
            }}
          >
            <Text style={[type.small, { fontWeight: "600", color: selected ? theme.sheet : theme.ink }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Empty({ title, detail }: { title: string; detail: string }) {
  return (
    <View style={{ padding: 32, alignItems: "center", gap: 6 }}>
      <T kind="heading" style={{ textAlign: "center" }}>
        {title}
      </T>
      <T tone="faded" style={{ textAlign: "center", maxWidth: 340 }}>
        {detail}
      </T>
    </View>
  );
}

export function Loading() {
  const theme = useTheme();
  return <ActivityIndicator style={{ padding: 40 }} color={theme.ink} />;
}

/** List on the left and the chosen item on the right, when there is room for both. */
export function Panes({ list, detail }: { list: ReactNode; detail: ReactNode }) {
  const theme = useTheme();
  const wide = useWide();
  if (!wide) return list;
  return (
    <View style={{ flex: 1, flexDirection: "row", backgroundColor: theme.desk }}>
      <View style={{ flex: 5 }}>{list}</View>
      <View style={{ flex: 6 }}>{detail}</View>
    </View>
  );
}
