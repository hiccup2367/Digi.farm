"""The Python port must reproduce the JavaScript engine (fixtures from tools/make-fixtures.mjs)."""

import json
import math
from pathlib import Path

from digifarm import CROPS, default_management, generate_weather, simulate

FIX = json.loads((Path(__file__).parent / "fixtures.json").read_text())


def test_weather_matches_js():
    for case in FIX["cases"]:
        w = generate_weather(FIX["start"], FIX["days"], seed=case["seed"])
        for d, ref in zip(w, case["weather"]):
            got = [d["tmax"], d["tmin"], d["prcp"], d["srad"], d["et0"]]
            for a, b in zip(got, ref):
                assert math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-9)


def test_yields_match_js():
    for case in FIX["cases"]:
        w = generate_weather(FIX["start"], FIX["days"], seed=case["seed"])
        for cid, ref in case["yields"].items():
            r = simulate(w, CROPS[cid], mgmt=default_management(CROPS[cid]), record=False)
            assert math.isclose(r["yieldDM"], ref["yieldDM"], rel_tol=1e-6), cid
            assert r["matureDay"] == ref["matureDay"], cid
            assert r["totals"]["sprays"] == ref["sprays"], cid
