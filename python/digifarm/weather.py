"""Weather generator, FAO-56 radiation and ET0. Mirrors src/engine/weather.js and solar.js."""

from __future__ import annotations

import math
from datetime import date, timedelta

from .rng import Rng

MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
ALPHA = 0.75
PERSIST = 0.25
RHO = 0.65
SD_TMAX = 3.6
SD_TMIN = 3.1
CORR_MAXMIN = 0.6

GENEVA_NY = {
    "name": "Geneva, NY (approximate normals)",
    "lat": 42.88,
    "lon": -77.03,
    "elev": 218,
    "tmax": [-0.6, 0.6, 5.3, 12.6, 19.5, 24.6, 27.3, 26.3, 22.3, 15.3, 8.7, 2.6],
    "tmin": [-9.2, -8.6, -4.6, 1.3, 7.1, 12.5, 15.2, 14.5, 10.6, 4.6, -0.4, -5.4],
    "prcp": [52, 46, 63, 75, 82, 92, 90, 85, 84, 80, 67, 60],
    "wetFrac": [0.55, 0.5, 0.45, 0.43, 0.39, 0.37, 0.33, 0.32, 0.33, 0.39, 0.47, 0.52],
}


def extraterrestrial_radiation(lat_deg: float, doy: int) -> float:
    phi = math.radians(lat_deg)
    dr = 1 + 0.033 * math.cos(2 * math.pi / 365 * doy)
    delta = 0.409 * math.sin(2 * math.pi / 365 * doy - 1.39)
    x = max(-1.0, min(1.0, -math.tan(phi) * math.tan(delta)))
    ws = math.acos(x)
    return 24 * 60 / math.pi * 0.082 * dr * (ws * math.sin(phi) * math.sin(delta) + math.cos(phi) * math.cos(delta) * math.sin(ws))


def solar_from_temp_range(tmax, tmin, ra, elev=0.0, krs=0.16):
    rs = krs * math.sqrt(max(0.0, tmax - tmin)) * ra
    rso = (0.75 + 2e-5 * elev) * ra
    return max(0.05 * ra, min(rs, rso))


def et0_hargreaves(tmax, tmin, ra):
    tmean = (tmax + tmin) / 2
    return max(0.0, 0.0023 * 0.408 * ra * (tmean + 17.8) * math.sqrt(max(0.0, tmax - tmin)))


_MIDS = []
_s = 0
for _d in MONTH_DAYS:
    _MIDS.append(_s + _d / 2)
    _s += _d


def daily_from_monthly(values, doy):
    x = min(365, max(1, doy)) - 0.5
    i1 = next((i for i, m in enumerate(_MIDS) if m > x), 12)
    i0 = (i1 + 11) % 12
    m0 = _MIDS[11] - 365 if i1 == 0 else _MIDS[i0]
    m1 = _MIDS[0] + 365 if i1 == 12 else _MIDS[i1]
    v0 = values[i0]
    v1 = values[i1 % 12]
    w = (x - m0) / (m1 - m0)
    return v0 + (v1 - v0) * w


def _doy(d: date) -> int:
    return min(365, d.timetuple().tm_yday)


def generate_weather(start: str, days: int, seed: int = 1, normals: dict = GENEVA_NY):
    rng = Rng(seed)
    out = []
    wet = False
    a_max = 0.0
    a_min = 0.0
    d0 = date.fromisoformat(start)
    for i in range(days):
        d = d0 + timedelta(days=i)
        doy = _doy(d)
        m = d.month - 1
        pi = normals["wetFrac"][m]
        p01 = pi * (1 - PERSIST)
        p11 = p01 + PERSIST
        wet = rng.uniform() < (p11 if wet else p01)
        mean_wet = normals["prcp"][m] / MONTH_DAYS[m] / pi
        prcp = rng.gamma(ALPHA) * (mean_wet / ALPHA) if wet else 0.0
        z1 = rng.normal()
        z2 = rng.normal()
        e2 = CORR_MAXMIN * z1 + math.sqrt(1 - CORR_MAXMIN**2) * z2
        a_max = RHO * a_max + math.sqrt(1 - RHO * RHO) * SD_TMAX * z1
        a_min = RHO * a_min + math.sqrt(1 - RHO * RHO) * SD_TMIN * e2
        tmax = daily_from_monthly(normals["tmax"], doy) + a_max
        tmin = daily_from_monthly(normals["tmin"], doy) + a_min
        if wet:
            tmax -= 1.6
            tmin += 0.6
        else:
            tmax += 0.6 * (pi / (1 - pi))
            tmin -= 0.2 * (pi / (1 - pi))
        if tmax < tmin + 1:
            mid = (tmax + tmin) / 2
            tmax, tmin = mid + 0.5, mid - 0.5
        ra = extraterrestrial_radiation(normals["lat"], doy)
        out.append(
            {
                "date": d.isoformat(),
                "doy": doy,
                "tmax": tmax,
                "tmin": tmin,
                "prcp": prcp,
                "srad": solar_from_temp_range(tmax, tmin, ra, normals.get("elev", 0)),
                "et0": et0_hargreaves(tmax, tmin, ra),
                "ra": ra,
            }
        )
    return out


def season_span(year: int):
    start = date(year, 3, 1)
    end = date(year, 11, 30)
    return start.isoformat(), (end - start).days + 1
