// Crop parameter library.
//
// Growth parameters follow the SIMPLE crop model (Zhao et al., 2019, European Journal of
// Agronomy 104:97-106). Species parameters (Tbase, Topt, RUE, I50maxH, I50maxW, Theat,
// Text, SCO2, Swater) follow the published SIMPLE values where we could confirm them
// (for example maize RUE 2.10 g MJ-1 m-2). Cultivar parameters (Tsum, HI, I50A, I50B)
// were then CALIBRATED so a normal Geneva, NY season reproduces typical regional yields,
// which is exactly how SIMPLE is meant to be adapted to a new place.
// Every number here can be overridden per block from every.farm block headers.
//
// `provenance` records where each group of numbers came from so they can be audited.

export const CROPS = {
  corn: {
    id: 'corn',
    defaultSprays: 0,
    name: 'Corn (grain)',
    sprite: 'corn',
    plantMD: '05-05',
    Tsum: 1450, HI: 0.55, I50A: 380, I50B: 50,
    Tbase: 8, Topt: 28, RUE: 2.1, I50maxH: 100, I50maxW: 12, Theat: 34, Text: 50,
    SCO2: 0.01, Swater: 1.2, fsolmax: 0.95, initTT: 0, iniBio: 10,
    rootDepth: 1000,
    ncrit: { a: 3.4, b: 0.37 }, nUptakeMax: 6, legume: false, defaultN: 168,
    frostKill: -2,
    yield: { kind: 'grain', moisture: 0.155, lbPerUnit: 56, unit: 'bu/ac' },
    price: 4.6, priceUnit: '$/bu', baseCostPerAc: 480,
    disease: { name: 'Gray leaf spot', Tmin: 12, Topt: 27, Tmax: 33, rate: 0.3, latent: 10, fungEff: 0.8, residual: 14 },
    target: { yield: 165, note: 'typical Finger Lakes county average, bu/ac' },
    provenance: { growth: 'SIMPLE (Zhao et al. 2019) species values; Tsum/HI/I50 calibrated to NY', n: 'Plenet & Lemaire (1999) critical N curve', disease: 'indicative values, calibrate locally' },
  },
  soybean: {
    id: 'soybean',
    defaultSprays: 0,
    name: 'Soybean',
    sprite: 'soybean',
    plantMD: '05-20',
    Tsum: 1600, HI: 0.45, I50A: 450, I50B: 100,
    Tbase: 6, Topt: 26, RUE: 0.86, I50maxH: 100, I50maxW: 40, Theat: 32, Text: 45,
    SCO2: 0.07, Swater: 1.0, fsolmax: 0.95, initTT: 0, iniBio: 10,
    rootDepth: 900,
    ncrit: { a: 5.8, b: 0.33 }, nUptakeMax: 8, legume: true, defaultN: 0,
    frostKill: -1.5,
    yield: { kind: 'grain', moisture: 0.13, lbPerUnit: 60, unit: 'bu/ac' },
    price: 12.1, priceUnit: '$/bu', baseCostPerAc: 300,
    disease: { name: 'Septoria brown spot', Tmin: 10, Topt: 26, Tmax: 33, rate: 0.2, latent: 10, fungEff: 0.75, residual: 14 },
    target: { yield: 50, note: 'typical NY soybean yield, bu/ac' },
    provenance: { growth: 'SIMPLE-form parameters; Tsum/HI calibrated to NY', n: 'legume: fixation covers deficit', disease: 'indicative values' },
  },
  wheat: {
    id: 'wheat',
    defaultSprays: 1,
    name: 'Winter wheat',
    sprite: 'wheat',
    plantMD: '03-15', // green-up; fall growth enters through initTT and iniBio
    Tsum: 1950, HI: 0.3, I50A: 480, I50B: 200,
    Tbase: 0, Topt: 15, RUE: 1.24, I50maxH: 100, I50maxW: 25, Theat: 34, Text: 45,
    SCO2: 0.08, Swater: 0.4, fsolmax: 0.95, initTT: 400, iniBio: 500,
    rootDepth: 1000,
    ncrit: { a: 5.35, b: 0.442 }, nUptakeMax: 4, legume: false, defaultN: 90,
    frostKill: -12,
    yield: { kind: 'grain', moisture: 0.135, lbPerUnit: 60, unit: 'bu/ac' },
    price: 6.2, priceUnit: '$/bu', baseCostPerAc: 280,
    disease: { name: 'Septoria tritici blotch', Tmin: 5, Topt: 20, Tmax: 28, rate: 0.2, latent: 18, fungEff: 0.8, residual: 21 },
    target: { yield: 80, note: 'typical NY winter wheat yield, bu/ac' },
    provenance: { growth: 'SIMPLE wheat species values; cultivar values calibrated to NY', n: 'Justes et al. (1994) critical N curve', disease: 'indicative values' },
  },
  potato: {
    id: 'potato',
    defaultSprays: 6,
    name: 'Potato',
    sprite: 'potato',
    plantMD: '05-01',
    Tsum: 1800, HI: 0.63, I50A: 500, I50B: 400,
    Tbase: 4, Topt: 22, RUE: 1.3, I50maxH: 50, I50maxW: 30, Theat: 34, Text: 45,
    SCO2: 0.1, Swater: 0.4, fsolmax: 0.95, initTT: 0, iniBio: 10,
    rootDepth: 600,
    ncrit: { a: 5.04, b: 0.42 }, nUptakeMax: 5, legume: false, defaultN: 180,
    frostKill: -1.5,
    yield: { kind: 'fresh', dmFrac: 0.2, unit: 'cwt/ac' },
    price: 12, priceUnit: '$/cwt', baseCostPerAc: 2900,
    disease: { name: 'Late blight', Tmin: 7, Topt: 18, Tmax: 27, rate: 0.45, latent: 5, fungEff: 0.85, residual: 7, organLoss: 0.35 },
    target: { yield: 300, note: 'typical NY potato yield, cwt/ac' },
    provenance: { growth: 'SIMPLE-form parameters; calibrated to NY', n: 'critical N curve, approximate', disease: 'indicative values' },
  },
  tomato: {
    id: 'tomato',
    defaultSprays: 3,
    defaultIrrigationMm: 250, // drip-irrigated fresh market
    name: 'Tomato (fresh)',
    sprite: 'tomato',
    plantMD: '05-25',
    Tsum: 1500, HI: 0.47, I50A: 350, I50B: 300,
    Tbase: 6, Topt: 26, RUE: 1.0, I50maxH: 100, I50maxW: 5, Theat: 32, Text: 45,
    SCO2: 0.07, Swater: 2.5, fsolmax: 0.9, initTT: 100, iniBio: 30,
    rootDepth: 600,
    ncrit: { a: 4.53, b: 0.327 }, nUptakeMax: 4, legume: false, defaultN: 130,
    frostKill: 0,
    yield: { kind: 'fresh', dmFrac: 0.06, unit: 't/ac' },
    price: 300, priceUnit: '$/ton', baseCostPerAc: 6500,
    disease: { name: 'Early blight', Tmin: 10, Topt: 25, Tmax: 32, rate: 0.2, latent: 5, fungEff: 0.8, residual: 10, organLoss: 0.3 },
    target: { yield: 25, note: 'typical fresh-market tomato, tons/ac' },
    provenance: { growth: 'SIMPLE tomato-form parameters; calibrated', n: 'Tei et al. (2002) critical N curve', disease: 'indicative values' },
  },
  grape: {
    id: 'grape',
    defaultSprays: 4,
    name: 'Grapevine (juice/wine)',
    sprite: 'grape',
    plantMD: '04-01', // dormant until thermal time starts; perennial
    Tsum: 1200, HI: 0.62, I50A: 300, I50B: 400,
    Tbase: 10, Topt: 25, RUE: 1.2, I50maxH: 50, I50maxW: 10, Theat: 35, Text: 45,
    SCO2: 0.07, Swater: 0.6, fsolmax: 0.65, initTT: 0, iniBio: 20,
    rootDepth: 1200,
    ncrit: null, nUptakeMax: 0, legume: true, defaultN: 0,
    frostKill: -1,
    yield: { kind: 'fresh', dmFrac: 0.2, unit: 't/ac' },
    price: 275, priceUnit: '$/ton', baseCostPerAc: 2400,
    disease: { name: 'Downy mildew', Tmin: 10, Topt: 22, Tmax: 30, rate: 0.35, latent: 7, fungEff: 0.85, residual: 10, organLoss: 0.6 },
    target: { yield: 8, note: 'Concord-type juice grapes, tons/ac' },
    provenance: { growth: 'EXPERIMENTAL SIMPLE adaptation for a VSP-trained vine (fsolmax 0.65); calibrate with every.farm cluster counts', n: 'not modelled (reserve-driven)', disease: 'indicative values' },
  },
};

