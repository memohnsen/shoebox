import { router, Stack, useLocalSearchParams } from "expo-router";
import type { Id } from "../../../../convex/_generated/dataModel";
import { TripDetail } from "../../../components/TripDetail";

export default function TripScreen() {
  const { id } = useLocalSearchParams<{ id: Id<"trips"> }>();
  return (
    <>
      <Stack.Title>Trip</Stack.Title>
      <TripDetail id={id} onDeleted={() => router.back()} />
    </>
  );
}
