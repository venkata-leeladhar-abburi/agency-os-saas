'use client';

import { ArrowCounterClockwise, CalendarX, Pause, Play, Trash } from '@phosphor-icons/react';
import {
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  Input,
  type ButtonProps,
} from '@agency-os/ui';
import { startTransition, useActionState, useEffect, useRef, useState } from 'react';
import { FormMessage, Submit } from '@/components/workspace/form-bits';
import { PlanLimitDialog } from '@/components/workspace/plan-limit';
import { EMPTY_FORM } from '@/lib/form-state';
import {
  billPeriodAction,
  deleteAction,
  endAction,
  keepRunningAction,
  pauseAction,
  removePriceAction,
  resumeAction,
} from '../actions';

/** A change confirmed first, with why it was refused under the button. */
function Confirmed({
  action: run,
  label,
  icon,
  variant = 'secondary',
  size,
  title,
  description,
  confirm = label,
  tone = 'brand',
  failed,
  hidden,
}: {
  action: () => Promise<{ message?: string }>;
  label: string;
  icon?: ButtonProps['icon'];
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  title: string;
  description: string;
  confirm?: string;
  tone?: 'brand' | 'danger';
  failed: string;
  /** Words only a screen reader needs: which one this button is for. */
  hidden?: string;
}) {
  const [state, action, pending] = useActionState(run, EMPTY_FORM);
  return (
    <>
      <ConfirmDialog
        trigger={
          <Button variant={variant} icon={icon} size={size} loading={pending}>
            {label}
            {hidden ? <span className="sr-only"> {hidden}</span> : null}
          </Button>
        }
        title={title}
        description={description}
        confirmLabel={confirm}
        tone={tone}
        icon={icon}
        onConfirm={() => startTransition(() => action())}
      />
      <div className="basis-full empty:hidden">
        <FormMessage state={state} title={failed} />
      </div>
    </>
  );
}

export function PauseRetainer({ slug, id, name }: { slug: string; id: string; name: string }) {
  return (
    <Confirmed
      action={pauseAction.bind(null, slug, id)}
      label="Pause"
      icon={Pause}
      title={`Pause ${name}?`}
      description="Periods that start from today aren’t billed, not even after you resume. A period that has already started is still billed."
      confirm="Pause retainer"
      failed="The retainer wasn’t paused"
    />
  );
}

export function ResumeRetainer({ slug, id, name }: { slug: string; id: string; name: string }) {
  return (
    <Confirmed
      action={resumeAction.bind(null, slug, id)}
      label="Resume"
      icon={Play}
      title={`Resume ${name}?`}
      description="Periods that start from today are billed again. Those that started during the pause stay unbilled."
      confirm="Resume retainer"
      failed="The retainer wasn’t resumed"
    />
  );
}

export function KeepRunning({ slug, id, name }: { slug: string; id: string; name: string }) {
  return (
    <Confirmed
      action={keepRunningAction.bind(null, slug, id)}
      label="Remove end date"
      icon={ArrowCounterClockwise}
      title={`Keep ${name} running?`}
      description="It goes on until you end it again."
      failed="The end date wasn’t removed"
    />
  );
}

export function DeleteRetainer({ slug, id, name }: { slug: string; id: string; name: string }) {
  return (
    <Confirmed
      action={deleteAction.bind(null, slug, id)}
      label="Delete retainer"
      icon={Trash}
      variant="ghost"
      title={`Delete ${name}?`}
      description="Nothing was invoiced for it, so it can go. This can’t be undone."
      tone="danger"
      failed="The retainer wasn’t deleted"
    />
  );
}

export function RemovePrice({
  slug,
  id,
  fromOn,
  from,
}: {
  slug: string;
  id: string;
  fromOn: string;
  /** The date in words. */
  from: string;
}) {
  return (
    <Confirmed
      action={removePriceAction.bind(null, slug, id, fromOn)}
      label="Take back"
      size="sm"
      variant="ghost"
      hidden={`the change from ${from}`}
      title={`Take back the price from ${from}?`}
      description="The price before it goes on instead."
      confirm="Take back the change"
      failed="The change wasn’t taken back"
    />
  );
}

/** Closes a dialog once its form has worked. */
function useDialog(done: number | undefined) {
  const [open, setOpen] = useState(false);
  const seen = useRef(done);
  useEffect(() => {
    if (done && done !== seen.current) setOpen(false);
    seen.current = done;
  }, [done]);
  return [open, setOpen] as const;
}

export function EndRetainer({
  slug,
  id,
  name,
  startsOn,
  defaultEnd,
}: {
  slug: string;
  id: string;
  name: string;
  startsOn: string;
  defaultEnd: string;
}) {
  const [state, action] = useActionState(endAction.bind(null, slug, id), EMPTY_FORM);
  const [open, setOpen] = useDialog(state.done);
  return (
    <>
      <Button icon={CalendarX} onClick={() => setOpen(true)}>
        End
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={`End ${name}`}
          description="Nothing is billed for periods after the last day. The last period is billed at its full price, even when it stops early."
        >
          <form action={action} className="grid gap-4" noValidate>
            <FormMessage state={state} title="The end date wasn’t saved" />
            <Input
              label="Last day"
              name="endsOn"
              type="date"
              min={startsOn}
              defaultValue={state.values?.endsOn ?? defaultEnd}
              hint="Once this day has passed, the retainer can’t be changed."
              error={state.errors?.endsOn}
            />
            <div className="flex justify-end gap-2">
              <Button onClick={() => setOpen(false)}>Cancel</Button>
              <Submit>End retainer</Submit>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Creates a period's draft invoice. Another currency asks for today's rate first. */
export function BillPeriod({
  slug,
  periodId,
  period,
  currency,
  primary,
}: {
  slug: string;
  periodId: string;
  /** "1 Jan to 31 Jan 2027". */
  period: string;
  currency: string;
  primary: boolean;
}) {
  const [state, action] = useActionState(billPeriodAction.bind(null, slug, periodId), EMPTY_FORM);
  const [open, setOpen] = useState(false);
  const variant = primary ? 'primary' : 'secondary';
  const label = (
    <>
      Create draft
      <span className="sr-only"> for {period}</span>
    </>
  );
  if (currency === 'INR')
    return (
      <>
        <form action={action}>
          <Submit variant={variant}>{label}</Submit>
        </form>
        <PlanLimitDialog limit={state.limit} slug={slug} />
        <div className="basis-full empty:hidden">
          <FormMessage state={state} title="The draft wasn’t created" />
        </div>
      </>
    );
  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <PlanLimitDialog limit={state.limit} slug={slug} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Create the draft invoice" description={`For ${period}.`}>
          <form action={action} className="grid gap-4" noValidate>
            <FormMessage state={state} title="The draft wasn’t created" />
            <Input
              label="Exchange rate on invoice date"
              name="exchangeRate"
              prefix={`1 ${currency} = ₹`}
              inputMode="decimal"
              placeholder="e.g. 84.20"
              defaultValue={state.values?.exchangeRate}
              error={state.errors?.exchangeRate}
            />
            <div className="flex justify-end gap-2">
              <Button onClick={() => setOpen(false)}>Cancel</Button>
              <Submit>Create draft</Submit>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
