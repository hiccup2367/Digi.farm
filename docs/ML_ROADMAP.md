# From simulator to learned model

The plan is to keep the differential equations and teach them, rather than replace them with a black box. every.farm is a good place to do that: it already stores block data by year, satellite indices on a common grid, and hand-collected observations, and it will keep collecting more.

## Stage 0: what works today

- **Shared schema.** Simulated transitions and (later) observed ones use the same row format (DATA_SCHEMA.md), so code written against synthetic data runs on real data.
- **Two engines that agree.** The JavaScript engine drives the app; the Python port reproduces its weather bit for bit and its yields to 1e-6 (`python/tests/test_parity.py`). Train in Python, deploy in the browser.
- **A hook in the equations.** `simulate(..., rue_multiplier=f)` (Python) and `hooks.rueMultiplier` (JS) let a learned function scale the growth term on every day.
- **A worked hybrid.** `python -m digifarm.hybrid` hides a heat penalty on radiation-use efficiency in the "truth", then fits a 2-layer network g(weather, state) so that f_mech · g matches observed daily growth. It recovers the curve (0.72 learned vs 0.69 true at 34 C) and cuts biomass error from 5.8% to 0.8% on held-out seasons and from 14.5% to 1.1% in a climate 3 C warmer than the training data.
- **An RL environment.** `digifarm.env.DigiFarmEnv` is a Gymnasium environment with weekly irrigation, nitrogen and fungicide decisions and a profit reward, for training management policies or testing optimizers.

## Stage 1: calibrate against every.farm history

- Pull yearly `Yield` values for every block and fit cultivar parameters (Tsum, HI, I50A, I50B) per farm or per region, Bayesian if possible, so the twin carries parameter uncertainty and not just weather uncertainty.
- Use NDVI time series from the Satellite Imagery plugin (Sentinel-2 / HLS) to fit canopy dynamics (I50A, I50B, fsolmax) per block.

## Stage 2: proper data assimilation

Replace nudging with an ensemble Kalman filter. The ensemble already exists (weather draws); add parameter perturbations and update states and parameters whenever NDVI, soil moisture or scouting data arrive. Hindcast skill on past seasons decides whether it is worth it.

## Stage 3: universal differential equations

Port the daily step to PyTorch or JAX so gradients flow through the whole season. Then:

- Fit neural corrections to individual terms: the RUE multiplier (VPD, heat, ozone), the transpiration demand, disease infection efficiency (where every.farm scouting is the label), and N mineralization.
- Keep each correction bounded (the demo uses 0.5 to 1.5) so the model cannot drift into non-physical territory.
- Run symbolic regression (PySR) on each learned term to turn it back into a readable equation that can go into MODEL.md.

## Stage 4: fast surrogates

Train neural operators or plain MLPs on millions of simulated seasons to answer "what if" questions in milliseconds, for field-scale maps on the every.farm grid and for optimizers that need many evaluations (for example, variable-rate N prescriptions written back as every.farm datasets).

## Ground rules

- Evaluate on held-out years and held-out farms, never on random days from the same seasons.
- Report P10 to P90 skill, not just mean error; decisions depend on the bad years.
- Keep the mechanistic baseline in every comparison. A learned model has to beat it to earn its place.
