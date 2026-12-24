import { NativeTabs } from "expo-router/native-tabs";
import { CatchErrors } from "../../components/ErrorScreen";
import { useTheme } from "../../lib/theme";

export default function TabLayout() {
  const theme = useTheme();
  return (
    <CatchErrors>
      <NativeTabs tintColor={theme.ink}>
        <NativeTabs.Trigger name="(overview)">
          <NativeTabs.Trigger.Label>Overview</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf="archivebox.fill" />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="expenses">
          <NativeTabs.Trigger.Label>Expenses</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf="receipt.fill" />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="mileage">
          <NativeTabs.Trigger.Label>Mileage</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf="car.fill" />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="settings">
          <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf="gearshape.fill" />
        </NativeTabs.Trigger>
      </NativeTabs>
    </CatchErrors>
  );
}
