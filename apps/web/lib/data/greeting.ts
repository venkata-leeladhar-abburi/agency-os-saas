// Server only. Who Today greets, and their day: the name on the member's own profile and the
// time where the workspace is, not where the server is.
import { myProfile, workspaceSettings } from '@agency-os/db';
import { asMember, type WorkspaceCtx } from '../server/workspace';
import { ctxFor } from './ctx';
import { EXAMPLE_USER } from './shared';

/** "Good morning, Kiran" and "Monday, 26 Oct". No name yet: just "Good morning". */
export function greetingAt(name: string | null, timeZone: string, now: Date) {
  const hour = Number(
    new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hourCycle: 'h23', timeZone }).format(now),
  );
  const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const first = name?.trim().split(/\s+/)[0];
  return {
    title: first ? `${hello}, ${first}` : hello,
    date: new Intl.DateTimeFormat('en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'short',
      timeZone,
    }).format(now),
  };
}

export async function greetingFor(ctx: WorkspaceCtx, now = new Date()) {
  const { name, timeZone } = await asMember(ctx, async (tx) => ({
    name: (await myProfile(tx, ctx.session.userId)).fullName,
    timeZone: (await workspaceSettings(tx, ctx.workspaceId)).timeZone,
  }));
  return greetingAt(name, timeZone, now);
}

export async function greeting(slug: string, now = new Date()) {
  const ctx = await ctxFor(slug);
  return ctx ? greetingFor(ctx, now) : greetingAt(EXAMPLE_USER.name, 'Asia/Kolkata', now);
}
