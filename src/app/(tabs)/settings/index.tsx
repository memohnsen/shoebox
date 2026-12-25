import * as Effect from "effect/Effect";
import * as Clipboard from "expo-clipboard";
import { Stack } from "expo-router";
import { useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import { api } from "../../../../convex/_generated/api";
import { Button, Chips, Line, Rule, Sheet, T, useGutters } from "../../../components/ui";
import { attempt, orAlert, problem, start } from "../../../lib/effect";
import { shortDate, toDay, today } from "../../../lib/format";
import { shareFile } from "../../../lib/share";
import { SITE_URL, useOwnerAction, useOwnerMutation, useOwnerQuery, useSession } from "../../../lib/session";
import { useTheme } from "../../../lib/theme";

const KIND = { app: "Phone", mcp: "Access key", oauth: "Agent", refresh: "Agent" };

/** "2025" for a whole year, "Jul 1 to Dec 31" for part of one. */
const period = (start: string, end: string) =>
  start.endsWith("-01-01") && end === `${start.slice(0, 4)}-12-31` ? start.slice(0, 4) : `${shortDate(start)} to ${shortDate(end)}`;

function CopyLine({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = attempt(() => Clipboard.setStringAsync(value)).pipe(
    Effect.andThen(Effect.sync(() => setCopied(true))),
    Effect.andThen(Effect.sleep("1500 millis")),
    Effect.andThen(Effect.sync(() => setCopied(false))),
    orAlert("Not copied"),
  );
  return (
    <Line
      label={label}
      icon={copied ? "checkmark" : "doc.on.doc"}
      onPress={() => start(copy)}
      value={
        <T kind="small" numberOfLines={1} ellipsizeMode="middle">
          {value.replace("https://", "")}
        </T>
      }
    />
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <T kind="heading" accessibilityRole="header">
        {title}
      </T>
      <Sheet>{children}</Sheet>
      {note && (
        <T kind="small" tone="faded">
          {note}
        </T>
      )}
    </View>
  );
}

export default function Settings() {
  const theme = useTheme();
  const gutters = useGutters();
  const { setToken } = useSession();
  const email = useOwnerQuery(api.emails.list, { limit: 1 });
  const rates = useOwnerQuery(api.rates.list, {});
  const keys = useOwnerQuery(api.auth.listKeys, {});
  const exportCsv = useOwnerAction(api.reports.exportCsv);
  const checkRates = useOwnerAction(api.rates.checkNow);
  const revoke = useOwnerMutation(api.auth.revokeKey);
  const thisYear = Number(today().slice(0, 4));
  const [year, setYear] = useState(String(thisYear));

  const orSay = orAlert("That did not work");
  const share = (kind: "expenses" | "mileage") =>
    exportCsv({ kind, from: `${year}-01-01`, to: `${year}-12-31` }).pipe(
      Effect.flatMap(({ url }) => (url ? shareFile(url, `Shoebox ${kind} ${year}.csv`) : problem("The file could not be shared. Try again."))),
      orSay,
      start,
    );
  const checkNow = checkRates({}).pipe(
    Effect.flatMap(({ ok, changed, error }) =>
      ok ? Effect.sync(() => Alert.alert(changed > 0 ? "Rates updated" : "Rates are up to date")) : problem(error ?? "irs.gov did not answer."),
    ),
    orSay,
  );
  const mine = keys?.find((k) => k.current);
  // Signing out works on this phone even when the server cannot be told.
  const signOut = (mine ? revoke({ id: mine.id }).pipe(Effect.timeout("5 seconds"), Effect.ignore) : Effect.void).pipe(
    Effect.andThen(Effect.sync(() => setToken(null))),
  );

  return (
    <>
      <Stack.Title>Settings</Stack.Title>
      <ScrollView
        style={{ backgroundColor: theme.desk }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[{ paddingTop: 12, paddingBottom: 40 }, gutters]}
      >
        <View style={{ gap: 28, width: "100%", maxWidth: 620, alignSelf: "center" }}>
          <Section title="Send receipts in" note="Forward receipts to the email address. Give the agent address to Claude or any other MCP app.">
            {email && (email.forwardTo ? <CopyLine label="Email" value={email.forwardTo} /> : <Line label="Email" value="Not set up yet" />)}
            <Rule />
            <CopyLine label="Agent address" value={`${SITE_URL}/mcp`} />
          </Section>

          <Section
            title="IRS mileage rates"
            note={
              rates?.lastError
                ? `The last check failed: ${rates.lastError} The rates above still apply.`
                : rates?.lastSuccessAt
                  ? `Checked irs.gov on ${shortDate(toDay(new Date(rates.lastSuccessAt)))}.`
                  : undefined
            }
          >
            {rates?.rates.slice(0, 3).map((r, i) => (
              <View key={r.start}>
                {i > 0 && <Rule />}
                <Line label={period(r.start, r.end)} value={`${r.business}¢ a mile`} />
              </View>
            ))}
            <Rule />
            <Line
              label="Check irs.gov now"
              icon="arrow.clockwise"
              onPress={() => start(checkNow)}
            />
          </Section>

          <View style={{ gap: 12 }}>
            <Section title="Export" note={`Spreadsheet files of everything in ${year}, for your tax preparer.`}>
              <Line label="Expenses" icon="square.and.arrow.up" onPress={() => share("expenses")} />
              <Rule />
              <Line label="Mileage log" icon="square.and.arrow.up" onPress={() => share("mileage")} />
            </Section>
            <Chips options={[thisYear, thisYear - 1].map((y) => ({ value: String(y), label: String(y) }))} value={year} onChange={setYear} />
          </View>

          <Section title="Who has access" note="Removing one cuts it off right away.">
            {keys?.map((k, i) => (
              <View key={k.id}>
                {i > 0 && <Rule />}
                <Line
                  label={k.name}
                  value={k.current ? "This phone" : KIND[k.kind]}
                  icon={k.current ? undefined : "minus.circle"}
                  onPress={
                    k.current
                      ? undefined
                      : () =>
                          Alert.alert(`Remove ${k.name}?`, "It loses access right away.", [
                            { text: "Cancel", style: "cancel" },
                            { text: "Remove", style: "destructive", onPress: () => start(orSay(revoke({ id: k.id }))) },
                          ])
                  }
                />
              </View>
            ))}
          </Section>

          <Button quiet label="Sign out" onPress={() => signOut} />
        </View>
      </ScrollView>
    </>
  );
}
