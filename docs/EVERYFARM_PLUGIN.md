# Plugging digi.farm into every.farm

This is the practical guide: how data gets from your every.farm account into the twin and back again.

## 1. Make a token

In [app.every.farm](https://app.every.farm), open the account menu and choose API Tokens.

- `read` is enough to build a twin.
- Add `write` if you want forecasts sent back into the farm.
- You can restrict a token to particular farms and give it an expiry. The token is shown once, so copy it then.

every.farm allows 60 requests a minute and 10,000 a day per token. The client waits and retries automatically when it hits the per-minute limit and stops on the daily one. A typical farm export uses about two requests per block plus a handful more.

## 2. Get the farm in

There are three routes. They all produce the same thing: a farm bundle (`digifarm.bundle/v1`, see DATA_SCHEMA.md).

### Snapshot (recommended)

```bash
export EVERYFARM_TOKEN=efv_...
node tools/export-farm.mjs --list
node tools/export-farm.mjs --farm <farmId> \
    --daymet --years 2015-2025 \
    --ndvi <datasetId> --ndvi-date 2026-07-15 \
    --collector <scoutingCollectorId> \
    > farm.bundle.json
```

Drop `farm.bundle.json` on the Farm tab. Snapshots are reproducible (keep the file next to any results), work offline, and work in the hosted artifact view, which cannot reach other websites.

### Live, through the local proxy

```bash
npm run build
EVERYFARM_TOKEN=efv_... node proxy/server.mjs
```

Open http://localhost:8787, put `http://localhost:8787` in the API base URL box and press Connect. The proxy adds the token on the server side, so leave the token box empty.

### Live, direct

If you host `index.html` (for example on GitHub Pages) somewhere the browser is allowed to call `api.every.farm`, paste the base URL and token into the Farm tab. The token lives only in that tab's memory.

## 3. What the plug-in reads

| API call | Used for |
| --- | --- |
| `GET /v1/farms/:id` | farm name and location (Daymet lookup, sun angle) |
| `GET /v1/farms/:id/block-headers` | header ids, labels, units |
| `GET /v1/farms/:id/blocks` and `GET /v1/blocks/:id?include=headerValues` | block geometry, area |
| `GET /v1/blocks/:id/values` | every header value, including yearly ones |
| `GET /v1/datasets/:id/geojson` | NDVI points or polygons |
| `GET /v1/collectors/:id/datapoints` | scouting and sensor observations (paged with `start_after`) |

Geometry comes from each block's footprint. If a footprint is missing, the exporter falls back to the farm's signed `blocksGeoJsonURL`.

### Header mapping

Your farm's headers are matched to model inputs by label, ignoring case, punctuation and unit suffixes:

| Model input | Labels recognised | Notes |
| --- | --- | --- |
| crop | Crop, Crop Type, Commodity, Cultivar, Variety | Grape variety names (Concord, Riesling, Cabernet...) map to grapevine |
| planting date | Plant Date, Planting Date, Sowing Date, Seeding Date | ISO, `MM/DD` or `MM-DD` |
| N rate | N Rate, Nitrogen, Nitrogen Rate, Total N | lb/ac unless the unit says kg |
| water capacity | AWC, Available Water Capacity, Water Holding Capacity | fraction, percent, or in/ft |
| soil texture | Soil Texture, Texture, Soil Type | USDA classes to AWC |
| runoff | Hydrologic Group, HSG | A to D to curve number |
| irrigation | Irrigated, Irrigation | yes / no / drip / pivot |
| yield history | Yield, Historical Yield | yearly values; used for self-calibration |
| root depth | Root Depth, Soil Depth | in, cm, mm or m |
| sprays | Fungicide Sprays, Spray Count | risk-timed sprays per season |
| Tsum | Tsum, GDD to Maturity | overrides the cultivar's thermal time |

Unmatched blocks still run with crop defaults, and the Farm tab shows which headers were used for each block. To add your own labels, copy `examples/digifarm.config.json`, extend it, and pass it as `buildTwin(bundle, config)`.

### Observations

Collector fields are picked up by name: anything containing NDVI, soil moisture / VWC, severity / disease, or nitrate / NO3. Percentages are converted to fractions. Each observation is assigned to the block it falls inside and nudges the model on its date in a hindcast of that season.

## 4. Sending results back

From the Data & ML tab (or `writeBack()` in `src/everyfarm/writeback.js`), with a write token:

1. `POST /v1/farms/:id/datasets` creates "digi.farm forecast 2027 (Summer drought)", a FeatureCollection of block polygons with `yield_p10`, `yield_p50`, `yield_p90`, `profit_p50_usd`, `peak_disease_p50` and `water_stress_days_p50`. Colour it by `yield_p50` in the every.farm map.
2. `POST /v1/farms/:id/block-values:bulkUpsert` writes "digi.farm yield P10 / P50 / P90 (unit)" as year-dimensioned headers, creating them the first time. Each season's forecast stays next to the recorded yields, which is what makes forecast verification (and later training) possible.

## 5. Things to check against your own account

The public docs describe endpoints and fields but not every response shape. The normalizers in `src/everyfarm/bundle.js` accept lists and maps for header values and several datapoint layouts. If something does not come through, `GET /v1/openapi.json` is the authoritative schema, and `test/everyfarm-mock.test.js` is the place to add a sample response.
