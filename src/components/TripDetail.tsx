import * as Effect from "effect/Effect";
import { router } from "expo-router";
import { Alert, ScrollView, View } from "react-native";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { orAlert, start } from "../lib/effect";
import { longDate, miles, money } from "../lib/format";
import { useOwnerMutation, useOwnerQuery } from "../lib/session";
import { useTheme } from "../lib/theme";
import { Button, Line, Loading, Rule, Sheet, T, useGutters } from "./ui";

export function TripDetail({ id, pane, onDeleted }: { id: Id<"trips">; pane?: boolean; onDeleted: () => void }) {
  const theme = useTheme();
  const gutters = useGutters(pane ? "right" : "both");
  const trip = useOwnerQuery(api.trips.get, { id });
  const remove = useOwnerMutation(api.trips.remove);
  if (!trip) return <Loading />;

  const stops = trip.roundTrip ? [...trip.stops, trip.stops[0]] : trip.stops;
  const lines: [string, string | null][] = [
    ["Date", longDate(trip.date)],
    ["Miles", `${miles(trip.miles)}${trip.milesSource === "manual" ? ", entered by hand" : ""}`],
    ["IRS rate", trip.irsCentsPerMile === null ? "None for this date" : `${trip.irsCentsPerMile}¢ per mile`],
    ["Type", { business: "Business", medical: "Medical", charity: "Charity" }[trip.kind]],
    ["Vehicle", trip.vehicle],
    ["Notes", trip.notes],
  ];

  return (
    <ScrollView
      style={{ backgroundColor: theme.desk }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[{ paddingTop: 16, paddingBottom: 40, gap: 16 }, gutters]}
    >
      <View style={{ gap: 2 }}>
        <T kind="title">{trip.purpose}</T>
        <T kind="figure" adjustsFontSizeToFit numberOfLines={1}>
          {money(trip.deduction)}
        </T>
      </View>
      {trip.rateIsProvisional && (
        <View style={{ backgroundColor: theme.canary, borderRadius: 6, padding: 16 }}>
          <T tone="onCopy">The IRS has not published a rate for this date yet. This uses the latest one and updates itself.</T>
        </View>
      )}

      <Sheet style={{ padding: 16 }}>
        {stops.map((s, i) => (
          <View key={i} style={{ flexDirection: "row", gap: 12 }}>
            <View style={{ width: 12, alignItems: "center" }}>
              <View style={{ width: 12, height: 12, borderRadius: 6, marginTop: 6, borderWidth: 2.5, borderColor: theme.ink, backgroundColor: i === stops.length - 1 ? theme.ink : theme.sheet }} />
              {i < stops.length - 1 && <View style={{ flex: 1, width: 2, backgroundColor: theme.rule }} />}
            </View>
            <View style={{ flex: 1, paddingBottom: i < stops.length - 1 ? 16 : 0 }}>
              <T>{s.label ?? s.address}</T>
              {s.label && s.label !== s.address && (
                <T kind="small" tone="faded">
                  {s.address}
                </T>
              )}
            </View>
          </View>
        ))}
      </Sheet>

      <Sheet>
        {lines
          .filter((l): l is [string, string] => Boolean(l[1]))
          .map(([label, value], i) => (
            <View key={label}>
              {i > 0 && <Rule />}
              <Line label={label} value={value} />
            </View>
          ))}
      </Sheet>

      <Button quiet label="Edit trip" onPress={() => router.push({ pathname: "/trip-form", params: { id } })} />
      <Button
        danger
        label="Delete trip"
        onPress={() =>
          Alert.alert("Delete this trip?", "Your agent can restore it for 30 days.", [
            { text: "Cancel", style: "cancel" },
            {
              text: "Delete",
              style: "destructive",
              onPress: () => start(orAlert("That did not work")(Effect.tap(remove({ id }), () => Effect.sync(onDeleted)))),
            },
          ])
        }
      />
    </ScrollView>
  );
}