export const CROP_IDS = Object.keys(CROPS);

// Map free-text crop names (as farmers type them into every.farm headers) to crop ids.
const ALIASES = {
  corn: ['corn', 'maize', 'zea', 'field corn', 'grain corn'],
  soybean: ['soy', 'soybean', 'soybeans', 'glycine'],
  wheat: ['wheat', 'winter wheat', 'triticum'],
  potato: ['potato', 'potatoes', 'solanum tuberosum'],
  tomato: ['tomato', 'tomatoes'],
  grape: ['grape', 'grapes', 'vine', 'vineyard', 'vitis', 'concord', 'riesling', 'cabernet', 'chardonnay', 'pinot', 'niagara', 'catawba', 'cayuga', 'noiret', 'traminette', 'merlot', 'lemberger', 'gewurztraminer', 'vignoles'],
};

export function resolveCropId(text) {
  if (!text) return null;
  const t = String(text).toLowerCase();
  for (const [id, words] of Object.entries(ALIASES)) {
    if (words.some((w) => t.includes(w))) return id;
  }
  return null;
}

export function cropWithOverrides(id, overrides = {}) {
  const base = CROPS[id];
  if (!base) throw new Error(`Unknown crop ${id}`);
  return {
    ...base,
    ...overrides,
    disease: { ...base.disease, ...(overrides.disease || {}) },
    yield: { ...base.yield },
  };
}

