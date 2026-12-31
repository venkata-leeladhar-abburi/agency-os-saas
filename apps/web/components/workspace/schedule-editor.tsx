'use client';

import { Plus, Trash, Warning } from '@phosphor-icons/react';
import {
  DEFAULT_SCHEDULE,
  formatMoney,
  formatPercentBp,
  MAX_SCHEDULE_PARTS,
  splitQuote,
  type InvoiceTotals,
} from '@agency-os/core';
import { Button, IconButton, Input, Select } from '@agency-os/ui';
import { useEffect, useId, useRef, useState } from 'react';
import {
  parsePercentBp,
  partFields,
  readPartFields,
  SCHEDULE_PHASES,
  type Errors,
  type PartFields,
} from '@/lib/forms';

const DUE_OPTIONS = [
  { value: 'signing', label: 'On signing' },
  { value: 'phase', label: 'When a phase is approved' },
  { value: 'date', label: 'On a date' },
];

const WHOLE = 10_000;

type Row = PartFields & { key: number };

function rowsFrom(json: string | undefined): Row[] {
  const parts = readPartFields(json);
  return (parts.length ? parts : partFields(DEFAULT_SCHEDULE)).map((p, key) => ({ ...p, key }));
}

/** What each part comes to with GST, once the percents make 100%; the names can still be empty. */
function amountsOf(percents: number[], sum: number, totals: InvoiceTotals): bigint[] | null {
  if (sum !== WHOLE || totals.total.amountMinor === 0n) return null;
  return splitQuote(
    totals,
    percents.map((percentBp) => ({ label: 'Part', percentBp, due: { kind: 'signing' } })),
  ).map((p) => p.totalMinor);
}

