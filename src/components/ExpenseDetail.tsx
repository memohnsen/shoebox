import * as Effect from "effect/Effect";
import { Image } from "expo-image";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { Alert, Pressable, ScrollView, View } from "react-native";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { attempt, orAlert, start } from "../lib/effect";
import { longDate, money } from "../lib/format";
import { useOwnerMutation, useOwnerQuery } from "../lib/session";
import { useTheme } from "../lib/theme";
import { Button, Line, Loading, Rule, Sheet, T, useGutters } from "./ui";

export function ExpenseDetail({ id, pane, onDeleted }: { id: Id<"expenses">; pane?: boolean; onDeleted: () => void }) {
  const theme = useTheme();
  const gutters = useGutters(pane ? "right" : "both");
  const e = useOwnerQuery(api.expenses.get, { id });
  const update = useOwnerMutation(api.expenses.update);
  const remove = useOwnerMutation(api.expenses.remove);
  if (!e) return <Loading />;

  const orSay = orAlert("That did not work");
  const lines: [string, string | null][] = [
    ["Date", longDate(e.date)],
    ["Category", e.category ?? "Uncategorized"],
    ["Paid with", e.paymentMethod],
    ["Tax", e.tax === null ? null : money(e.tax)],
    ["Tip", e.tip === null ? null : money(e.tip)],
    ["Charged as", e.originalCurrency && e.originalTotal !== null ? `${e.originalTotal} ${e.originalCurrency}` : null],
    ["Tags", e.tags.join(", ") || null],
    ["Notes", e.notes],
    ["Added by", { mcp: "Your agent", app: "This app", email: "Forwarded email" }[e.source]],
  ];
  const shown = lines.filter((l): l is [string, string] => Boolean(l[1]));

  return (
    <ScrollView
      style={{ backgroundColor: theme.desk }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[{ paddingTop: 16, paddingBottom: 40, gap: 16 }, gutters]}
    >
      <View style={{ gap: 2 }}>
        <T kind="title">{e.merchant}</T>
        <T kind="figure" adjustsFontSizeToFit numberOfLines={1}>
          {e.total === null ? "No total yet" : money(e.total)}
        </T>
      </View>

      {e.status === "needs_review" && (
        <View style={{ backgroundColor: theme.canary, borderRadius: 6, padding: 16, gap: 12 }}>
          <T tone="onCopy">{e.reviewReason ?? "Check the details."}</T>
          {e.total !== null && (
            <Pressable
              accessibilityRole="button"
              onPress={() => start(orSay(update({ id, status: "ready" })))}
              style={{ minHeight: 44, justifyContent: "center", alignSelf: "flex-start" }}
            >
              <T tone="onCopy" style={{ fontWeight: "700", textDecorationLine: "underline" }}>
                Mark as ready
              </T>
            </Pressable>
          )}
        </View>
      )}

      {e.receipts.map((r) => (
        <Pressable
          key={r.id}
          accessibilityRole="button"
          accessibilityLabel={`Open receipt ${r.name}`}
          onPress={() => r.url && start(orSay(attempt(() => WebBrowser.openBrowserAsync(r.url!))))}
        >
          <Sheet>
            {r.contentType.startsWith("image/") ? (
              <Image source={{ uri: r.url ?? undefined }} contentFit="contain" style={{ width: "100%", height: 340 }} />
            ) : (
              <Line label={r.name} icon="doc.text" />
            )}
          </Sheet>
        </Pressable>
      ))}
      {e.receipts.length === 0 && <T tone="faded">No receipt attached.</T>}

      <Sheet>
        {shown.map(([label, value], i) => (
          <View key={label}>
            {i > 0 && <Rule />}
            <Line label={label} value={value} />
          </View>
        ))}
      </Sheet>

      <Button quiet label="Edit expense" onPress={() => router.push({ pathname: "/expense-form", params: { id } })} />
      <Button
        danger
        label="Delete expense"
        onPress={() =>
          Alert.alert(`Delete ${e.merchant}?`, "Your agent can restore it for 30 days.", [
            { text: "Cancel", style: "cancel" },
            {
              text: "Delete",
              style: "destructive",
              onPress: () => start(orSay(Effect.tap(remove({ id }), () => Effect.sync(onDeleted)))),
            },
          ])
        }
      />
    </ScrollView>
  );
}
