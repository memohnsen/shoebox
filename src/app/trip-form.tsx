import * as Effect from "effect/Effect";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ScrollView, Switch, View } from "react-native";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Chips, DateLine, Field, FormSheet, Line, Loading, Rule, Sheet, T, useGutters, useTask } from "../components/ui";
import { orAlert, problem } from "../lib/effect";
import { parseAmount, today } from "../lib/format";
import { useOwnerAction, useOwnerQuery } from "../lib/session";
import { useTheme } from "../lib/theme";

type Kind = "business" | "medical" | "charity";
type Draft = { purpose: string; date: string; stops: string[]; roundTrip: boolean; miles: string; kind: Kind };

export default function TripForm() {
  const { id } = useLocalSearchParams<{ id?: Id<"trips"> }>();
  const trip = useOwnerQuery(api.trips.get, id ? { id } : "skip");
  if (id && !trip) return <Loading />;
  return (
    <FormSheet>
      <Form
        id={id}
        initial={{
          purpose: trip?.purpose ?? "",
          date: trip?.date ?? today(),
          stops: trip?.stops.map((s) => s.label ?? s.address) ?? ["", ""],
          roundTrip: trip?.roundTrip ?? true,
          miles: trip?.milesSource === "manual" ? String(trip.miles) : "",
          kind: trip?.kind ?? "business",
        }}
      />
    </FormSheet>
  );
}

function Form({ id, initial }: { id?: Id<"trips">; initial: Draft }) {
  const theme = useTheme();
  const gutters = useGutters();
  const [draft, setDraft] = useState(initial);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const places = useOwnerQuery(api.places.list, {});
  const [typing, setTyping] = useState<number | null>(null);
  const [saving, run] = useTask();
  const setStop = (i: number, text: string) => set({ stops: draft.stops.map((s, j) => (j === i ? text : s)) });
  /** Saved places that fit what is typed so far. */
  const suggest = (text: string) =>
    (places ?? [])
      .map((p) => p.name)
      .filter((name) => name !== text && name.toLowerCase().includes(text.trim().toLowerCase()))
      .slice(0, 4);
  const log = useOwnerAction(api.trips.log);
  const update = useOwnerAction(api.trips.update);

  const save = Effect.gen(function* () {
    const miles = draft.miles.trim() ? parseAmount(draft.miles) : undefined;
    if (draft.miles.trim() && miles === undefined) return yield* problem("Write miles as a number, such as 12.4.");
    const stops = draft.stops.map((s) => s.trim()).filter(Boolean);
    const { purpose, date, roundTrip, kind } = draft;
    if (id) {
      // Measure again only when the route itself changed.
      const rerouted = JSON.stringify(stops) !== JSON.stringify(initial.stops) || draft.miles !== initial.miles;
      yield* update({ id, purpose, date, kind, roundTrip, ...(rerouted && { stops, miles }) });
    } else {
      yield* log({ purpose, date, kind, roundTrip, stops, miles });
    }
    router.back();
  }).pipe(orAlert("Not saved"));

  return (
    <>
      <Stack.Title>{id ? "Edit trip" : "Add trip"}</Stack.Title>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="xmark" accessibilityLabel="Close" onPress={() => router.back()} />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="checkmark" variant="done" tintColor={theme.save} accessibilityLabel="Save trip" disabled={saving} onPress={() => run(save)} />
      </Stack.Toolbar>
      <ScrollView
        style={{ backgroundColor: theme.desk }}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[{ paddingVertical: 20 }, gutters]}
      >
        <View style={{ gap: 20, width: "100%", maxWidth: 560, alignSelf: "center" }}>
          <Sheet>
            <Field label="Why you drove" value={draft.purpose} onChangeText={(purpose) => set({ purpose })} placeholder="Client meeting" />
            <Rule />
            <DateLine value={draft.date} onChange={(date) => set({ date })} />
          </Sheet>
          <Sheet>
            {draft.stops.map((stop, i) => (
              <View key={i}>
                {i > 0 && <Rule />}
                <Field
                  label={i === 0 ? "From" : "To"}
                  value={stop}
                  placeholder="Saved place or full address"
                  autoCapitalize="words"
                  onFocus={() => setTyping(i)}
                  onChangeText={(text) => setStop(i, text)}
                />
                {typing === i && suggest(stop).length > 0 && (
                  <View style={{ paddingHorizontal: 12, paddingBottom: 12 }}>
                    <Chips onSheet options={suggest(stop).map((name) => ({ value: name, label: name }))} value={null} onChange={(name) => setStop(i, name)} />
                  </View>
                )}
              </View>
            ))}
            <Rule />
            <Line label="Add a stop" icon="plus" onPress={() => set({ stops: [...draft.stops, ""] })} />
            <Rule />
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 10 }}>
              <T tone="faded">Round trip</T>
              <Switch accessibilityLabel="Round trip" value={draft.roundTrip} onValueChange={(roundTrip) => set({ roundTrip })} trackColor={{ true: theme.ink }} />
            </View>
          </Sheet>
          <Chips
            options={[
              { value: "business", label: "Business" },
              { value: "medical", label: "Medical" },
              { value: "charity", label: "Charity" },
            ]}
            value={draft.kind}
            onChange={(kind) => set({ kind: kind as Kind })}
          />
          <View style={{ gap: 8 }}>
            <Sheet>
              <Field label="Miles" value={draft.miles} onChangeText={(miles) => set({ miles })} keyboardType="decimal-pad" placeholder="Measured for you" />
            </Sheet>
            <T kind="small" tone="faded">
              Leave miles empty to measure the drive. The IRS rate is applied for you.
            </T>
          </View>
        </View>
      </ScrollView>
    </>
  );
}
