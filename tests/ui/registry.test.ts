import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ASSUMPTIONS } from '../../src/model/assumptionsRegistry';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(tsx?|ts)$/.test(n) ? [p] : [];
  });
}

describe('assumptions registry', () => {
  const root = join(__dirname, '../../src/ui');
  const used = new Set<string>();
  for (const f of walk(root)) {
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(/(?:<AssumptionChip\s+id|\bchip)=["']([\w.]+)["']/g)) used.add(m[1]);
  }

  it('finds chip usages in src/ui', () => {
    expect(used.size).toBeGreaterThan(30);
  });

  it('every chip id used in src/ui exists in the registry', () => {
    const missing = [...used].filter((id) => !(id in ASSUMPTIONS));
    expect(missing).toEqual([]);
  });

  it('every entry is complete', () => {
    for (const [id, a] of Object.entries(ASSUMPTIONS)) {
      expect(a.label, id).toBeTruthy();
      expect(a.explanation.length, id).toBeGreaterThan(30);
      expect(a.source, id).toBeTruthy();
      expect(typeof a.defaultNote, id).toBe('string');
      if (a.verifyUrl) expect(a.verifyUrl, id).toMatch(/^https:\/\//);
    }
  });

  it('covers the key seeded figures with sources', () => {
    expect(ASSUMPTIONS.irsLimits.source).toMatch(/verify at irs\.gov/);
    expect(ASSUMPTIONS.partB.source).toMatch(/202\.90/);
    expect(ASSUMPTIONS.rmdAges.source).toMatch(/SECURE 2\.0/);
    expect(ASSUMPTIONS.glidePath.explanation).toMatch(/generic, industry-typical approximation/);
    expect(ASSUMPTIONS.proxies.explanation).toMatch(/TIPS ≈ 3-month T-bills/);
  });
});
