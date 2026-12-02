# digi.farm

[![CI](https://github.com/hiccup2367/Digi.farm/actions/workflows/ci.yml/badge.svg)](https://github.com/hiccup2367/Digi.farm/actions/workflows/ci.yml)

A digital twin for farms on [every.farm](https://every.farm/), the Cornell AgriTech and NASA Acres precision-agriculture platform.

digi.farm reads a farm's blocks, block data, satellite NDVI and field observations from the every.farm Developer API, builds a crop-and-soil model of every block, and runs the season forward through dozens of possible weather years. You can then ask it questions: what does a summer drought do to the North 40, how bad is a late-blight year on the potatoes, and where should an extra $100 go to get the most back. Results are drawn as a pixel-art farm (each tile is painted from the simulated state of that patch of ground) and can be written back into every.farm as a dataset and as block values.

The longer-term goal is to train neural networks on every.farm's growing archive and use them to correct the differential equations, not replace them. The Python package already has a working example of that.

![digi.farm running the demo farm](docs/screenshot.png)

## Quick start

```bash
npm install
npm test             # 21 engine, API and integration tests
npm run build       # rebuilds index.html (one self-contained file, also copied to dist/)
open index.html      # or just double-click it; no server needed
```

The app opens on a fictional demo farm near Seneca Lake, NY, shaped exactly like an every.farm export, so every feature works without an account.

To use your own farm, you need your own every.farm API token. There is no shared key: each user creates theirs in app.every.farm (account menu, API Tokens), with the `read` scope, plus `write` if you want forecasts sent back.

```bash
cp .env.example .env            # then paste your token into .env (git ignores it)

# live: serve the app through the local proxy, then click Connect on the Farm tab
npm run serve                   # http://localhost:8787, use that as the API base URL

# or snapshot: export once, then drop the file on the Farm tab
npm run export -- --list
npm run export -- --farm <farmId> --daymet > farm.bundle.json
```

`--daymet` pulls ten years of daily weather for the farm's own location from ORNL Daymet, which replaces the built-in Geneva, NY climate normals. Use it for any farm that is not in the Finger Lakes.

Python (for ML work):

```bash
cd python
pip install -e ".[ml,dev]"
pytest                          # parity with the JS engine, Gymnasium env, hybrid model
python -m digifarm.hybrid       # learns a missing heat effect inside the growth equation
```

## What is in the box

| Path | What it does |
| --- | --- |
| `src/engine/` | The model: weather generator, SIMPLE crop growth, water, nitrogen, disease, scenarios, ensembles, budget optimizer, training-data export |
| `src/everyfarm/` | API client, farm bundle export, header mapping (bundle to twin), write-back |
| `src/render/` | Procedural pixel sprites, the farm world, ensemble charts |
| `src/ui/` | The web app |
| `python/digifarm/` | Python port of the engine (bit-for-bit weather, matching yields), Gymnasium environment, hybrid neural ODE example, API client |
| `tools/` | `export-farm.mjs` (every.farm to bundle), demo farm builder, parameter and fixture sync |
| `proxy/server.mjs` | Zero-dependency local proxy that keeps your token out of the browser |
| `test/` | Node test suite, including a mock every.farm API |
| `index.html` | The built app, committed so the repo works by double-clicking (CI checks it is current) |
| `docs/` | Model equations, plug-in guide, data schema, ML roadmap |

## Put it online with GitHub Pages

The repo ships a workflow that builds the app and publishes it on every push to `main`. To turn it on, open the repository's Settings, then Pages, and set Source to "GitHub Actions".

```bash
git clone https://github.com/hiccup2367/Digi.farm.git
cd Digi.farm
```

The app then lives at https://hiccup2367.github.io/Digi.farm/. Pages is a static host, so the live every.farm connection there depends on the browser being allowed to call `api.every.farm`. The snapshot route (export, then drop the file) always works.

## How it plugs into every.farm

| every.farm | digi.farm uses it for |
| --- | --- |
| Blocks (Polygon / MultiPolygon footprints) | One model per block, area from geometry, map tiles |
| Block headers and values (`Crop`, `Plant Date`, `N Rate`, `Soil Texture`, `Hydrologic Group`, `Irrigated`, `Yield`...) | Crop choice, planting date, fertilizer, soil water capacity, runoff, irrigation, per-block calibration to yield history |
| Datasets with NDVI (from the Satellite Imagery plugin) | Within-block soil variation and in-season canopy correction |
| Collectors / datapoints (scouting, probes) | Disease severity, soil moisture and nitrate observations, assimilated on their date |
| `POST /v1/farms/:id/datasets` and `block-values:bulkUpsert` | Writing forecasts back: a colourable yield map and yearly P10/P50/P90 block values |

Header names are matched loosely ("N Rate (lb/ac)", "nitrogen rate" and "Total N" all work). Add your own labels in `examples/digifarm.config.json`. Details in [docs/EVERYFARM_PLUGIN.md](docs/EVERYFARM_PLUGIN.md).

## How accurate is it

Honest answer: good for the field crops it was calibrated on, indicative elsewhere.

- Crop growth is the SIMPLE model (Zhao et al. 2019), a published, peer-reviewed generic crop model calibrated in its paper on 14 crops. Water uses FAO-56 radiation and ET0 equations and the SCS curve number. Nitrogen uses published critical-N dilution curves.
- Cultivar parameters were calibrated so a normal Geneva, NY season gives typical regional yields (corn about 165 bu/ac, soybean 50, wheat 80, potato 300 cwt/ac). The test suite checks every crop lands within 20% of its target over 30 simulated seasons.
- When a block has a yield history in every.farm, the twin calibrates itself to that block (harvest index scaled, bounded to plus or minus 30%).
- Grapevine and all disease parameters are indicative. They need local calibration, and every.farm's vineyard data (cluster counts, scouting) is exactly what would do it.
- Corn, soybean and wheat prices are the USDA WASDE projections of November 10, 2026. Potato, tomato, grape and input prices are placeholders you should edit.

See [docs/MODEL.md](docs/MODEL.md) for every equation and where each number comes from.

## The ML direction

Every simulated day is a training row (weather, actions, state today, state tomorrow) in a fixed schema. Once every.farm holds a few seasons of measured states for a farm, the same schema carries real data. `python/digifarm/hybrid.py` shows the plan: a small network multiplies one term of the growth equation and is fitted by derivative matching. In the bundled test it recovers a hidden heat penalty from biomass curves alone and cuts biomass error from 14.5% to about 1% in a climate 3 C warmer than anything it trained on. A black-box model would not extrapolate like that. More in [docs/ML_ROADMAP.md](docs/ML_ROADMAP.md).

## Contributing

Bug reports with real field numbers are the most useful thing you can send. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup and the rules for model changes, and [SECURITY.md](SECURITY.md) for how tokens and farm data are handled. If you use digi.farm in research, [CITATION.cff](CITATION.cff) has the citation.

## License

MIT. The demo farm is fictional. every.farm is a Cornell AgriTech research platform; this project is an independent plug-in that uses its public Developer API.
