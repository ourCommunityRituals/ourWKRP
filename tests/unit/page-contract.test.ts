// Page contract (OW-268 story 1b): one YAML file says what every page must meet.
// This test reads it. A page with no row fails. A rule id that is not defined fails.
// A rule the page does not meet must be listed in known_gaps (so a gap is never silent),
// and a known_gap that is now met must be removed (so the list can only shrink).
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import yaml from 'js-yaml';

const root = join(__dirname, '..', '..');
const contract = yaml.load(readFileSync(join(root, 'docs', 'page-contract.yaml'), 'utf-8')) as {
  schema_version: number;
  rules: Record<string, { text: string; checked_by: string }>;
  products: { ow: { pages: Array<{ id: string; rules: string[]; known_gaps?: Array<{ rule: string; story: string }>; excused?: Array<{ rule: string; why: string }> }> } };
};
const pages = contract.products.ow.pages;
const templates = readdirSync(join(root, 'src', 'templates'))
  .filter((f) => f.endsWith('.html'))
  .map((f) => f.replace(/\.html$/, ''));

// Rules this test can judge from the template text. The others name the check that owns them.
const STATIC: Record<string, (html: string) => boolean> = {
  one_h1: (h) => (h.match(/<h1[\s>]/g) ?? []).length === 1,
  main_landmark: (h) => (h.match(/<main[\s>]/g) ?? []).length === 1 && /<main[^>]*\bid="main"/.test(h),
  skip_link: (h) => /<a[^>]*class="skip-link"[^>]*href="#main"|<a[^>]*href="#main"[^>]*class="skip-link"/.test(h),
  lang: (h) => /<html[^>]*\blang="[a-z-]+"/.test(h),
};

describe('page contract', () => {
  it('is schema version 1 and every rule names the check that owns it', () => {
    expect(contract.schema_version).toBe(1);
    for (const [id, r] of Object.entries(contract.rules)) {
      expect(r.text, id).toBeTruthy();
      expect(r.checked_by, id).toBeTruthy();
    }
  });

  it('has a row for every template, and no row without a template', () => {
    expect(pages.map((p) => p.id).sort()).toEqual([...templates].sort());
  });

  it('uses only defined rule ids', () => {
    for (const p of pages) {
      for (const r of [...p.rules, ...(p.known_gaps ?? []).map((g) => g.rule), ...(p.excused ?? []).map((e) => e.rule)]) {
        expect(Object.keys(contract.rules), `${p.id}: ${r}`).toContain(r);
      }
    }
  });

  for (const p of pages) {
    it(`${p.id}: unmet static rules are exactly its known gaps`, () => {
      const html = readFileSync(join(root, 'src', 'templates', `${p.id}.html`), 'utf-8');
      const gaps = new Set((p.known_gaps ?? []).map((g) => g.rule));
      const excused = new Set((p.excused ?? []).map((e) => e.rule));
      const unmet = p.rules.filter((r) => STATIC[r] && !excused.has(r) && !STATIC[r](html)).sort();
      expect(unmet, `${p.id}: gaps must be listed, and fixed ones removed`).toEqual([...gaps].sort());
      for (const g of p.known_gaps ?? []) expect(g.story, `${p.id}/${g.rule}`).toMatch(/^OW-\d+$/);
      for (const e of p.excused ?? []) expect(e.why.length, `${p.id}/${e.rule}`).toBeGreaterThan(10);
    });
  }
});
