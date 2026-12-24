import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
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
  return (
    <SessionProvider>
      <StatusBar style="auto" />
      <Root />
    </SessionProvider>
  );
}
