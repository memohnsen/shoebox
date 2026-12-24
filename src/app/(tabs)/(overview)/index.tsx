import { router, Stack } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { api } from "../../../../convex/_generated/api";
import { CopyStack } from "../../../components/CopyStack";
import { MonthBars } from "../../../components/MonthBars";
import { Empty, Line, Loading, Rule, Sheet, T, useGutters, useWide } from "../../../components/ui";
import { lastDay, miles, money, monthName, today } from "../../../lib/format";
import { useOwnerQuery } from "../../../lib/session";
import { useTheme } from "../../../lib/theme";

type Show = { filter?: "" | "review" | "missing"; category?: string; from?: string; to?: string; label?: string };
/** Opens the expenses behind a number. `at` makes each tap count, even on the same number twice. */
const show = ({ filter = "", category = "", from = "", to = "", label = "" }: Show) =>
  router.navigate({ pathname: "/expenses", params: { filter, category, from, to, label, at: String(Date.now()) } });

export default function Overview() {
  const theme = useTheme();
  const wide = useWide();
  const gutters = useGutters();
  const thisYear = Number(today().slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const range = { from: `${year}-01-01`, to: `${year}-12-31` };
  const s = useOwnerQuery(api.reports.summary, range);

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
                pink={{ label: `Mileage, ${miles(s.miles)}`, value: money(s.mileageDeduction), onPress: () => router.navigate("/mileage") }}
                canary={
                  s.needsReview > 0
                    ? { label: s.needsReview === 1 ? "1 expense to review" : `${s.needsReview} expenses to review`, onPress: () => show({ filter: "review" }) }
                    : undefined
                }
              >
                <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 }}>
                  <T kind="figure" numberOfLines={1} adjustsFontSizeToFit>
                    {money(s.spent)}
                  </T>
                  <T tone="faded">
                    Spent in {year}. About {money(s.estimatedBusinessDeductions, true)} is deductible, counting business mileage.
                  </T>
                </View>
                {s.byCategory.length === 0 && <Empty title={`Nothing filed for ${year}`} detail="Forward a receipt by email, or ask your agent to add one." />}
                {s.byCategory.map((c, i) => (
                  <View key={c.category}>
                    {i > 0 && <Rule />}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${c.category}, ${money(c.spent)}`}
                      onPress={() => show({ category: c.category, label: `${c.category}, ${year}`, ...range })}
                      style={({ pressed }) => ({
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 12,
                        minHeight: 46,
                        paddingHorizontal: 16,
                        opacity: pressed ? 0.5 : 1,
                      })}
                    >
                      <T numberOfLines={1} style={{ flex: 1 }}>
                        {c.category}
                      </T>
                      <T kind="amount">{money(c.spent)}</T>
                    </Pressable>
                  </View>
                ))}
              </CopyStack>
            </View>

            {s.byCategory.length > 0 && (
              <View style={[{ gap: 24 }, wide && { flex: 1 }]}>
                <View style={{ gap: 8 }}>
                  <T kind="heading" accessibilityRole="header">
                    By month
                  </T>
                  <MonthBars
                    year={year}
                    months={s.byMonth}
                    onPress={(month) => show({ from: `${month}-01`, to: lastDay(month), label: monthName(month) })}
                  />
                </View>
                {s.withoutReceipt > 0 && (
                  <Sheet>
                    <Line
                      label={s.withoutReceipt === 1 ? "1 expense has no receipt" : `${s.withoutReceipt} expenses have no receipt`}
                      note={s.withoutReceipt75OrMore > 0 ? `${s.withoutReceipt75OrMore} at $75 or more, where the IRS expects one` : undefined}
                      icon="chevron.right"
                      onPress={() => show({ filter: "missing", label: String(year), ...range })}
                    />
                  </Sheet>
                )}
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </>
  );
}
