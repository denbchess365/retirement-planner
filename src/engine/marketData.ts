// Bundled historical market dataset (data/market/returns.json, built by
// scripts/build-market-data.mjs). The engine itself stays pure and receives
// MarketData as a parameter; this module is the only place the JSON is imported.

import returns from '../../data/market/returns.json';
import { loadMarket } from './market';
import type { MarketData, ReturnsFile } from './types';

/** Identifies the dataset vintage (Damodaran file date, French CRSP vintage, retrieval date). */
export const MARKET_DATA_VERSION: string = returns.version;

let cached: MarketData | undefined;

/** Parsed, validated market data (memoized). */
export function getMarket(): MarketData {
  return (cached ??= loadMarket(returns as unknown as ReturnsFile));
}
