'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { AccountError } from '@agency-os/db';
import {
  clientOptions,
  createProject,
  people,
  projectStart,
  requestGate,
  teamMessage,
} from '@/lib/data';
import { checkProject, fields } from '@/lib/forms';
import { track } from '@/lib/telemetry/analytics';
import type { FormState } from '@/lib/form-state';

/** The words for an error the database raised; anything else is a real failure. */
function shown(error: unknown): string {
  if (error instanceof AccountError) return error.message;
  throw error;
}

export async function createProjectAction(
  slug: string,
  from: { proposalId?: string; quoteId?: string } | null,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const f = fields(form);
  // Read again here: the client, currency, scope and billing plan never come from the form.
  const start = from ? await projectStart(from, slug) : null;
  if (from && !start?.clientId)
    return {
      message: new AccountError(start ? 'quote_no_client' : 'quote_not_found').message,
      values: f,
    };
  const team = await people(slug);
  const checked = start?.clientId
    ? checkProject({ ...f, clientId: start.clientId }, [start.clientId], team, start.currency)
    : checkProject(
        f,
        (await clientOptions(slug)).map((c) => c.id),
        team,
      );
  if (!checked.ok) return { errors: checked.errors, values: f };
  let id: string;
  try {
    id = await createProject(
      start
        ? {
            ...checked.value,
            quoteId: start.quoteId,
            proposalId: start.proposalId ?? undefined,
          }
        : checked.value,
      slug,
    );
  } catch (error) {
    return { message: shown(error), values: f };
  }
  await track('project_created', { from_quote: Boolean(start) });
  revalidatePath(`/w/${slug}`, 'layout');
  redirect(`/w/${slug}/projects/${id}`);
}

export async function requestGateAction(
  slug: string,
  id: string,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const title = String(form.get('title') ?? '').trim();
  if (!title)
    return { errors: { title: 'Say what the client is approving, like “Homepage design”.' } };
  try {
    await requestGate(id, title, slug);
  } catch (error) {
    return { message: shown(error), values: { title } };
  }
  await track('gate_approval_requested', {});
  revalidatePath(`/w/${slug}`, 'layout');
  return { done: Date.now() };
}

export async function teamMessageAction(
  slug: string,
  id: string,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const text = String(form.get('text') ?? '');
  const result = await teamMessage(id, text, slug);
  if (!result.ok) return { errors: { text: result.error }, values: { text } };
  revalidatePath(`/w/${slug}/projects/${id}`);
  return { done: Date.now() };
}
