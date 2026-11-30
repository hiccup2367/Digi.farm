# Changelog

## 0.1.0 (2026-11-30)

First release.

- Process model: SIMPLE crop growth, ARID water balance with SCS runoff and canopy-scaled demand, critical-N nitrogen module, polycyclic foliar disease with fungicide protection, frost and hail.
- Six crops: corn, soybean, winter wheat, potato, fresh tomato, grapevine. Field crops calibrated to Finger Lakes yields.
- Stochastic weather generator, Daymet import, stackable what-if scenarios, weather ensembles with P10 / P50 / P90.
- Budget optimizer for irrigation, sidedress nitrogen and fungicide.
- every.farm Developer API client, farm bundle exporter, header mapping, observation assimilation, write-back of forecasts as datasets and block values.
- Pixel-art web app in a single HTML file.
- Python port with JS parity tests, Gymnasium environment and hybrid neural correction example.
