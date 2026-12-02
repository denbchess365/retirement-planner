// Simple effective-rate taxes (PLAN §5.6). Rates are decimals.

/** Gross pre-tax withdrawal that nets `net` after ordinary tax (+10% penalty if `penalty`). */
export function grossUpPretax(net: number, tOrd: number, penalty: boolean): number {
  return net / (1 - tOrd - (penalty ? 0.1 : 0));
}

/** Gross taxable-account sale netting `net`: only the gain fraction is taxed at the LTCG rate. */
export function grossUpTaxable(net: number, gainFraction: number, ltcg: number): number {
  return net / (1 - gainFraction * ltcg);
}

/** Fraction of a gross withdrawal that is kept after tax, per tax treatment code. */
export function netFactor(kind: 'pretax' | 'taxable' | 'roth' | 'hsa', tOrd: number, gainFraction: number, ltcg: number, penalty: boolean): number {
  switch (kind) {
    case 'roth': return 1;
    case 'taxable': return 1 - gainFraction * ltcg;
    case 'pretax':
    case 'hsa': return Math.max(0.01, 1 - tOrd - (penalty ? 0.1 : 0));
  }
}
