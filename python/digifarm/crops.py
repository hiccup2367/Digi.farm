"""Crop parameter table, shared with the JS engine via crops.json (npm run params)."""

import json
from pathlib import Path

CROPS = json.loads((Path(__file__).parent / "crops.json").read_text())

LB_PER_KGHA = 0.892179


def to_market_units(crop: dict, dm_kg_ha: float) -> float:
    """Dry matter of the harvested organ (kg/ha) -> bu/ac, cwt/ac or t/ac."""
    y = crop["yield"]
    if y["kind"] == "grain":
        return dm_kg_ha / (1 - y["moisture"]) * LB_PER_KGHA / y["lbPerUnit"]
    fresh = dm_kg_ha / y["dmFrac"]
    if y["unit"] == "cwt/ac":
        return fresh * LB_PER_KGHA / 100
    return fresh * LB_PER_KGHA / 2000
