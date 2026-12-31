// Server only. The payment schedule under the price on the quote and proposal PDFs.
import {
  describeDue,
  formatMoney,
  formatPercentBp,
  splitQuote,
  type InvoiceTotals,
  type PaymentSchedule,
} from '@agency-os/core';
import { Text, View } from '@react-pdf/renderer';
import type { PdfColours, PdfStyles } from './theme';

const COLS = { percent: 50, due: 170, amount: 100 };

export function PdfSchedule({
  s,
  c,
  schedule,
  totals,
}: {
  s: PdfStyles;
  c: PdfColours;
  schedule: PaymentSchedule;
  totals: InvoiceTotals;
}) {
  const gst = totals.treatment === 'intra' || totals.treatment === 'inter';
  const head = [s.small, s.medium];
  return (
    <View style={{ marginTop: 16 }} wrap={false}>
      <Text style={[s.medium, { marginBottom: 6 }]}>Payment schedule</Text>
      <View
        style={[s.row, { borderBottomWidth: 0.75, borderBottomColor: c.strong, paddingBottom: 5 }]}
      >
        <Text style={[...head, { flex: 1 }]}>Part</Text>
        <Text style={[...head, { width: COLS.percent }]}>Percent</Text>
        <Text style={[...head, { width: COLS.due }]}>When it’s due</Text>
        <Text style={[...head, { width: COLS.amount, textAlign: 'right' }]}>
          {gst ? 'Amount with GST' : 'Amount'}
        </Text>
      </View>
      {splitQuote(totals, schedule).map((part, i) => (
        <View key={i} style={[s.row, s.rule, { paddingVertical: 5 }]}>
          <Text style={[s.medium, { flex: 1, paddingRight: 8 }]}>{part.label}</Text>
          <Text style={{ width: COLS.percent }}>{formatPercentBp(part.percentBp)}</Text>
          <Text style={{ width: COLS.due }}>{describeDue(part.due)}</Text>
          <Text style={{ width: COLS.amount, textAlign: 'right' }}>
            {formatMoney(part.totalMinor, totals.currency)}
          </Text>
        </View>
      ))}
    </View>
  );
}
