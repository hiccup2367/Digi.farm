# Contributing

Thanks for helping. The most useful contributions are field data that shows where the model is wrong, and fixes that make it less wrong.

## Setup

```bash
npm install
npm test                      # JavaScript engine, every.farm client, integration
npm run build                 # rebuilds index.html
cd python && pip install -e ".[ml,dev]" && pytest
```

Node 18 or newer and Python 3.10 or newer.

## How the code is laid out

- `src/engine/` is the reference model. Change equations here first.
- `python/digifarm/` mirrors it line for line. If you change the model, change both, then run `npm run params && npm run fixtures` so the parity test compares against the new JavaScript output.
- `src/everyfarm/` talks to the every.farm API. New response shapes go into the normalizers in `bundle.js`, with a sample added to `test/everyfarm-mock.test.js`.
- `src/render/` and `src/ui/` are the app.

## Rules for model changes

1. Cite a source for every new equation or parameter in `docs/MODEL.md`. If a number is a guess, say so in the code and the docs.
2. Keep the calibration test passing (`baseline yields sit near regional targets`). If you recalibrate, say which data you used.
3. Run the app and look at it. The pixel farm is a direct readout of the model, so odd behaviour often shows up there first.

## Before opening a pull request

- `npm test`, `npm run build` and `pytest python/tests` all pass.
- `index.html` is rebuilt and committed if anything in `src/` changed (CI checks this).
- No tokens, `.env` files or private farm exports in the diff.
