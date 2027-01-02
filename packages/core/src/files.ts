/** Files (M21): which ones are taken, how big, who sees them and how they're described. */
export const FILE_SUBJECTS = ['client', 'project', 'task', 'invoice'] as const;
export type FileSubject = (typeof FILE_SUBJECTS)[number];

export const FILE_VISIBILITIES = ['internal', 'client'] as const;
export type FileVisibility = (typeof FILE_VISIBILITIES)[number];
export const FILE_VISIBILITY_LABELS: Record<FileVisibility, string> = {
  internal: 'Team only',
  client: 'Client can see it',
};

/** 50 MB a file (build-specs.md, M21). */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
/** A signed link to a file, or to send one, works for this long. */
export const FILE_LINK_SECONDS = 10 * 60;
export const FILE_NAME_MAX = 180;

/**
 * What can be sent, by file ending: documents, pictures, design files, fonts, sound and video.
 * Anything that runs (programs, scripts, web pages) isn't taken. The type is worked out from the
 * ending here, never taken from the sender.
 */
const TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  rtf: 'application/rtf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  svg: 'image/svg+xml',
  ai: 'application/postscript',
  eps: 'application/postscript',
  psd: 'image/vnd.adobe.photoshop',
  fig: 'application/octet-stream',
  sketch: 'application/octet-stream',
  indd: 'application/octet-stream',
  zip: 'application/zip',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
};

export const FILE_ENDINGS: readonly string[] = Object.keys(TYPES);
/** For a file input's `accept`. */
export const FILE_ACCEPT = FILE_ENDINGS.map((e) => `.${e}`).join(',');
/** The types a bucket takes. */
export const FILE_MIMES: readonly string[] = [...new Set(Object.values(TYPES))];

const ending = (name: string) => /\.([a-z0-9]+)$/i.exec(name.trim())?.[1]?.toLowerCase() ?? '';

/** The type for a file's name, or null when that kind isn't taken. */
export function fileMime(name: string): string | null {
  const e = ending(name);
  return Object.hasOwn(TYPES, e) ? TYPES[e]! : null;
}

/** Pictures and PDFs open in the browser; everything else is saved. SVGs can hold scripts: saved. */
export const opensInBrowser = (mime: string) =>
  ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime);

/** A name safe to show and to save under: one line, no folders, no control characters. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).at(-1) ?? '';
  const clean = [...base]
    // Control characters, and the marks that make text read right to left.
    .filter((c) => !/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(c))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= FILE_NAME_MAX) return clean;
  const e = ending(clean);
  return e ? `${clean.slice(0, FILE_NAME_MAX - e.length - 1)}.${e}` : clean.slice(0, FILE_NAME_MAX);
}

/** "1.4 MB": whole numbers up to KB, one decimal from MB. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const [n, unit] = bytes < 1024 ** 3 ? [bytes / 1024 ** 2, 'MB'] : [bytes / 1024 ** 3, 'GB'];
  return `${Number(n.toFixed(1))} ${unit}`;
}

/** What's wrong with a file before it's sent, with what to do about it; null when it's fine. */
export function fileProblem(file: { name: string; size: number }): string | null {
  const name = cleanFileName(file.name);
  if (!name) return 'This file has no name. Rename it and try again.';
  if (!fileMime(name))
    return 'This kind of file can’t be added. Use a document, picture, video or design file, or put it in a zip.';
  if (file.size <= 0) return 'This file is empty. Choose another one.';
  if (file.size > MAX_FILE_BYTES)
    return `This file is ${formatBytes(file.size)}. Files can be up to 50 MB: make it smaller, or send a link to it in a message.`;
  return null;
}
