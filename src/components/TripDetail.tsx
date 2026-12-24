import * as Effect from "effect/Effect";
import { router, Stack } from "expo-router";
import { Alert, ScrollView, View } from "react-native";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { orAlert, start } from "../lib/effect";
import { calmAddress, longDate, miles, money } from "../lib/format";
import { useOwnerMutation, useOwnerQuery } from "../lib/session";
import { useTheme } from "../lib/theme";
import { EditOrDelete, Line, Loading, Rule, Sheet, T, useGutters } from "./ui";

export function TripDetail({ id, pane, onDeleted }: { id: Id<"trips">; pane?: boolean; onDeleted: () => void }) {
  const theme = useTheme();
  const gutters = useGutters(pane ? "right" : "both");
  const trip = useOwnerQuery(api.trips.get, { id });
  const remove = useOwnerMutation(api.trips.remove);
  const title = !pane && <Stack.Title>{trip?.purpose ?? ""}</Stack.Title>;
  if (!trip) {
    return (
      <>
        {title}
        <Loading />
      </>
    );
  }

  const stops = trip.stops.map((s) => ({ label: s.label ?? calmAddress(s.address), address: calmAddress(s.address) }));
  if (trip.roundTrip) stops.push({ label: `Back to ${stops[0].label}`, address: "" });
  const rate = trip.irsCentsPerMile === null ? "with no IRS rate for this date" : `at ${trip.irsCentsPerMile}¢ a mile`;
  const lines: [string, string | null][] = [
    ["Date", longDate(trip.date)],
    ["Miles", trip.milesSource === "manual" ? "Typed in" : "Measured from the route"],
    ["Type", { business: "Business", medical: "Medical", charity: "Charity" }[trip.kind]],
    ["Vehicle", trip.vehicle],
    ["Notes", trip.notes],
  ];

  return (
    <>
      {title}
      <ScrollView
        style={{ backgroundColor: theme.desk }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[{ paddingTop: 8, paddingBottom: 40, gap: 16 }, gutters]}
      >
        <View>
          {pane && <T kind="title">{trip.purpose}</T>}
          <T kind="figure" adjustsFontSizeToFit numberOfLines={1}>
            {money(trip.deduction)}
          </T>
          <T tone="faded">
            {miles(trip.miles)} {rate}.{trip.rateIsProvisional && ` The IRS has not set a ${trip.date.slice(0, 4)} rate yet, so this updates when it does.`}
          </T>
        </View>

        <Sheet style={{ padding: 16 }}>
          {stops.map((s, i) => (
            <View key={i} style={{ flexDirection: "row", gap: 12 }}>
              <View style={{ width: 12, alignItems: "center" }}>
                <View style={{ width: 12, height: 12, borderRadius: 6, marginTop: 6, borderWidth: 2.5, borderColor: theme.ink, backgroundColor: i === stops.length - 1 ? theme.ink : theme.sheet }} />
                {i < stops.length - 1 && <View style={{ flex: 1, width: 2, backgroundColor: theme.rule }} />}
              </View>
              <View style={{ flex: 1, paddingBottom: i < stops.length - 1 ? 16 : 0 }}>
                <T>{s.label}</T>
                {s.address !== "" && s.label !== s.address && (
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

        <EditOrDelete
          onEdit={() => router.push({ pathname: "/trip-form", params: { id } })}
          onDelete={() =>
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
    </>
  );
}
