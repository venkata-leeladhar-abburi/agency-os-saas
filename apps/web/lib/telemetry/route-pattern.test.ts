import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clientFacing, routePattern } from './route-pattern';

describe('the kind of page, without the address', () => {
  it('takes out workspaces, link tokens, clients and record ids', () => {
    expect(routePattern('/w/kite-and-co/leads/0b9f3c1e-aaaa')).toBe('/w/[workspace]/leads/[id]');
    expect(routePattern('/p/kite-and-co/as/mitra')).toBe('/p/[workspace]/as/[client]');
    expect(routePattern('/p/kite/projects/clinic-web')).toBe('/p/[workspace]/projects/[id]');
    expect(routePattern('/pay/Zk3x-secret/pdf')).toBe('/pay/[token]/pdf');
    expect(routePattern('/proposal/Zk3x-secret')).toBe('/proposal/[token]');
    expect(routePattern('/invite/Zk3x-secret')).toBe('/invite/[token]');
  });
  it('drops the query and the part after #', () => {
    expect(routePattern('/sign-in?next=/w/kite&email=a@b.in')).toBe('/sign-in');
    expect(routePattern('/pricing#kite')).toBe('/pricing');
    expect(routePattern('/?x=1')).toBe('/');
  });
  it('hides a workspace or a token that is named like a page', () => {
    expect(routePattern('/w/pricing/leads')).toBe('/w/[workspace]/leads');
    expect(routePattern('/pay/new')).toBe('/pay/[token]');
  });
  it('hides anything it does not know', () => {
    expect(routePattern('/kite-and-co')).toBe('/[id]');
  });

  it('knows every page in app/, and gives its pattern exactly', () => {
    const pages: string[] = [];
    const walk = (dir: string, at: string[]) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) {
          if (e.name.startsWith('_') || e.name.startsWith('[...')) continue;
          walk(join(dir, e.name), e.name.startsWith('(') ? at : [...at, e.name]);
        } else if (/^(page|route)\.tsx?$/.test(e.name)) pages.push(`/${at.join('/')}`);
      }
    };
    walk(join(import.meta.dirname, '../../app'), []);
    expect(pages.length).toBeGreaterThan(40);
    for (const page of pages) {
      const address = page.replace(/\[\w+\]/g, 'kite-and-co-9');
      // Every record is [id] in a pattern, whatever its folder calls it.
      const expected = page.replace(/\[(?!workspace|token|client|screen)\w+\]/g, '[id]');
      expect(routePattern(address)).toBe(expected);
      expect(routePattern(address)).not.toContain('kite');
    }
  });

  it('knows which pages belong to an agency’s clients', () => {
    for (const path of ['/p/kite', '/f/kite', '/pay/x', '/proposal/x', '/invite/x'])
      expect(clientFacing(routePattern(path))).toBe(true);
    for (const path of ['/', '/pricing', '/privacy', '/w/kite/leads', '/sign-in'])
      expect(clientFacing(routePattern(path))).toBe(false);
  });
});