/** The payment schedule on a new quote; sends its parts as JSON in a hidden "schedule" field. */
export function ScheduleEditor({
  initial,
  totals,
  attempt,
  error,
  partErrors,
}: {
  /** The field as last submitted; the default schedule when there is none. */
  initial?: string;
  totals: InvoiceTotals;
  /** The form's state: a new object after each save, so its errors replace the ones shown. */
  attempt: object;
  error?: string;
  partErrors?: Record<number, Errors>;
}) {
  const id = useId();
  const [rows, setRows] = useState<Row[]>(() => rowsFrom(initial));
  const fresh = { attempt, whole: error, parts: partErrors ?? {} };
  const [shown, setShown] = useState(fresh);
  // React's documented way to start again from new props, without an effect.
  if (shown.attempt !== attempt) setShown(fresh);

  // The part to focus once the list has changed.
  const focusOn = useRef<number | null>(null);
  useEffect(() => {
    if (focusOn.current === null) return;
    document.getElementById(`${id}-${focusOn.current}`)?.focus();
    focusOn.current = null;
  }, [rows.length, id]);

  const percents = rows.map((r) => parsePercentBp(r.percent));

  const update = (i: number, patch: Partial<PartFields>) => {
    setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
    // An error stays until its own field is edited. Changing when a part is due clears both.
    const edited = 'due' in patch ? ['phase', 'on'] : Object.keys(patch);
    const kept = Object.entries(shown.parts[i] ?? {}).filter(
      ([field]) => !edited.includes(field === 'date' ? 'on' : field),
    );
    setShown({
      ...shown,
      whole: undefined,
      parts: { ...shown.parts, [i]: Object.fromEntries(kept) },
    });
  };

  const add = () => {
    const key = Math.max(...rows.map((r) => r.key)) + 1;
    const left = WHOLE - percents.reduce((s, bp) => s + (bp || 0), 0);
    focusOn.current = key;
    setRows([
      ...rows,
      {
        key,
        label: '',
        percent: left > 0 ? String(left / 100) : '',
        due: 'phase',
        phase: '',
        on: '',
      },
    ]);
    setShown({ ...shown, whole: undefined });
  };

  const remove = (i: number) => {
    const next = rows.filter((_, k) => k !== i);
    focusOn.current = next[Math.min(i, next.length - 1)]!.key;
    setRows(next);
    // The parts after it move up, and their errors with them.
    const parts = Object.entries(shown.parts).flatMap(([k, e]) =>
      Number(k) === i ? [] : [[Number(k) > i ? Number(k) - 1 : Number(k), e] as const],
    );
    setShown({ ...shown, whole: undefined, parts: Object.fromEntries(parts) });
  };

  const allSet = percents.every((bp) => bp > 0 && bp <= WHOLE);
  const sum = allSet ? percents.reduce((s, bp) => s + bp, 0) : NaN;
  const amounts = amountsOf(percents, sum, totals);
  const gst = totals.treatment === 'intra' || totals.treatment === 'inter' ? ' with GST' : '';
  const money = (minor: bigint) => `${formatMoney(minor, totals.currency)}${gst}`;
  const whole = !allSet
    ? 'Enter a percent for each part.'
    : sum < WHOLE
      ? `Total ${formatPercentBp(sum)}. Add ${formatPercentBp(WHOLE - sum)} to make 100%.`
      : sum > WHOLE
        ? `Total ${formatPercentBp(sum)}. Take off ${formatPercentBp(sum - WHOLE)} to make 100%.`
        : 'Total 100%';

  return (
    <fieldset
      className="grid min-w-0 gap-3 rounded-lg border border-border bg-card p-3"
      aria-describedby={shown.whole ? `${id}-error ${id}-about` : `${id}-about`}
    >
      <legend className="px-1 text-body-sm font-medium">Payment schedule</legend>
      <p id={`${id}-about`} className="text-body-sm text-muted-foreground">
        Each part becomes its own invoice.
      </p>
      {shown.whole ? (
        <p id={`${id}-error`} className="text-body-sm text-danger">
          {shown.whole}
        </p>
      ) : null}
      {rows.map((row, i) => {
        const e = shown.parts[i] ?? {};
        return (
          <div
            key={row.key}
            role="group"
            aria-label={`Part ${i + 1}`}
            className="grid gap-2 border-t border-border pt-2"
          >
            <div className="flex items-center gap-2">
              <p className="text-body-sm font-medium" aria-hidden="true">
                Part {i + 1}
              </p>
              {amounts ? (
                <p className="ml-auto text-right text-body-sm tabular-nums">{money(amounts[i]!)}</p>
              ) : null}
              <IconButton
                icon={Trash}
                label={`Remove part ${i + 1}`}
                className={amounts ? undefined : 'ml-auto'}
                disabled={rows.length === 1}
                onClick={() => remove(i)}
              />
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,9rem)] items-start gap-2">
              <Input
                id={`${id}-${row.key}`}
                label="Name"
                value={row.label}
                onChange={(ev) => update(i, { label: ev.target.value })}
                placeholder="e.g. Advance"
                error={e.label}
              />
              <Input
                label="Percent"
                suffix="%"
                value={row.percent}
                inputMode="decimal"
                onChange={(ev) => update(i, { percent: ev.target.value })}
                error={e.percent}
              />
            </div>
            <div className="grid items-start gap-2 sm:grid-cols-2">
              <Select
                label="When it’s due"
                options={DUE_OPTIONS}
                value={row.due}
                onChange={(ev) => update(i, { due: ev.target.value })}
              />
              {row.due === 'phase' ? (
                <Select
                  label="Phase"
                  placeholder="Choose a phase"
                  options={SCHEDULE_PHASES}
                  value={row.phase}
                  onChange={(ev) => update(i, { phase: ev.target.value })}
                  error={e.phase}
                />
              ) : row.due === 'date' ? (
                <Input
                  label="Date"
                  type="date"
                  value={row.on}
                  onChange={(ev) => update(i, { on: ev.target.value })}
                  error={e.date}
                />
              ) : null}
            </div>
          </div>
        );
      })}
      <input
        type="hidden"
        name="schedule"
        value={JSON.stringify(
          rows.map(({ label, percent, due, phase, on }) => ({ label, percent, due, phase, on })),
        )}
      />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border pt-3 text-body-sm font-medium">
        {/* Only the percent is announced, not the amount on every key pressed in a line above. */}
        <p
          role="status"
          className={sum === WHOLE ? undefined : 'flex items-center gap-1.5 text-warning'}
        >
          {sum === WHOLE ? null : <Warning size={14} aria-hidden="true" className="shrink-0" />}
          {whole}
        </p>
        {amounts ? <p className="tabular-nums">{money(totals.total.amountMinor)}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" icon={Plus} onClick={add} disabled={rows.length >= MAX_SCHEDULE_PARTS}>
          Add part
        </Button>
        {rows.length >= MAX_SCHEDULE_PARTS ? (
          <p className="text-body-sm text-muted-foreground">
            A quote can have up to {MAX_SCHEDULE_PARTS} parts.
          </p>
        ) : null}
      </div>
    </fieldset>
  );
}
