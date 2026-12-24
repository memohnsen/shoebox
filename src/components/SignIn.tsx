import { useMutation } from "convex/react";
import * as Effect from "effect/Effect";
import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, TextInput, View } from "react-native";
import { api } from "../../convex/_generated/api";
import { attempt, start } from "../lib/effect";
import { useSession } from "../lib/session";
import { type, useTheme } from "../lib/theme";
import { CopyStack } from "./CopyStack";
import { Button, T, useGutters } from "./ui";

export function SignIn() {
  const theme = useTheme();
  const gutters = useGutters();
  const { setToken } = useSession();
  const signIn = useMutation(api.auth.signIn);
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = Effect.sync(() => setError(null)).pipe(
    Effect.andThen(attempt(() => signIn({ passphrase, device: "iPhone" }))),
    Effect.map((result) => (result.ok ? setToken(result.token) : setError(result.error))),
    Effect.catch(({ message }) => Effect.sync(() => setError(message))),
  );

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.desk }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[{ flexGrow: 1, justifyContent: "center", paddingVertical: 60 }, gutters]}
      >
        <View style={{ width: "100%", maxWidth: 400, alignSelf: "center" }}>
          <CopyStack>
            <View style={{ padding: 24, gap: 14 }}>
              <T kind="figure">Shoebox</T>
              <T tone="faded">Enter your owner passphrase to see your receipts and mileage.</T>
              <TextInput
                accessibilityLabel="Owner passphrase"
                placeholder="Passphrase"
                placeholderTextColor={theme.faded}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="password"
                returnKeyType="go"
                value={passphrase}
                onChangeText={setPassphrase}
                onSubmitEditing={() => start(submit)}
                style={[type.body, { lineHeight: undefined, color: theme.ink, borderBottomWidth: 1.5, borderColor: theme.ink, paddingVertical: 10 }]}
              />
              {error && (
                <T tone="alert" accessibilityRole="alert">
                  {error}
                </T>
              )}
              <Button label="Sign in" onPress={() => submit} />
            </View>
          </CopyStack>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
