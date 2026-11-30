"""Gymnasium environment: manage one block for one season, one decision per week.

Observation (9 floats): growth stage, light interception, soil water fraction, nitrogen
nutrition index, disease severity, biomass (t/ha / 25), day of season / 275, last week's
rain (mm / 50), last week's mean Tmax (C / 35).

Action (MultiDiscrete [3, 3, 2]): irrigate 0 / 25 / 50 mm, sidedress 0 / 20 / 40 kg N/ha,
fungicide no / yes.

Reward: minus the cost of each action when taken, plus crop revenue at the end. Prices
come from the crop table; input costs match the web app defaults.

The season is re-simulated from day 0 with the actions so far, which keeps the
environment exactly consistent with the reference model (cost is negligible: ~40 steps).
"""

from __future__ import annotations

import numpy as np

from .crops import CROPS, to_market_units
from .model import default_management, simulate
from .weather import GENEVA_NY, generate_weather, season_span

try:
    import gymnasium as gym
    from gymnasium import spaces
except ImportError:  # pragma: no cover
    gym = None

N_PRICE_PER_KG = 0.62 * 2.20462  # $/kg N
IRR_PER_MM_HA = 15 / 25.4 / 0.404686  # $/mm/ha
SPRAY_PER_HA = 36 / 0.404686
HA = 1.0


def _base():
    return gym.Env if gym else object


class DigiFarmEnv(_base()):
    metadata = {"render_modes": []}

    def __init__(self, crop: str = "corn", soil: dict | None = None, scenario_fn=None, year: int = 2027, step_days: int = 7, normals=GENEVA_NY):
        if gym is None:
            raise ImportError("pip install gymnasium")
        self.crop = CROPS[crop]
        self.soil = soil or {}
        self.scenario_fn = scenario_fn  # optional callable(weather) -> (weather, events)
        self.year = year
        self.step_days = step_days
        self.normals = normals
        self.start, self.days = season_span(year)
        self.observation_space = spaces.Box(low=0.0, high=2.0, shape=(9,), dtype=np.float32)
        self.action_space = spaces.MultiDiscrete([3, 3, 2])

    def reset(self, *, seed=None, options=None):
        super().reset(seed=seed)
        s = int(self.np_random.integers(1, 2**31 - 1))
        self.weather = generate_weather(self.start, self.days, seed=s, normals=self.normals)
        self.events = {}
        if self.scenario_fn:
            self.weather, self.events = self.scenario_fn(self.weather)
        self.mgmt = default_management(self.crop)
        self.mgmt = {**self.mgmt, "irrigationEvents": [], "nEvents": [], "fungicideEvents": [], "autoIrrigation": None, "autoFungicide": None}
        self.day = 0
        self.result = simulate(self.weather, self.crop, self.soil, self.mgmt, self.events)
        return self._obs(), {}

    def _obs(self):
        D = self.result["daily"]
        d = min(self.day, self.days - 1)
        lo = max(0, d - 7)
        week = self.weather[lo : d + 1]
        return np.array(
            [
                D["stage"][d],
                D["fsolar"][d],
                min(2.0, D["wfrac"][d]),
                min(2.0, D["nni"][d]),
                D["sev"][d],
                min(2.0, D["biomass"][d] / 25000),
                d / self.days,
                min(2.0, sum(w["prcp"] for w in week) / 50),
                min(2.0, max(0.0, np.mean([w["tmax"] for w in week]) / 35)),
            ],
            dtype=np.float32,
        )

    def step(self, action):
        irr, n, spray = int(action[0]), int(action[1]), int(action[2])
        date = self.weather[self.day]["date"]
        cost = 0.0
        if irr:
            self.mgmt["irrigationEvents"].append({"date": date, "mm": 25.0 * irr})
            cost += 25.0 * irr * IRR_PER_MM_HA
        if n:
            self.mgmt["nEvents"].append({"date": date, "kg": 20.0 * n})
            cost += 20.0 * n * N_PRICE_PER_KG
        if spray:
            self.mgmt["fungicideEvents"].append({"date": date})
            cost += SPRAY_PER_HA
        self.day = min(self.days - 1, self.day + self.step_days)
        self.result = simulate(self.weather, self.crop, self.soil, self.mgmt, self.events)
        D = self.result["daily"]
        terminated = self.day >= self.days - 1 or D["phase"][self.day] >= 2
        reward = -cost
        info = {}
        if terminated:
            units_per_ac = to_market_units(self.crop, self.result["yieldDM"])
            revenue_per_ha = units_per_ac * self.crop["price"] / 0.404686
            reward += revenue_per_ha
            info = {"yield_units_per_ac": units_per_ac, "revenue_per_ha": revenue_per_ha}
        return self._obs(), float(reward / 1000.0), terminated, False, info
