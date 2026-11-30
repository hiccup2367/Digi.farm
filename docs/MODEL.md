# The digi.farm model

Each block, and each soil class inside a block, is a small system of coupled daily equations driven by weather. They are integrated with a one-day explicit Euler step, the same way SIMPLE, DSSAT and APSIM step their crop modules. The reference implementation is `src/engine/model.js`; `python/digifarm/model.py` is a line-by-line port and the parity test keeps them equal.

Below, "SIMPLE" means the published model, and "extension" means something digi.farm adds on top.

## State variables

| Symbol | Meaning | Units |
| --- | --- | --- |
| TT | thermal time since planting (or green-up) | C day |
| B | above-ground dry biomass | kg/ha |
| I50B | senescence parameter, grows under heat and drought stress | C day |
| W | plant-available water in the root zone | mm |
| N_soil | mineral N in the root zone | kg/ha |
| N_plant | N in the crop | kg/ha |
| S | diseased share of the canopy | 0 to 1 |
| L | latent infections (a queue the length of the latent period) | 0 to 1 |
| C_loss | canopy lost to frost or hail, regrowing | 0 to 1 |

## Weather

Real weather comes from Daymet when the farm bundle carries it. Otherwise a stochastic generator in the style of Richardson (1981) produces as many seasons as you ask for:

- Rain occurrence is a two-state Markov chain whose stationary wet-day frequency equals the monthly normal (persistence p11 minus p01 = 0.25).
- Rain amount is gamma distributed with shape 0.75, scaled so the monthly mean matches the normal.
- Tmax and Tmin are daily-interpolated normals plus correlated AR(1) anomalies (lag-1 correlation 0.65, SD 3.6 and 3.1 C, max/min correlation 0.6). Wet days are 1.6 C cooler in the afternoon and 0.6 C warmer at night, with a matching dry-day offset so the long-run means hold.
- Extraterrestrial radiation Ra follows FAO-56 equations 21 to 25. Solar radiation uses the Hargreaves radiation formula (FAO-56 eq. 50, kRs = 0.16), capped at clear-sky radiation (eq. 37). Reference ET uses Hargreaves and Samani (FAO-56 eq. 52).

The test suite checks the generator against June to August normals (temperature within 1.2 C, rainfall within 18%) and checks Ra against FAO-56 worked example 8.

The built-in normals are rounded 1991 to 2020 values for Geneva, NY. They are a demo default. For any real farm, export with `--daymet`.

## Crop growth (SIMPLE)

```
dB/dt  = 10 · RUE · f_solar,eff · Rs · f(CO2) · f(T) · min(f(heat), f(water)) · f(N) · f(waterlog)
f_solar = min( fmax / (1 + exp(-0.01 (TT - I50A))),  fmax / (1 + exp(0.01 (TT - (Tsum - I50B)))) )
dTT/dt = max(0, Tmean - Tbase)
dI50B/dt = I50maxH (1 - f(heat)) + I50maxW (1 - f(water))
yield  = B · HI · (1 - organ damage)
```

- f(T) rises linearly from 0 at Tbase to 1 at Topt.
- f(heat) falls linearly from 1 at Theat to 0 at Text (on Tmax).
- f(CO2) = 1 + SCO2 (CO2 - 350) / 100, capped at 700 ppm.
- The factor 10 converts g/m2 to kg/ha.

Zhao, C. et al. (2019) A SIMPLE crop model. European Journal of Agronomy 104:97-106. doi:10.1016/j.eja.2019.01.009

## Water

```
dW/dt = P - Q_SCS(P, CN) + I - D - T
D     = DDC · (W - W_fc)                      when W > W_fc  (W_fc = AWC · root depth)
T     = min(0.096 · W, ETc)                   while the crop grows
ETc   = ET0 · (0.30 + (Kc_mid - 0.30) · cover)    extension: canopy-scaled demand
ARID  = 1 - T / ETc
f(water) = 1 - Swater · ARID
```

