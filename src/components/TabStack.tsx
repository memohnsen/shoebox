import { Stack } from "expo-router";
import { useTheme } from "../lib/theme";

export function TabStack() {
  const theme = useTheme();
  return (
    <Stack
      screenOptions={{
        headerTintColor: theme.ink,
        headerTransparent: true,
        headerTitleStyle: { color: theme.ink },
        headerBackButtonDisplayMode: "minimal",
        contentStyle: { backgroundColor: theme.desk },
      }}
    />
  );
}
