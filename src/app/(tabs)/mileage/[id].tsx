import { router, useLocalSearchParams } from "expo-router";
import type { Id } from "../../../../convex/_generated/dataModel";
import { TripDetail } from "../../../components/TripDetail";

export default function TripScreen() {
  const { id } = useLocalSearchParams<{ id: Id<"trips"> }>();
  return <TripDetail id={id} onDeleted={() => router.back()} />;
}
