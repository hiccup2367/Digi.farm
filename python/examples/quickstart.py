"""Simulate 30 seasons of corn on a silt loam and print the yield distribution.

    cd python && pip install -e . && python examples/quickstart.py
"""

from digifarm import CROPS, default_management, generate_weather, season_span, simulate, to_market_units

crop = CROPS["corn"]
start, days = season_span(2027)
yields = []
for seed in range(1, 31):
    w = generate_weather(start, days, seed=seed)
    r = simulate(w, crop, soil={"awc": 0.20}, mgmt=default_management(crop), record=False)
    yields.append(to_market_units(crop, r["yieldDM"]))
yields.sort()
print(f"Corn, 30 seasons: P10 {yields[3]:.0f}  P50 {yields[15]:.0f}  P90 {yields[27]:.0f} bu/ac")
