"""digi.farm: a digital-twin crop simulator for every.farm.

Python side of the project, for batch simulation and machine learning. The JavaScript
engine in src/engine is the reference; this package mirrors it (see tests/test_parity.py).
"""

from .crops import CROPS, to_market_units
from .model import simulate, default_management, DEFAULT_SOIL
from .weather import generate_weather, season_span, GENEVA_NY

__all__ = [
    "CROPS",
    "to_market_units",
    "simulate",
    "default_management",
    "DEFAULT_SOIL",
    "generate_weather",
    "season_span",
    "GENEVA_NY",
]
__version__ = "0.1.0"