The uptake limit 0.096 · W is the ARID drought index of Woli et al. (2012) that SIMPLE uses. Original SIMPLE sets demand to ET0 regardless of canopy; that over-dried soils early in the season (corn showed 45 stress days in a normal NY summer), so digi.farm scales demand with canopy cover using FAO-56 style crop coefficients (Kc from 0.30 bare to 1.15 at full cover). Outside the crop season the soil loses 35% of the same uptake limit to evaporation; that coefficient is an assumption and is labelled as one in the code.

Runoff uses the USDA NRCS curve number (TR-55): S = 25400 / CN - 254, Ia = 0.2 S, Q = (P - Ia)^2 / (P - Ia + S). Hydrologic soil groups A to D map to CN 64, 75, 82, 85 (row crops, straight row with residue, good condition). Waterlogging (W more than 10% above field capacity) multiplies growth by 0.6.

Soil texture headers map to plant-available water fractions from typical USDA texture-class values (sand 0.06 up to silt loam 0.20).

## Nitrogen (extension)

```
N_crit(W) = a · W^(-b)      % of dry matter, W in t/ha (W < 1 t/ha uses a)
NNI       = N_plant / (N_crit · B)
f(N)      = clamp(1.25 · NNI - 0.125, 0.1, 1)
uptake    = min(demand, U_max, 0.15 · N_soil)
dN_soil/dt = fertilizer + mineralization - uptake - leaching
mineralization = 0.6 kg/ha/day · 2^((T - 20)/10) · moisture factor
leaching  = 0.6 · N_soil · D / (W + D + 1)
```

Critical-N curves: maize 3.40 W^-0.37 (Plénet and Lemaire 1999), wheat 5.35 W^-0.442 (Justes et al. 1994), tomato 4.53 W^-0.327 (Tei et al. 2002), potato approximate. Soybean fixes N (demand is met) and grapevine N is not modelled.

## Disease (extension)

A polycyclic foliar epidemic, one main pathogen per crop (gray leaf spot, Septoria brown spot, Septoria tritici blotch, late blight, early blight, downy mildew):

```
new infections = r · wet · beta(Tmean) · (S + inoculum) · (1 - S) · (1 - protection)
S(t) += new infections from (latent period) days ago
light captured = f_solar · (1 - S) · (1 - C_loss)
```

- beta() is the Yin et al. (1995) beta temperature function with a pathogen's Tmin, Topt and Tmax.
- "wet" is a leaf-wetness proxy because the forcing has no humidity: 1 on rain or overhead irrigation days, 0.6 when the diurnal range is 9 C or less (humid, dewy nights), 0.2 otherwise.
- Protectant fungicide gives 75 to 85% protection for its residual period, then decays. "Risk-timed" sprays go on when the accumulated infection index since the last spray passes a threshold.
- Diseased leaf stops intercepting light (healthy-area idea of Waggoner and Berger 1987). For grape, tomato and potato a share of the yield-formation-period severity also damages the harvested organ directly.

All disease numbers are indicative. They give the right shapes (late blight explodes in wet, mild weather; gray leaf spot builds late in warm, humid summers) but should be fitted to local scouting data.

## Events

Frost kills canopy in proportion to how far Tmin falls below the crop's kill temperature; hail removes a set share. Both regrow at 4% per day early in the season and 1% late.

## Data assimilation

On the date of an every.farm observation the state is nudged toward it: `x ← x + g (obs - x)`, gain 0.5 (0.3 for NDVI).

- NDVI becomes fAPAR through fAPAR ≈ 1.24 NDVI - 0.168 (Myneni and Williams 1994) and corrects a canopy multiplier.
- Soil moisture, disease severity and soil nitrate set their states directly.

Nudging is the simplest honest option. An ensemble Kalman filter is the planned upgrade (see ML_ROADMAP.md). The Python port does not assimilate yet.

