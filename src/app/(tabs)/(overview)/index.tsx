import { router, Stack } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { api } from "../../../../convex/_generated/api";
import { CopyStack } from "../../../components/CopyStack";
import { MonthBars } from "../../../components/MonthBars";
import { Empty, Loading, Rule, Sheet, T, useGutters, useWide } from "../../../components/ui";
import { miles, money, today } from "../../../lib/format";
import { useOwnerQuery } from "../../../lib/session";
import { useTheme } from "../../../lib/theme";

export default function Overview() {
  const theme = useTheme();
  const wide = useWide();
  const gutters = useGutters();
  const thisYear = Number(today().slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const s = useOwnerQuery(api.reports.summary, { from: `${year}-01-01`, to: `${year}-12-31` });

  return (
    <>
      <Stack.Title>{String(year)}</Stack.Title>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="chevron.left" accessibilityLabel={`Show ${year - 1}`} onPress={() => setYear(year - 1)} />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="chevron.right" accessibilityLabel={`Show ${year + 1}`} disabled={year >= thisYear} onPress={() => setYear(year + 1)} />
      </Stack.Toolbar>
      <ScrollView
        style={{ backgroundColor: theme.desk }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[{ paddingTop: 12, paddingBottom: 40 }, gutters]}
      >
        {!s ? (
          <Loading />
        ) : (
          // Unfolding the phone leaves stale column widths behind, so lay this out afresh.
          <View key={wide ? "wide" : "narrow"} style={{ flexDirection: wide ? "row" : "column", gap: 28, alignItems: wide ? "flex-start" : "stretch" }}>
            <View style={wide ? { flex: 1 } : undefined}>
              <CopyStack
                canary={{
                  label: s.needsReview === 1 ? "Expense to review" : "Expenses to review",
                  value: String(s.needsReview),
                  onPress: () => router.navigate({ pathname: "/expenses", params: { filter: "review" } }),
                }}
                pink={{
                  label: `Mileage, ${miles(s.miles)}`,
                  value: money(s.mileageDeduction),
                  onPress: () => router.navigate("/mileage"),
                }}
              >
                <View style={{ padding: 20, gap: 20 }}>
                  <View>
                    <T tone="faded">Spent in {year}</T>
                    <T kind="figure" numberOfLines={1} adjustsFontSizeToFit>
                      {money(s.spent)}
                    </T>
                    <T tone="faded">
                      About {money(s.estimatedBusinessDeductions, true)} deductible, with business mileage
                    </T>
                  </View>
                  <MonthBars key={year} year={year} months={s.byMonth} />
                </View>
              </CopyStack>
            </View>

            <View style={[{ gap: 12 }, wide && { flex: 1 }]}>
              <T kind="heading" accessibilityRole="header">
                By category
              </T>
              <Sheet>
                {s.byCategory.length === 0 && (
                  <Empty title={`Nothing filed for ${year}`} detail="Forward a receipt by email, or ask your agent to add one." />
                )}
                {s.byCategory.map((c, i) => (
                  <View key={c.category}>
                    {i > 0 && <Rule />}
                    <View style={{ flexDirection: "row", gap: 12, paddingHorizontal: 16, paddingVertical: 12, alignItems: "center" }}>
                      <View style={{ flex: 1 }}>
                        <T numberOfLines={1}>{c.category}</T>
                        <T kind="small" tone="faded">
                          {c.count === 1 ? "1 expense" : `${c.count} expenses`}
                          {c.scheduleCLine ? `, Schedule C line ${c.scheduleCLine}` : ""}
                        </T>
                      </View>
                      <T kind="amount">{money(c.spent)}</T>
                    </View>
                  </View>
                ))}
              </Sheet>
              {s.withoutReceipt75OrMore > 0 && (
                <T kind="small" tone="faded">
                  {s.withoutReceipt75OrMore === 1 ? "1 expense" : `${s.withoutReceipt75OrMore} expenses`} of $75 or more{" "}
                  {s.withoutReceipt75OrMore === 1 ? "has" : "have"} no receipt. The IRS expects one.
                </T>
              )}
            </View>
          </View>
        )}
      </ScrollView>
    </>
  );
}