// kg/ha dry matter of the harvested organ -> market units per acre
export function toMarketUnits(crop, dmKgHa) {
  const LB_PER_KGHA = 0.892179; // lb/ac per kg/ha
  const y = crop.yield;
  if (y.kind === 'grain') return (dmKgHa / (1 - y.moisture)) * LB_PER_KGHA / y.lbPerUnit;
  const fresh = dmKgHa / y.dmFrac; // kg/ha fresh
  if (y.unit === 'cwt/ac') return (fresh * LB_PER_KGHA) / 100;
  return (fresh * LB_PER_KGHA) / 2000; // short tons per acre
}

export function fromMarketUnits(crop, units) {
  return units / toMarketUnits(crop, 1);
}

/** Typical management for a crop when a block carries no management headers. */
export function defaultManagement(crop) {
  return {
    plantingDate: crop.plantMD,
    nRate: crop.defaultN,
    autoIrrigation: crop.defaultIrrigationMm
      ? { allowanceMm: crop.defaultIrrigationMm, triggerFrac: 0.5, amountMm: 20 }
      : null,
    autoFungicide: crop.defaultSprays ? { sprays: crop.defaultSprays, riskThreshold: 3 } : null,
    nEvents: [],
    irrigationEvents: [],
    fungicideEvents: [],
  };
}
