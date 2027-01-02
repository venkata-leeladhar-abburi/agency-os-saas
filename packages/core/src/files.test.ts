import { describe, expect, it } from 'vitest';
import {
  cleanFileName,
  FILE_ACCEPT,
  FILE_MIMES,
  fileMime,
  fileProblem,
  formatBytes,
  MAX_FILE_BYTES,
  opensInBrowser,
} from './files';

describe('files', () => {
  it('works out the type from the ending, and takes nothing that runs', () => {
    expect(fileMime('Logo final.PNG')).toBe('image/png');
    expect(fileMime('plan.v2.pdf')).toBe('application/pdf');
    for (const no of ['page.html', 'run.exe', 'a.js', 'a.pdf.sh', 'noending', 'x.constructor', ''])
      expect(fileMime(no)).toBeNull();
    expect(FILE_ACCEPT).toContain('.docx');
    expect(FILE_MIMES).not.toContain('text/html');
  });

  it('opens only pictures and PDFs in the browser', () => {
    expect(opensInBrowser('application/pdf')).toBe(true);
    expect(opensInBrowser('image/svg+xml')).toBe(false);
    expect(opensInBrowser('text/plain')).toBe(false);
  });

  it('cleans names', () => {
    expect(cleanFileName('C:\\fake\\Logo  final.png')).toBe('Logo final.png');
    expect(cleanFileName('../../etc/a.txt')).toBe('a.txt');
    expect(cleanFileName('inv\u202Egnp.pdf\n')).toBe('invgnp.pdf');
    const long = cleanFileName(`${'x'.repeat(300)}.pdf`);
    expect(long).toHaveLength(180);
    expect(long.endsWith('.pdf')).toBe(true);
    expect(cleanFileName('y'.repeat(300))).toHaveLength(180);
    expect(cleanFileName('लोगो.png')).toBe('लोगो.png');
  });

  it('says sizes', () => {
    expect([1, 900, 2048, 1_468_006, 50 * 1024 * 1024, 3 * 1024 ** 3].map(formatBytes)).toEqual([
      '1 byte',
      '900 bytes',
      '2 KB',
      '1.4 MB',
      '50 MB',
      '3 GB',
    ]);
  });

  it('says what to do about a file that can’t be sent', () => {
    expect(fileProblem({ name: 'a.pdf', size: MAX_FILE_BYTES })).toBeNull();
    expect(fileProblem({ name: 'a.pdf', size: MAX_FILE_BYTES + 1024 * 1024 })).toMatch(/51 MB/);
    expect(fileProblem({ name: 'a.pdf', size: 0 })).toMatch(/empty/);
    expect(fileProblem({ name: 'a.exe', size: 5 })).toMatch(/zip/);
    expect(fileProblem({ name: ' / ', size: 5 })).toMatch(/Rename/);
  });
});
