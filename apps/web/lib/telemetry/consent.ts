// The answer to "Allow usage analytics?", kept in one cookie. No answer means no.

export const ANALYTICS_COOKIE = 'aos_analytics';
/** Both answers last six months, so declining is remembered exactly as long as accepting. */
export const ANSWER_LASTS_SECONDS = 180 * 24 * 60 * 60;

export type Answer =
  /** `visitor` is a random id, made when they said yes and dropped when they say no. */
  { choice: 'yes'; visitor: string } | { choice: 'no' } | null;

export function readAnswer(cookie: string | undefined): Answer {
  if (cookie === 'no') return { choice: 'no' };
  const yes = /^yes\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(cookie ?? '');
  return yes ? { choice: 'yes', visitor: yes[1]! } : null;
}

export const writeAnswer = (yes: boolean, visitor: string) => (yes ? `yes.${visitor}` : 'no');
