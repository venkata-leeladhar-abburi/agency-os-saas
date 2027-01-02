// What an error report may say. Error messages can hold anything: a client's name, an amount,
// an email address, a link. So the rule is turned around: a message keeps only words from the
// list below, and everything else becomes "…". The full message stays in the server's own log,
// beside the same digest.

const WORDS = new Set(
  `a abort aborted access accessing action active address after all already allowed an and any
   are argument array as async at available bad be because been before bigint body boolean both
   boundary bound browser buffer but by cached call called can cannot changed character check
   children circular class client closed code column component configured connect connection
   constraint constructor contain content context convert cookie could created current cyclic
   data database date deadlock decode defined delete denied depth detected did didn't digest
   does doesn't duplicate during each element empty encoding end environment error event exceeded
   exist exists expected expired export extensible failed fetch field file find first for foreign
   forbidden found frozen function generate given got had handle handler has have header headers
   hook host html hydrated hydration id if import in index initialization initialized input insert
   instance instead instanceof integer internal into invalid invoked is isn't it iterable json key
   large last left length level limit list load loading long lost match matching maximum memory
   message method missing mismatch mix module more must mutation name network no non non-array
   non-iterable non-object not null number object occurred of on one only operand operator or order
   out outside over own parameter parse parsing password pattern payload performing permission
   point pool position possible primary private production promise properties property protocol
   prototype provided proxy query range reach react reading read reason recursion redirect ref
   reference refused regular rejected relation render rendered rendering request required reset
   resolve response result return returned right role route row rows runtime same schema script
   secure security segment serialize server session set setting should signal size socket
   specified stack start state statement status stopped stored stream string structure such super
   suspended symbol syntax table terminated text than that the then there this time timed timeout
   to token too transaction tree try type types typeof unable unauthorized undefined unexpected
   unhandled unique unknown unresolved unsupported until update url use used user uses using valid
   value values variable version violates violation was wasn't were when which while window with
   within without write writing wrong yet you zero`.split(/\s+/),
);

/** Names of technology, which keep their capitals. */
const NAMES = new Set(
  'API DOM HTML HTTP HTTPS ID JSON Map Math Number Object Array Promise React Reflect SSL String Symbol TLS URI URL UTF-8'.split(
    ' ',
  ),
);

/** The message with every word that isn't on the list taken out. */
export function scrubMessage(message: string): string {
  // React's production errors: the number says which one; the address after it holds page text.
  const react = /^Minified React error #(\d{1,4})\b/.exec(message);
  if (react) return `Minified React error #${react[1]}`;
  let first = true;
  return (
    message
      .slice(0, 400)
      // A run of anything but spaces and plain punctuation counts as one word, so "info@kite.in",
      // "₹4,86,000" and "/pay/a1b2" are judged whole.
      .replace(/[^\s:;()"“”=]+/g, (run) => {
        const word = run.replace(/^['‘`[{<]+|['’`\]}>.,!?]+$/g, '').replace(/’/g, "'");
        const opening = first;
        first = false;
        const known =
          NAMES.has(word) ||
          WORDS.has(word) ||
          (opening && /^[A-Z][a-z']*$/.test(word) && WORDS.has(word.toLowerCase()));
        return known ? word : '…';
      })
      .replace(/…(?:[\s:;()"“”=]*…)+/g, '…')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200)
  );
}

export type Frame = {
  filename: string;
  function?: string;
  lineno?: number;
  colno?: number;
  in_app: boolean;
};

/** A file's place in the code, without the machine's folders, the site's address or a query. */
function codePath(raw: string): string | null {
  const path = raw
    .replace(/^(?:webpack-internal|file|https?|node):\/*/, '/')
    .split(/[?#]/, 1)[0]!
    .replace(/\\/g, '/');
  if (/^node:/.test(raw)) return /^node:[\w/]+$/.test(raw) ? raw : null;
  const from = /(?:_next\/|\.next\/|node_modules\/|packages\/|apps\/web\/).*$/.exec(path);
  // An address that isn't a script, like a page's own inline code, can hold a link's token.
  return from && /^[\w./@+~()[\]%-]{1,240}$/.test(from[0]) ? from[0] : null;
}

const FRAMES = [
  // Chrome, Edge, Node: "at name (file:1:2)" or "at file:1:2".
  /^\s*at (?:async )?(?:((?:new )?[\w$.<>]{1,80}(?: \[as [\w$.]{1,40}\])?) )?\(?(\S+?):(\d+):(\d+)\)?$/,
  // Firefox and Safari: "name@file:1:2".
  /^\s*([\w$.<>/[\]]{0,80})@(\S+?):(\d+):(\d+)$/,
];

/** The stack as places in our code. Lines that aren't a place are left out, messages included. */
export function scrubStack(stack: string | undefined): Frame[] {
  const frames: Frame[] = [];
  for (const line of (stack ?? '').slice(0, 20_000).split('\n').slice(0, 60)) {
    const found = FRAMES.map((re) => re.exec(line)).find(Boolean);
    const filename = found && codePath(found[2]!);
    if (!found || !filename) continue;
    const name = found[1]?.trim();
    frames.push({
      filename,
      ...(name ? { function: name } : {}),
      lineno: Number(found[3]),
      colno: Number(found[4]),
      in_app: !/node_modules|^node:/.test(filename),
    });
  }
  // Sentry reads the oldest call first.
  return frames.slice(0, 40).reverse();
}

/** An error's class, when it looks like one. */
export function scrubType(name: unknown): string {
  return typeof name === 'string' && /^(?:[A-Z][A-Za-z]{0,50})?(?:Error|Exception)$/.test(name)
    ? name
    : 'Error';
}

/** A Postgres or network code found on the error or what caused it: 23505, ECONNREFUSED. */
export function errorCode(error: unknown): string | undefined {
  let at = error;
  for (let depth = 0; depth < 4 && at && typeof at === 'object'; depth++) {
    const code = (at as { code?: unknown }).code;
    if (typeof code === 'string' && /^(?:(?=.*\d)[0-9A-Z]{5}|E[A-Z_]{3,24})$/.test(code))
      return code;
    at = (at as { cause?: unknown }).cause;
  }
  return undefined;
}
