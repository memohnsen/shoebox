import * as Effect from "effect/Effect";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { CategoryLine, DateLine, Field, FormSheet, Loading, Rule, Sheet, T, Tile, useGutters, useTask } from "../components/ui";
import { orAlert, problem } from "../lib/effect";
import { parseAmount, today } from "../lib/format";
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
  const [saving, run] = useTask();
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
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="checkmark" variant="done" tintColor={theme.save} accessibilityLabel="Save expense" disabled={saving} onPress={() => run(save)} />
      </Stack.Toolbar>
      <ScrollView
        style={{ backgroundColor: theme.desk }}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[{ paddingVertical: 20 }, gutters]}
      >
        <View style={{ gap: 20, width: "100%", maxWidth: 560, alignSelf: "center" }}>
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Tile label="Camera" icon="camera" onPress={() => addReceipt("camera")} />
              <Tile label="Photos" icon="photo" onPress={() => addReceipt("photos")} />
              <Tile label="Files" icon="doc" onPress={() => addReceipt("files")} />
            </View>
            <T kind="small" tone="faded">
              {id ? "Adds a receipt to this expense." : "Add a receipt and your agent fills in the rest, or type it in below."}
            </T>
          </View>
          <Sheet>
            <Field label="Merchant" value={draft.merchant} onChangeText={(merchant) => set({ merchant })} />
            <Rule />
            <Field label="Total in US dollars" value={draft.total} onChangeText={(total) => set({ total })} keyboardType="numbers-and-punctuation" placeholder="0.00" />
            <Rule />
            <DateLine value={draft.date} onChange={(date) => set({ date })} />
            <Rule />
            <CategoryLine value={draft.category} onChange={(category) => set({ category })} />
            <Rule />
            <Field label="Paid with" value={draft.paymentMethod} onChangeText={(paymentMethod) => set({ paymentMethod })} placeholder="Visa 4242" />
            <Rule />
            <Field label="Notes" value={draft.notes} onChangeText={(notes) => set({ notes })} multiline />
          </Sheet>
        </View>
      </ScrollView>
    </>
  );
}
