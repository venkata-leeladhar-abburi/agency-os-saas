'use client';

import { Trash, XCircle } from '@phosphor-icons/react';
import { Button, ConfirmDialog } from '@agency-os/ui';
import { startTransition, useActionState } from 'react';
import { FormMessage } from '@/components/workspace/form-bits';
import { EMPTY_FORM } from '@/lib/form-state';
import { cancelInvoiceAction } from '../actions';

/** Deletes a draft, or cancels an issued invoice that has no payments yet. */
export function CancelInvoice({
  slug,
  id,
  number,
  part,
  period,
}: {
  slug: string;
  id: string;
  /** null while it is a draft. */
  number: string | null;
  /** The part of the billing plan it bills, which can be billed again afterwards. */
  part: string | null;
  /** The retainer's period it bills, which can be billed again afterwards. */
  period: string | null;
}) {
  const [state, action, pending] = useActionState(
    cancelInvoiceAction.bind(null, slug, id),
    EMPTY_FORM,
  );
  const again = part
    ? ` You can then bill “${part}” again from the project.`
    : period
      ? ` You can then bill ${period} again from the retainer.`
      : '';
  return (
    <>
      <ConfirmDialog
        trigger={
          <Button variant="ghost" icon={number ? XCircle : Trash} loading={pending}>
            {number ? 'Cancel invoice' : 'Delete draft'}
          </Button>
        }
        title={number ? `Cancel invoice ${number}?` : 'Delete this draft?'}
        description={
          number
            ? `The client can’t pay it any more. Its number stays used, and this can’t be undone.${again}`
            : `This can’t be undone.${again}`
        }
        confirmLabel={number ? 'Cancel invoice' : 'Delete draft'}
        cancelLabel="Keep it"
        onConfirm={() => startTransition(() => action())}
      />
      <div className="basis-full empty:hidden">
        <FormMessage
          state={state}
          title={number ? 'The invoice wasn’t cancelled' : 'The draft wasn’t deleted'}
        />
      </div>
    </>
  );
}
