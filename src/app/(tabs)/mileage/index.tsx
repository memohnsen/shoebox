import { router, Stack } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { MonthList } from "../../../components/MonthList";
import { TripDetail } from "../../../components/TripDetail";
import { Empty, Loading, Panes, T, useWide } from "../../../components/ui";
import { miles, money, today } from "../../../lib/format";
import { useOwnerQuery } from "../../../lib/session";
import { useTheme } from "../../../lib/theme";

const PAGE = 60;

export default function Mileage() {
  const theme = useTheme();
  const wide = useWide();
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Id<"trips"> | null>(null);
  const [last, setLast] = useState<{ limit: number; data: any } | null>(null);
  const live = useOwnerQuery(api.trips.list, { limit: Math.min(limit, 500) });
  if (live && last?.data !== live) setLast({ limit, data: live });
  const data = live ?? (last?.data as typeof live);
  const rate = useOwnerQuery(api.rates.list, { date: today() })?.onDate?.business;
  const current = data?.trips.find((t) => t.id === selected) ?? data?.trips[0];

  const trips = data?.trips ?? [];
  const list = (
    <MonthList
      rows={trips.map((t) => ({
        id: t.id,
        date: t.date,
        title: t.purpose,
        detail: t.rateIsProvisional ? `${miles(t.miles)}, waiting for IRS rate` : miles(t.miles),
        amount: money(t.deduction),
      }))}
      total={(ids) => {
        const month = trips.filter((t) => ids.has(t.id));
        const sum = (of: (t: (typeof trips)[number]) => number) => month.reduce((n, t) => n + of(t), 0);
        return `${miles(sum((t) => t.miles))}, ${money(sum((t) => t.deduction))}`;
      }}
      more={data?.nextOffset != null}
      onMore={() => setLimit(limit + PAGE)}
      selected={wide ? current?.id : undefined}
      onPress={(id) => (wide ? setSelected(id as Id<"trips">) : router.push({ pathname: "/mileage/[id]", params: { id } }))}
      header={
        <View style={{ backgroundColor: theme.pink, borderRadius: 6, paddingHorizontal: 16, paddingVertical: 12 }}>
          <T kind="heading" tone="onCopy">
            {rate ? `${rate.centsPerMile}¢ for each business mile` : "Waiting for IRS rates"}
          </T>
          <T kind="small" tone="onCopy">
            {rate?.provisional ? "The IRS has not published this year's rate yet. Trips update when it does." : "Today's IRS rate, checked every day"}
          </T>
        </View>
      }
      empty={data ? <Empty title="No trips yet" detail="Tell your agent where you drove and why, or tap + to add a trip." /> : <Loading />}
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
