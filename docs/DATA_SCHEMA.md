# Data formats

## Farm bundle: `digifarm.bundle/v1`

The single input contract. Produced by `tools/export-farm.mjs`, the live connector, or the GeoJSON importer.

```jsonc
{
  "schema": "digifarm.bundle/v1",
  "source": "every.farm",
  "exportedAt": "2026-11-13T18:00:00Z",
  "farm": { "id": "abc123", "name": "Home Farm", "geolocation": { "lat": 42.86, "lng": -76.99 } },
  "blockHeaders": [
    { "id": "h_crop", "label": "Crop", "type": "Select", "unit": null, "timeDimension": "year" }
  ],
  "blocks": [
    {
      "id": "blk_1",
      "name": "North 40",
      "description": "",
      "area": 154000,                       // m2, or null (computed from geometry)
      "geometry": { "type": "Polygon", "coordinates": [[[-76.99, 42.86], "..."]] },  // EPSG:4326
      "properties": {},
      "values": [
        { "header": "h_crop", "label": "Crop", "unit": null, "period": "2026", "value": "Corn" },
        { "header": "h_yield", "label": "Yield", "unit": "bu/ac", "period": "2024", "value": 175 }
      ]
    }
  ],
  "observations": [
    { "id": "dp1", "collectorId": "c1", "collectorName": "Scouting",
      "lat": 42.861, "lng": -76.992, "date": "2026-07-24",
      "fields": { "disease_severity_pct": 3 } }
  ],
  "ndvi": [ { "lng": -76.99, "lat": 42.86, "value": 0.78, "date": "2026-07-15" } ],
  "weather": { "source": "daymet", "daily": [ { "date": "2025-07-01", "tmax": 28.1, "tmin": 15.2, "prcp": 0, "srad": 24.3 } ] }
}
```

`period` follows every.farm: `YYYY` or `YYYY-Sxx` for time-dimensioned headers, null for static ones. Weather `srad` is MJ m-2 day-1 (Daymet W/m2 times daylength / 1e6).

## Training rows

Exported from the Data & ML tab or `trainingRows()` in `src/engine/export.js`. One row per block, weather draw and growing day: a transition from t to t+1.

| Column | Meaning | Units |
| --- | --- | --- |
| farm_id, block_id, crop, scenario, member, date | keys | |
| awc | plant-available water fraction | 0 to 1 |
| tmax, tmin, prcp, srad, et0 | forcing on day t | C, C, mm, MJ/m2, mm |
| irr, spray | actions on day t | mm, 0/1 |
| tt_t, tt_t1 | thermal time | C day |
| fsolar_t, fsolar_t1 | light captured by healthy canopy | 0 to 1 |
| biomass_t, biomass_t1 | dry biomass | kg/ha |
| wfrac_t, wfrac_t1 | soil water / capacity | ratio |
| nsoil_t, nsoil_t1 | soil mineral N | kg/ha |
| nni_t, nni_t1 | nitrogen nutrition index | ratio |
| sev_t, sev_t1 | disease severity | 0 to 1 |
| canopyLoss_t, canopyLoss_t1 | frost/hail damage | 0 to 1 |
| dB | biomass growth on t+1 | kg/ha/day |

When real every.farm time series replace simulated ones, columns that cannot be observed are left empty; the hybrid training code only needs the ones it fits against.

## Forecast GeoJSON

Written back to every.farm and offered on the Data tab. One Feature per block with the block's polygon and properties `block_id, block_name, crop, scenario, season, yield_unit, yield_p10, yield_p50, yield_p90, profit_p50_usd, peak_disease_p50, water_stress_days_p50, members, model`.
