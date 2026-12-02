// Internal asset-class indexing used by the engine's typed arrays.
import { BASE_ASSET_CLASSES, type BaseAssetClass } from '../model/schema';

/** Columns 0..6 = BASE_ASSET_CLASSES order; column 7 = company stock. */
export const NB = BASE_ASSET_CLASSES.length; // 7
export const COMPANY = NB;                    // 7
export const NC = NB + 1;                     // 8
export const C_US_LARGE = 0, C_US_SMALL = 1, C_INTL = 2, C_EM = 3, C_BONDS = 4, C_TIPS = 5, C_CASH = 6;

export function baseClassIndex(c: BaseAssetClass): number {
  return BASE_ASSET_CLASSES.indexOf(c);
}
