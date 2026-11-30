// Farm economics. Prices for corn, soybeans and wheat are USDA season-average farm price
// projections from the November 10, 2026 WASDE (2026/27 marketing year). Everything else
// is an editable placeholder: check local quotes before using results for decisions.

import { toMarketUnits } from './crops.js';

export const HA_PER_AC = 0.404686;
export const LB_PER_KG = 2.20462;

export const DEFAULT_COSTS = {
  nPricePerLb: 0.62, // $/lb N (urea-equivalent); placeholder
  nApplicationPerAc: 8, // $/ac for a sidedress pass; placeholder
  irrigationPerAcIn: 15, // $/acre-inch pumped (energy + labor); placeholder
  sprayPerAc: 36, // $/ac fungicide product + application; placeholder
};

export const PRICE_SOURCE = 'USDA WASDE, Nov 10 2026 (corn $4.60/bu, soybeans $12.10/bu, wheat $6.20/bu); other crops are placeholders';

/**
 * Per-acre and whole-block economics of one simulated outcome.
 * baseCostPerAc covers everything except the inputs modelled explicitly
 * (nitrogen, irrigation water, fungicide), which are costed from the simulation.
 */
export function blockEconomics({ crop, result, acres, costs = DEFAULT_COSTS, price = crop.price }) {
  const unitsPerAc = toMarketUnits(crop, result.yieldDM);
  const revenuePerAc = unitsPerAc * price;
  const T = result.totals;
  const nLb = T.nFert * 0.892179; // kg/ha -> lb/ac
  const irrIn = T.irr / 25.4;
  const inputs = nLb * costs.nPricePerLb + irrIn * costs.irrigationPerAcIn + T.sprays * costs.sprayPerAc;
  const costPerAc = crop.baseCostPerAc + inputs;
  return {
    unitsPerAc,
    revenuePerAc,
    inputsPerAc: inputs,
    costPerAc,
    profitPerAc: revenuePerAc - costPerAc,
    revenue: revenuePerAc * acres,
    profit: (revenuePerAc - costPerAc) * acres,
  };
}
