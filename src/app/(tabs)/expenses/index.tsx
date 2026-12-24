import { router, Stack, useLocalSearchParams } from "expo-router";
import { useDeferredValue, useEffect, useState } from "react";
import { FlatList, View } from "react-native";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ExpenseDetail } from "../../../components/ExpenseDetail";
import { ListRow } from "../../../components/ListRow";
import { Chips, Empty, Loading, Panes, T, useGutters, useWide } from "../../../components/ui";
import { money, shortDate } from "../../../lib/format";
import { useOwnerQuery } from "../../../lib/session";
import { useTheme } from "../../../lib/theme";

const FILTERS = [
  { value: "all", label: "All" },
  { value: "review", label: "To review" },
  { value: "missing", label: "No receipt" },
];
const PAGE = 60;

export default function Expenses() {
  const theme = useTheme();
  const wide = useWide();
  const gutters = useGutters(wide ? "left" : "both");
  const params = useLocalSearchParams<{ filter?: string }>();
  const [filter, setFilter] = useState(params.filter ?? "all");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Id<"expenses"> | null>(null);
  useEffect(() => {
    if (params.filter) {
      setFilter(params.filter);
      router.setParams({ filter: undefined });
    }
  }, [params.filter]);

  const live = useOwnerQuery(api.expenses.list, {
    search: useDeferredValue(search) || undefined,
    status: filter === "review" ? "needs_review" : undefined,
    missingReceipt: filter === "missing" ? true : undefined,
    limit: Math.min(limit, 500),
  });
  // Keep the last results up while the next ones load, so the list does not flash.
  const [data, setData] = useState(live);
  useEffect(() => {
    if (live) setData(live);
  }, [live]);

  const current = data?.expenses.find((e) => e.id === selected) ?? data?.expenses[0];
  const open = (id: Id<"expenses">) => (wide ? setSelected(id) : router.push({ pathname: "/expenses/[id]", params: { id } }));

  const list = (
    <FlatList
      data={data?.expenses ?? []}
      keyExtractor={(e) => e.id}
      style={{ backgroundColor: theme.desk }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      contentContainerStyle={[{ gap: 6, paddingTop: 8, paddingBottom: 40 }, gutters]}
      onEndReached={() => data?.nextOffset && setLimit(limit + PAGE)}
      ListHeaderComponent={
        <View style={{ gap: 12, paddingBottom: 8 }}>
          <Chips options={FILTERS} value={filter} onChange={setFilter} />
          {data && data.matching > 0 && (
            <T tone="faded">
              {data.matching === 1 ? "1 expense" : `${data.matching.toLocaleString()} expenses`}, {money(data.matchingTotal)}
            </T>
          )}
        </View>
      }
      ListEmptyComponent={
        !data ? (
          <Loading />
        ) : filter === "review" && !search ? (
          <Empty title="Nothing to review" detail="New receipts wait here until your agent has read them." />
        ) : search || filter !== "all" ? (
          <Empty title="No matches" detail="Try another word or filter." />
        ) : (
          <Empty title="No expenses yet" detail="Forward a receipt by email, ask your agent, or tap + to add one." />
        )
      }
      renderItem={({ item: e }) => (
        <ListRow
          title={e.merchant}
          detail={`${shortDate(e.date)}, ${e.category ?? "Uncategorized"}`}
          amount={e.total === null ? "?" : money(e.total)}
          flag={e.status === "needs_review" ? "To review" : undefined}
          selected={wide && e.id === current?.id}
          onPress={() => open(e.id)}
        />
      )}
    />
  );

  return (
    <>
      <Stack.Title>Expenses</Stack.Title>
      <Stack.SearchBar placeholder="Merchant, note or amount" hideWhenScrolling={false} onChangeText={(e) => setSearch(e.nativeEvent.text)} onCancelButtonPress={() => setSearch("")} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="plus" accessibilityLabel="Add an expense" onPress={() => router.push("/expense-form")} />
      </Stack.Toolbar>
      <Panes list={list} detail={current && <ExpenseDetail key={current.id} id={current.id} pane onDeleted={() => setSelected(null)} />} />
    </>
  );
}
