import { Component, type ReactNode } from "react";
import { View } from "react-native";
import { errorText } from "../lib/format";
import { useSession } from "../lib/session";
import { Button, T } from "./ui";

class Boundary extends Component<{ children: ReactNode; onSignedOut: () => void }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  componentDidCatch(error: unknown) {
    if (errorText(error).includes("Not signed in")) this.props.onSignedOut();
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <View style={{ flex: 1, justifyContent: "center", padding: 32, gap: 16 }}>
        <T kind="title">This screen could not load</T>
        <T tone="faded">{errorText(this.state.error)}</T>
        <Button label="Try again" onPress={() => this.setState({ error: null })} />
      </View>
    );
  }
}

/** Catches failed queries. A revoked key sends you back to sign-in. */
export function CatchErrors({ children }: { children: ReactNode }) {
  const { setToken } = useSession();
  return <Boundary onSignedOut={() => setToken(null)}>{children}</Boundary>;
}