## Calibration

1. Species parameters follow SIMPLE.
2. Cultivar parameters (Tsum, HI, I50A, I50B) were tuned so a normal Geneva season gives typical regional yields. `npm test` enforces this to within 20%.
3. Blocks with a yield history in every.farm get their own harvest index (bounded to plus or minus 30%).

| Crop | Tsum | HI | RUE | Tbase / Topt | Target |
| --- | --- | --- | --- | --- | --- |
| Corn | 1450 | 0.55 | 2.10 | 8 / 28 | 165 bu/ac |
| Soybean | 1600 | 0.45 | 0.86 | 6 / 26 | 50 bu/ac |
| Winter wheat | 1950 | 0.30 | 1.24 | 0 / 15 | 80 bu/ac |
| Potato | 1800 | 0.63 | 1.30 | 4 / 22 | 300 cwt/ac |
| Tomato (fresh) | 1500 | 0.47 | 1.00 | 6 / 26 | 25 t/ac |
| Grapevine | 1200 | 0.62 | 1.20 | 10 / 25 | 8 t/ac |

## Uncertainty and decisions

Every answer is an ensemble: N weather draws through the same farm (weather is shared across blocks, as it is in reality). Reported numbers are P10, median and P90.

The budget optimizer evaluates dose steps of each action (1 inch of irrigation, 20 lb N/ac sidedress, one risk-timed spray) on every block, on the same weather draws (common random numbers), and spends greedily by expected return per dollar, allowing a partial last step. It also reports, for each step, the share of draws where it failed to pay for itself. It values each action against the current plan, so two actions on one block are not checked for interaction.

## Known limits

- No photoperiod or vernalization (a SIMPLE limitation). Planting-date effects work through temperature only.
- No humidity or wind in the forcing, so leaf wetness is a proxy.
- Single-layer soil; no capillary rise or water table.
- Hargreaves ET0 is less accurate than Penman-Monteith in humid, windy or coastal places.
- Prices other than the WASDE grain prices are placeholders.

## References

- Allen, R.G., Pereira, L.S., Raes, D., Smith, M. (1998). Crop evapotranspiration. FAO Irrigation and Drainage Paper 56.
- Hargreaves, G.H., Samani, Z.A. (1985). Reference crop evapotranspiration from temperature. Applied Engineering in Agriculture 1:96-99.
- Justes, E. et al. (1994). Determination of a critical nitrogen dilution curve for winter wheat crops. Annals of Botany 74:397-407.
- Myneni, R.B., Williams, D.L. (1994). On the relationship between FAPAR and NDVI. Remote Sensing of Environment 49:200-211.
- Plénet, D., Lemaire, G. (1999). Relationships between dynamics of nitrogen uptake and dry matter accumulation in maize crops. Plant and Soil 216:65-82.
- Richardson, C.W. (1981). Stochastic simulation of daily precipitation, temperature, and solar radiation. Water Resources Research 17:182-190.
- Tei, F., Benincasa, P., Guiducci, M. (2002). Critical nitrogen concentration in processing tomato. European Journal of Agronomy 18:45-55.
- USDA NRCS (1986). Urban hydrology for small watersheds, TR-55.
- USDA (2026). World Agricultural Supply and Demand Estimates, WASDE-677, November 10, 2026.
- Waggoner, P.E., Berger, R.D. (1987). Defoliation, disease, and growth. Phytopathology 77:393-398.
- Woli, P., Jones, J.W., Ingram, K.T., Fraisse, C.W. (2012). Agricultural Reference Index for Drought (ARID). Agronomy Journal 104:287-300.
- Yin, X., Kropff, M.J., McLaren, G., Visperas, R.M. (1995). A nonlinear model for crop development as a function of temperature. Agricultural and Forest Meteorology 77:1-16.
- Zhao, C. et al. (2019). A SIMPLE crop model. European Journal of Agronomy 104:97-106.
