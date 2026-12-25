import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useColorScheme } from "react-native";
import { SignIn } from "../components/SignIn";
import { SessionProvider, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";

function Root() {
  const theme = useTheme();
  const { token } = useSession();
  if (!token) return <SignIn />;
  const modal = { presentation: "modal", headerShown: true, headerTintColor: theme.ink } as const;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.desk } }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="expense-form" options={modal} />
      <Stack.Screen name="trip-form" options={modal} />
    </Stack>
  );
}

export default function Layout() {
  const theme = useTheme();
  // The search field and header buttons are drawn by iOS, which takes light or dark from here.
  const base = useColorScheme() === "dark" ? DarkTheme : DefaultTheme;
  const colors = { primary: theme.ink, background: theme.desk, card: theme.desk, text: theme.ink, border: theme.rule, notification: theme.alert };
  return (
    <ThemeProvider value={{ ...base, colors }}>
      <SessionProvider>
        <StatusBar style="auto" />
        <Root />
      </SessionProvider>
    </ThemeProvider>
  );
}
