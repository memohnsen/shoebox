import { router, Stack } from "expo-router";
import { useState } from "react";
import { FlatList, View } from "react-native";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ListRow } from "../../../components/ListRow";
import { TripDetail } from "../../../components/TripDetail";
import { Empty, Loading, Panes, T, useGutters, useWide } from "../../../components/ui";
import { miles, money, shortDate, today } from "../../../lib/format";
import { useOwnerQuery } from "../../../lib/session";
import { useTheme } from "../../../lib/theme";

const PAGE = 60;

export default function Mileage() {
  const theme = useTheme();
  const wide = useWide();
  const gutters = useGutters(wide ? "left" : "both");
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Id<"trips"> | null>(null);
  const [last, setLast] = useState<{ limit: number; data: any } | null>(null);
  const live = useOwnerQuery(api.trips.list, { limit: Math.min(limit, 500) });
  if (live && last?.data !== live) setLast({ limit, data: live });
  const data = live ?? (last?.data as typeof live);
  const rate = useOwnerQuery(api.rates.list, { date: today() })?.onDate?.business;
  const current = data?.trips.find((t) => t.id === selected) ?? data?.trips[0];

  const list = (
    <FlatList
      data={data?.trips ?? []}
      keyExtractor={(t) => t.id}
      style={{ backgroundColor: theme.desk }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[{ gap: 6, paddingTop: 8, paddingBottom: 40 }, gutters]}
      onEndReached={() => data?.nextOffset && setLimit(limit + PAGE)}
      ListHeaderComponent={
        <View style={{ backgroundColor: theme.pink, borderRadius: 6, padding: 16, marginBottom: 8 }}>
          <T tone="onCopy" style={{ fontWeight: "600" }}>
            {rate ? `${rate.centsPerMile}¢ per business mile today` : "Waiting for IRS rates"}
          </T>
          <T kind="small" tone="onCopy">
            {rate?.provisional ? "The IRS has not published this year's rate yet. Trips update when it does." : "From irs.gov, checked every day."}
          </T>
        </View>
      }
      ListEmptyComponent={data ? <Empty title="No trips yet" detail="Tell your agent where you drove and why, or tap + to add a trip." /> : <Loading />}
      renderItem={({ item: t }) => (
        <ListRow
          title={t.purpose}
          detail={`${shortDate(t.date)}, ${miles(t.miles)}`}
          amount={money(t.deduction)}
          flag={t.rateIsProvisional ? "Waiting for IRS rate" : undefined}
          selected={wide && t.id === current?.id}
          onPress={() => (wide ? setSelected(t.id) : router.push({ pathname: "/mileage/[id]", params: { id: t.id } }))}
        />
      )}
    />
  );
  return (
    <>
      <Stack.Title>Mileage</Stack.Title>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="plus" accessibilityLabel="Add a trip" onPress={() => router.push("/trip-form")} />
      </Stack.Toolbar>
      <Panes list={list} detail={current && <TripDetail key={current.id} id={current.id} pane onDeleted={() => setSelected(null)} />} />
    </>
  );
}
