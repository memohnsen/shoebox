import * as Effect from "effect/Effect";
import { Image } from "expo-image";
import { router, Stack } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { Alert, Pressable, ScrollView, View } from "react-native";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { attempt, orAlert, start } from "../lib/effect";
import { longDate, money } from "../lib/format";
import { useOwnerMutation, useOwnerQuery } from "../lib/session";
import { useTheme } from "../lib/theme";
import { Button, CategoryLine, EditOrDelete, Line, Loading, Rule, Sheet, T, useGutters } from "./ui";

export function ExpenseDetail({
  id,
  pane,
  onDone,
}: {
  id: Id<"expenses">;
  pane?: boolean;
  /** Finished with this one. Gives the next expense to review, if that is what we were doing. */
  onDone: (next: Id<"expenses"> | null) => void;
}) {
  const theme = useTheme();
  const gutters = useGutters(pane ? "right" : "both");
  const e = useOwnerQuery(api.expenses.get, { id });
  const waiting = useOwnerQuery(api.expenses.list, e?.status === "needs_review" ? { status: "needs_review", limit: 100 } : "skip");
  const update = useOwnerMutation(api.expenses.update);
  const remove = useOwnerMutation(api.expenses.remove);
  const title = !pane && <Stack.Title>{e?.merchant ?? ""}</Stack.Title>;
  if (!e) {
    return (
      <>
        {title}
        <Loading />
      </>
    );
  }

  const orSay = orAlert("That did not work");
  const edit = () => router.push({ pathname: "/expense-form", params: { id } });
  const place = waiting?.expenses.findIndex((o) => o.id === id) ?? -1;
  const next = waiting?.expenses[place + 1] ?? waiting?.expenses.find((o) => o.id !== id);
  const left = (waiting?.matching ?? 1) - 1;
  const lines: [string, string | null][] = [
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
    <>
      {title}
      <ScrollView
        style={{ backgroundColor: theme.desk }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[{ paddingTop: 8, paddingBottom: 40, gap: 16 }, gutters]}
      >
        <View>
          {pane && <T kind="title">{e.merchant}</T>}
          <T kind="figure" adjustsFontSizeToFit numberOfLines={1}>
            {e.total === null ? "No total yet" : money(e.total)}
          </T>
        </View>

        {e.status === "needs_review" && (
          <View style={{ backgroundColor: theme.canary, borderRadius: 6, padding: 16, gap: 12 }}>
            <T tone="onCopy">{e.reviewReason ?? "Check the details."}</T>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
              {e.total === null ? (
                <Button onCopy label="Add the total" onPress={edit} />
              ) : (
                <Button
                  onCopy
                  label="Mark ready"
                  onPress={() => orSay(Effect.tap(update({ id, status: "ready" }), () => Effect.sync(() => onDone(next?.id ?? null))))}
                />
              )}
              {left > 0 && (
                <T kind="small" tone="onCopy">
                  {left === 1 ? "1 more after this" : `${left} more after this`}
                </T>
              )}
            </View>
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

        <Sheet>
          <Line label="Date" value={longDate(e.date)} />
          <Rule />
          <CategoryLine
            value={e.category}
            startOpen={e.status === "needs_review" && !e.category}
            onChange={(category) => start(orSay(update({ id, category })))}
          />
          {e.receipts.length === 0 && (
            <>
              <Rule />
              <Line label="Receipt" value="Add one" icon="plus" onPress={edit} />
            </>
          )}
          {shown.map(([label, value]) => (
            <View key={label}>
              <Rule />
              <Line label={label} value={value} />
            </View>
          ))}
        </Sheet>

        <EditOrDelete
          onEdit={edit}
          onDelete={() =>
            Alert.alert(`Delete ${e.merchant}?`, "Your agent can restore it for 30 days.", [
              { text: "Cancel", style: "cancel" },
              {
                text: "Delete",
                style: "destructive",
                onPress: () => start(orSay(Effect.tap(remove({ id }), () => Effect.sync(() => onDone(null))))),
              },
            ])
          }
        />
      </ScrollView>
    </>
  );
}
