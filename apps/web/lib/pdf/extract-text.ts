// Tests only. Reads the text out of a PDF the way a reader does when you copy from it: each
// glyph drawn on the page is looked up in its font's ToUnicode table. Covers what react-pdf
// writes (compressed streams, embedded fonts with two-byte glyph numbers), not every PDF.
//
// It is as strict as the strictest readers. A joined glyph (ff, fi, fl) stands for two letters,
// which pdfkit writes with a space between them: <0066 0069>. The PDF standard allows the
// space, and Preview reads it, but some readers stop there and lose the second letter. So does
// this one.
import { inflateSync } from 'node:zlib';

/** The text drawn on every page, in drawing order, one line per run of glyphs. */
export function extractPdfText(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const objects = new Map<string, { dict: string; stream: string | null }>();
  for (const m of raw.matchAll(/(?:^|\n)(\d+) 0 obj\n([\s\S]*?)\nendobj/g)) {
    const body = m[2]!;
    const at = body.indexOf('stream\n');
    let stream: string | null = null;
    if (at >= 0) {
      const bytes = Buffer.from(body.slice(at + 7, body.lastIndexOf('\nendstream')), 'latin1');
      stream = (/\/FlateDecode/.test(body.slice(0, at)) ? inflateSync(bytes) : bytes).toString(
        'latin1',
      );
    }
    objects.set(m[1]!, { dict: at >= 0 ? body.slice(0, at) : body, stream });
  }

  // Font name on the page (F1) → glyph number → the characters it stands for.
  const fonts = new Map<string, Map<number, string>>();
  for (const { dict } of objects.values())
    for (const [, name, ref] of dict.matchAll(/\/(F\d+) (\d+) 0 R/g)) {
      const table = /\/ToUnicode (\d+) 0 R/.exec(objects.get(ref!)?.dict ?? '')?.[1];
      fonts.set(name!, readToUnicode((table && objects.get(table)?.stream) || ''));
    }

  const out: string[] = [];
  for (const { dict } of objects.values()) {
    if (!/\/Type \/Page\b/.test(dict)) continue;
    for (const [, ref] of dict.matchAll(/\/Contents (\d+) 0 R/g)) {
      let font = new Map<number, string>();
      for (const m of (objects.get(ref!)?.stream ?? '').matchAll(
        /\/(F\d+) [\d.]+ Tf|\[([^\]]*)\] TJ/g,
      )) {
        if (m[1]) font = fonts.get(m[1]) ?? new Map();
        else
          out.push(
            [...m[2]!.matchAll(/<([0-9a-f]+)>/gi)]
              .flatMap(([, hex]) => hex!.match(/.{4}/g) ?? [])
              .map((glyph) => font.get(parseInt(glyph, 16)) ?? '\uFFFD')
              .join(''),
          );
      }
    }
  }
  return out.join('\n');
}

const utf16 = (hex: string) =>
  String.fromCharCode(...(hex.match(/.{4}/g) ?? []).map((h) => parseInt(h, 16)));

function readToUnicode(cmap: string): Map<number, string> {
  const map = new Map<number, string>();
  // Ranges written as <first> <last> [<text> <text> …].
  for (const [, first, list] of cmap.matchAll(/<([0-9a-f]+)> <[0-9a-f]+> \[([^\]]*)\]/gi))
    [...list!.matchAll(/<([0-9a-f]*)[^>]*>/gi)].forEach(([, hex], i) =>
      map.set(parseInt(first!, 16) + i, utf16(hex!)),
    );
  return map;
}
