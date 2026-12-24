import type { ReactElement } from "react";
import { Pressable, SectionList, View } from "react-native";
import { longDate, monthName } from "../lib/format";
import { useTheme } from "../lib/theme";
import { Rule, T, useGutters, useWide } from "./ui";

type Row = {
  id: string;
  date: string;
  title: string;
  detail: string;
  /** Null when there is no amount yet. */
  amount: string | null;
  /** Needs a look: the day is stamped in canary, and `detail` says why. */
  marked?: boolean;
};

const STUB = 48;

function Entry({ row, first, last, selected, onPress }: { row: Row; first: boolean; last: boolean; selected: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={[row.title, row.amount ?? "No total", row.detail, longDate(row.date)].join(", ")}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        overflow: "hidden",
        backgroundColor: selected || pressed ? theme.picked : theme.sheet,
        borderTopLeftRadius: first ? 6 : 0,
        borderTopRightRadius: first ? 6 : 0,
        borderBottomLeftRadius: last ? 6 : 0,
        borderBottomRightRadius: last ? 6 : 0,
      })}
    >
      <View style={{ width: STUB, paddingTop: 12, alignItems: "center", backgroundColor: row.marked ? theme.canary : undefined }}>
        <T kind="amount" tone={row.marked ? "onCopy" : "faded"}>
          {Number(row.date.slice(8))}
        </T>
      </View>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: "row", gap: 12, paddingVertical: 11, paddingLeft: 12, paddingRight: 16 }}>
          <View style={{ flex: 1 }}>
            <T numberOfLines={1}>{row.title}</T>
            <T kind="small" tone="faded" numberOfLines={1}>
              {row.detail}
            </T>
          </View>
          <T kind={row.amount === null ? "small" : "amount"} tone={row.amount === null ? "faded" : "ink"}>
            {row.amount ?? "No total"}
          </T>
        </View>
        {!last && <Rule inset={12} />}
      </View>
    </Pressable>
  );
}

/** A receipt book: one sheet per month, newest first, with the day down the margin. */
export function MonthList({
  rows,
  total,
  more,
  selected,
  onPress,
  onMore,
  header,
  empty,
}: {
  rows: Row[];
  /** What a month comes to, from its row ids. */
  total: (ids: Set<string>) => string;
  /** Older rows are still on the server. */
  more: boolean;
  selected?: string;
  onPress: (id: string) => void;
  onMore: () => void;
  header: ReactElement;
  empty: ReactElement;
}) {
  const theme = useTheme();
  const gutters = useGutters(useWide() ? "left" : "both");
  const months = new Map<string, Row[]>();
  for (const row of rows) months.set(row.date.slice(0, 7), [...(months.get(row.date.slice(0, 7)) ?? []), row]);
  const sections = [...months].map(([month, data], i) => ({
    month,
    data,
    // The oldest month may be cut short, so its total would be wrong.
    total: more && i === months.size - 1 ? null : total(new Set(data.map((r) => r.id))),
  }));
  return (
    <SectionList
      sections={sections}
      keyExtractor={(r) => r.id}
      style={{ backgroundColor: theme.desk }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      stickySectionHeadersEnabled={false}
      contentContainerStyle={[{ paddingTop: 8, paddingBottom: 40 }, gutters]}
      onEndReached={() => more && onMore()}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      renderSectionHeader={({ section }) => (
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", paddingTop: 20, paddingBottom: 6, paddingRight: 16 }}>
          <T kind="heading" accessibilityRole="header">
            {monthName(section.month)}
          </T>
          {section.total && (
            <T kind="amount" tone="faded">
              {section.total}
            </T>
          )}
        </View>
      )}
      renderItem={({ item, index, section }) => (
        <Entry row={item} first={index === 0} last={index === section.data.length - 1} selected={item.id === selected} onPress={() => onPress(item.id)} />
      )}
    />
  );
}
