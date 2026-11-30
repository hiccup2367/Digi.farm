// Write simulation results back into every.farm so they show up on the farm map and in
// block data next to the observations. Needs a token with the `write` scope.
//
//   1. A dataset (FeatureCollection of block polygons with forecast properties) in a
//      "digi.farm" folder: colour it by yield_p50 in the every.farm map.
//   2. Block values via block-values:bulkUpsert, creating headers on first use. These are
//      year-dimensioned headers, so each season's forecast is kept.

export function resultsGeoJSON(twin, ens, { scenarioLabel, seasonYear }) {
  return {
    type: 'FeatureCollection',
    features: twin.blocks.map((b) => {
      const r = ens.blocks[b.id];
      return {
        type: 'Feature',
        geometry: b.geometry,
        properties: {
          block_id: b.id,
          block_name: b.name,
          crop: b.crop.name,
          scenario: scenarioLabel,
          season: seasonYear,
          yield_unit: b.crop.yield.unit,
          yield_p10: round(r.yield.p10, 1),
          yield_p50: round(r.yield.p50, 1),
          yield_p90: round(r.yield.p90, 1),
          profit_p50_usd: Math.round(r.profit.p50),
          peak_disease_p50: round(r.peakSeverity.p50, 3),
          water_stress_days_p50: Math.round(r.stressDays.p50),
          members: ens.members,
          model: 'digi.farm SIMPLE+ v0.1',
        },
      };
    }),
  };
}

export function resultsBlockValues(twin, ens, { seasonYear }) {
  const rows = [];
  for (const b of twin.blocks) {
    const r = ens.blocks[b.id];
    const period = String(seasonYear);
    rows.push({ block: b.id, header: `digi.farm yield P50 (${b.crop.yield.unit})`, period, value: round(r.yield.p50, 1) });
    rows.push({ block: b.id, header: `digi.farm yield P10 (${b.crop.yield.unit})`, period, value: round(r.yield.p10, 1) });
    rows.push({ block: b.id, header: `digi.farm yield P90 (${b.crop.yield.unit})`, period, value: round(r.yield.p90, 1) });
  }
  return rows;
}

export async function writeBack(client, twin, ens, { scenarioLabel, seasonYear, onLog = () => {} }) {
  const farmId = twin.farm.id;
  onLog('Creating results dataset');
  const ds = await client.createDataset(farmId, {
    name: `digi.farm forecast ${seasonYear} (${scenarioLabel})`,
    description: `Ensemble of ${ens.members} weather draws. Created by digi.farm.`,
    geojson: resultsGeoJSON(twin, ens, { scenarioLabel, seasonYear }),
  });
  onLog('Writing block values');
  const vals = await client.bulkUpsertBlockValues(farmId, { blockKey: 'id', createMissingHeaders: true, values: resultsBlockValues(twin, ens, { seasonYear }) });
  return { dataset: ds, values: vals };
}

function round(x, d) {
  const k = 10 ** d;
  return Math.round(x * k) / k;
}
