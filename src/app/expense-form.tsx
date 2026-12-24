import DateTimePicker from "@react-native-community/datetimepicker";
import * as Effect from "effect/Effect";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Button, Chips, Field, FormSheet, Loading, Rule, Sheet, T, useGutters } from "../components/ui";
import { orAlert, problem } from "../lib/effect";
import { parseAmount, today, toDate, toDay } from "../lib/format";
import { useOwnerMutation, useOwnerQuery, useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { pickReceipts, type Source, uploadReceipt } from "../lib/upload";

type Draft = { merchant: string; date: string; total: string; category: string | null; paymentMethod: string; notes: string };

export default function ExpenseForm() {
  const { id } = useLocalSearchParams<{ id?: Id<"expenses"> }>();
  const existing = useOwnerQuery(api.expenses.get, id ? { id } : "skip");
  if (id && !existing) return <Loading />;
  return (
    <FormSheet>
      <Form
        id={id}
        initial={{
          merchant: existing?.merchant ?? "",
          date: existing?.date ?? today(),
          total: existing?.total?.toFixed(2) ?? "",
          category: existing?.category ?? null,
          paymentMethod: existing?.paymentMethod ?? "",
          notes: existing?.notes ?? "",
        }}
      />
    </FormSheet>
  );
}

function Form({ id, initial }: { id?: Id<"expenses">; initial: Draft }) {
  const theme = useTheme();
  const gutters = useGutters();
  const { token } = useSession();
  const [draft, setDraft] = useState(initial);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const categories = useOwnerQuery(api.categories.list, {});
  const create = useOwnerMutation(api.expenses.create);
  const update = useOwnerMutation(api.expenses.update);

  const save = Effect.gen(function* () {
    const total = draft.total.trim() ? parseAmount(draft.total) : undefined;
    if (draft.total.trim() && total === undefined) return yield* problem("Write the total as a number, such as 42.50.");
    const { merchant, date, category, paymentMethod, notes } = draft;
    if (id) yield* update({ id, merchant, date, total, category, paymentMethod, notes });
    else yield* create({ expenses: [{ merchant, date, total, category: category ?? undefined, paymentMethod, notes }] });
    router.back();
  }).pipe(orAlert("Not saved"));

  const addReceipt = (source: Source) =>
    Effect.gen(function* () {
      const picked = yield* pickReceipts(source);
      if (picked.length === 0) return;
      const fileIds = yield* Effect.forEach(picked, (p) => uploadReceipt(p, token!), { concurrency: 3 });
      if (id) yield* update({ id, addFileIds: fileIds });
      else {
        yield* create({
          expenses: [{ merchant: "New receipt", date: today(), fileIds, status: "needs_review", reviewReason: "Waiting for your agent to read it." }],
        });
      }
      router.back();
    }).pipe(orAlert("Not saved"));

  return (
    <>
      <Stack.Title>{id ? "Edit expense" : "Add expense"}</Stack.Title>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="xmark" accessibilityLabel="Close" onPress={() => router.back()} />
      </Stack.Toolbar>
      <ScrollView
        style={{ backgroundColor: theme.desk }}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[{ paddingVertical: 20 }, gutters]}
      >
        <View style={{ gap: 20, width: "100%", maxWidth: 560, alignSelf: "center" }}>
          <View style={{ gap: 10 }}>
            <T kind="heading">{id ? "Attach a receipt" : "Start from a receipt"}</T>
            <Button label="Take a photo" icon="camera" onPress={() => addReceipt("camera")} />
            <Button quiet label="Choose photos" icon="photo" onPress={() => addReceipt("photos")} />
            <Button quiet label="Choose a PDF or file" icon="doc" onPress={() => addReceipt("files")} />
          </View>
          <View style={{ gap: 10 }}>
            <T kind="heading">{id ? "Details" : "Or type it in"}</T>
            <Sheet>
              <Field label="Merchant" value={draft.merchant} onChangeText={(merchant) => set({ merchant })} />
              <Rule />
              <Field label="Total in US dollars" value={draft.total} onChangeText={(total) => set({ total })} keyboardType="numbers-and-punctuation" placeholder="0.00" />
              <Rule />
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 10 }}>
                <T tone="faded">Date</T>
                <DateTimePicker value={toDate(draft.date)} mode="date" display="compact" accentColor={theme.ink} onChange={(_, d) => d && set({ date: toDay(d) })} />
              </View>
              <Rule />
              <Field label="Paid with" value={draft.paymentMethod} onChangeText={(paymentMethod) => set({ paymentMethod })} placeholder="Visa 4242" />
              <Rule />
              <Field label="Notes" value={draft.notes} onChangeText={(notes) => set({ notes })} multiline />
            </Sheet>
          </View>
          <View style={{ gap: 10 }}>
            <T kind="heading">Category</T>
            <Chips
              options={(categories ?? []).map((c) => ({ value: c.name, label: c.name }))}
              value={draft.category}
              onChange={(category) => set({ category: category === draft.category ? null : category })}
            />
          </View>
          <Button label="Save expense" onPress={() => save} />
        </View>
      </ScrollView>
    </>
  );
}
