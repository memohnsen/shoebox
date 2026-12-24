import { router, Stack, useLocalSearchParams } from "expo-router";
import { useDeferredValue, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ExpenseDetail } from "../../../components/ExpenseDetail";
import { MonthList } from "../../../components/MonthList";
import { Chips, Empty, Icon, Loading, Panes, T, useWide } from "../../../components/ui";
import { money } from "../../../lib/format";
import { useOwnerQuery } from "../../../lib/session";
import { useTheme } from "../../../lib/theme";

const FILTERS = [
  { value: "all", label: "All" },
  { value: "review", label: "To review" },
  { value: "missing", label: "No receipt" },
];
const PAGE = 60;

/** What was tapped on the overview: a category, a month or a year. */
type Only = { label: string; category?: string; from?: string; to?: string };
type Params = { filter?: string; label?: string; category?: string; from?: string; to?: string; at?: string };

export default function Expenses() {
  const theme = useTheme();
  const wide = useWide();
  const params = useLocalSearchParams<Params>();
  const [filter, setFilter] = useState("all");
  const [only, setOnly] = useState<Only | null>(null);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Id<"expenses"> | null>(null);
  useEffect(() => {
    const { filter, label, category, from, to } = params;
    setFilter(filter || "all");
    setOnly(label ? { label, category: category || undefined, from: from || undefined, to: to || undefined } : null);
    setSelected(null);
  }, [params.at]);

  const live = useOwnerQuery(api.expenses.list, {
    search: useDeferredValue(search) || undefined,
    status: filter === "review" ? "needs_review" : undefined,
    missingReceipt: filter === "missing" ? true : undefined,
    category: only?.category === "Uncategorized" ? "none" : only?.category,
    from: only?.from,
    to: only?.to,
    limit: Math.min(limit, 500),
  });
  // Keep the last results up while the next ones load, so the list does not flash.
  const [data, setData] = useState(live);
  useEffect(() => {
    if (live) setData(live);
  }, [live]);

  const expenses = data?.expenses ?? [];
  const current = expenses.find((e) => e.id === selected) ?? expenses[0];

  const spansMonths = new Set(expenses.map((e) => e.date.slice(0, 7))).size > 1;

  const list = (
    <MonthList
      rows={expenses.map((e) => ({
        id: e.id,
        date: e.date,
        title: e.merchant,
        detail: [filter !== "review" && e.status === "needs_review" && "To review", e.category ?? "Uncategorized"].filter(Boolean).join(", "),
        amount: e.total === null ? null : money(e.total),
        marked: e.status === "needs_review",
      }))}
      total={(ids) => money(expenses.reduce((sum, e) => sum + (ids.has(e.id) ? (e.total ?? 0) : 0), 0))}
      more={data?.nextOffset != null}
      onMore={() => setLimit(limit + PAGE)}
      selected={wide ? current?.id : undefined}
      onPress={(id) => (wide ? setSelected(id as Id<"expenses">) : router.push({ pathname: "/expenses/[id]", params: { id } }))}
      header={
        <View style={{ gap: 8 }}>
          <Chips options={FILTERS} value={filter} onChange={setFilter} />
          {only && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Showing ${only.label}. Show everything`}
              onPress={() => setOnly(null)}
              style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, alignSelf: "flex-start", paddingHorizontal: 14, borderRadius: 22, backgroundColor: theme.ink }}
            >
              <T kind="small" style={{ fontWeight: "600", color: theme.sheet }}>
                Only {only.label}
              </T>
              <Icon name="xmark" color={theme.sheet} size={13} />
            </Pressable>
          )}
          {/* One month on its own already shows this total. */}
          {data && spansMonths && (only || search || filter !== "all") && (
            <T kind="small" tone="faded">
              {data.matching === 1 ? "1 expense" : `${data.matching.toLocaleString()} expenses`}, {money(data.matchingTotal)}
            </T>
          )}
        </View>
      }
      empty={
        !data ? (
          <Loading />
        ) : filter === "review" && !search && !only ? (
          <Empty title="Nothing to review" detail="Forwarded receipts and photos wait here until you or your agent have checked them." />
        ) : search || only || filter !== "all" ? (
          <Empty title="No matches" detail="Try another word or filter." />
        ) : (
          <Empty title="No expenses yet" detail="Forward a receipt by email, ask your agent, or tap + to add one." />
        )
      }
    />
  );

  return (
    <>
      <Stack.Title>Expenses</Stack.Title>
      <Stack.SearchBar placeholder="Merchant, note or amount" hideWhenScrolling={false} onChangeText={(e) => setSearch(e.nativeEvent.text)} onCancelButtonPress={() => setSearch("")} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="plus" accessibilityLabel="Add an expense" onPress={() => router.push("/expense-form")} />
      </Stack.Toolbar>
      <Panes list={list} detail={current && <ExpenseDetail key={current.id} id={current.id} pane onDone={setSelected} />} />
    </>
  );
}
