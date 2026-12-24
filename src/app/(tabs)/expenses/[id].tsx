import { router, Stack, useLocalSearchParams } from "expo-router";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ExpenseDetail } from "../../../components/ExpenseDetail";

export default function ExpenseScreen() {
  const { id } = useLocalSearchParams<{ id: Id<"expenses"> }>();
  return (
    <>
      <Stack.Title>Expense</Stack.Title>
      <ExpenseDetail id={id} onDeleted={() => router.back()} />
    </>
  );
}
