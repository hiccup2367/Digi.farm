"""Python port of src/engine/model.js (the digi.farm process model).

Kept line-for-line close to the JavaScript so the two can be checked against each other
(python/tests/test_parity.py). Use this side for ML work: batch simulation, Gymnasium
environments and hybrid (mechanistic + neural) models.
"""

from __future__ import annotations

import math
from datetime import date, timedelta

FALLOW, GROWING, MATURE, HARVESTED = 0, 1, 2, 3

DEFAULT_SOIL = {
    "awc": 0.15,
    "cn": 72,
    "ddc": 0.55,
    "initialFrac": 0.85,
    "nInit": 35,
    "nMin20": 0.6,
    "waterlogTol": 0.1,
}

ALPHA_UPTAKE = 0.096
KC_MIN = 0.3
KC_MID = 1.15

RECORD_VARS = [
    "phase", "tt", "stage", "fsolar", "biomass", "yieldDM", "wfrac", "nsoil", "nni", "sev",
    "fwater", "fheat", "ftemp", "fn", "irr", "spray", "dB", "canopyLoss",
]


def temperature_response(t, tbase, topt):
    if t < tbase:
        return 0.0
    if t >= topt:
        return 1.0
    return (t - tbase) / (topt - tbase)


def heat_response(tmax, theat, text):
    if tmax <= theat:
        return 1.0
    if tmax > text:
        return 0.0
    return 1 - (tmax - theat) / (text - theat)


def co2_response(co2, sco2):
    if co2 <= 350:
        return 1.0
    return 1 + sco2 * (min(co2, 700) - 350) / 100


def beta_response(t, tmin, topt, tmax):
    if t <= tmin or t >= tmax:
        return 0.0
    a = (topt - tmin) / (tmax - topt)
    return (tmax - t) / (tmax - topt) * ((t - tmin) / (topt - tmin)) ** a


def scs_runoff(p, cn):
    if p <= 0:
        return 0.0
    s = 25400 / cn - 254
    ia = 0.2 * s
    if p <= ia:
        return 0.0
    return (p - ia) ** 2 / (p - ia + s)


def critical_n(ncrit, w_t_ha):
    if not ncrit:
        return 0.0
    return ncrit["a"] * max(1.0, w_t_ha) ** (-ncrit["b"])


def _md_to_iso(md: str, year: int) -> str:
    return md if len(md) == 10 else f"{year}-{md}"


def _days_between(a: str, b: str) -> int:
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def default_management(crop: dict) -> dict:
    irr = crop.get("defaultIrrigationMm")
    sp = crop.get("defaultSprays")
    return {
        "plantingDate": crop["plantMD"],
        "nRate": crop["defaultN"],
        "autoIrrigation": {"allowanceMm": irr, "triggerFrac": 0.5, "amountMm": 20} if irr else None,
        "autoFungicide": {"sprays": sp, "riskThreshold": 3} if sp else None,
        "nEvents": [],
        "irrigationEvents": [],
        "fungicideEvents": [],
    }


def simulate(weather, crop, soil=None, mgmt=None, events=None, record=True, rue_multiplier=None):
    """Simulate one season. Returns a dict like the JS version.

    rue_multiplier: optional callable(state_dict, weather_day, i) -> float. This is the hook a
    learned correction (e.g. a neural network) plugs into.
    """
    sp = {**DEFAULT_SOIL, **(soil or {})}
    mgmt = mgmt or default_management(crop)
    events = events or {}
    days = len(weather)
    start = weather[0]["date"]
    year = int(start[:4])
    plant_day = max(0, _days_between(start, _md_to_iso(mgmt.get("plantingDate") or crop["plantMD"], year)))
    n_arr = [0.0] * days
    irr_arr = [0.0] * days
    fung = [0] * days
    n_rate = mgmt.get("nRate", crop["defaultN"])
    if n_rate is None:
        n_rate = crop["defaultN"]
    if n_rate > 0 and plant_day < days:
        n_arr[plant_day] += n_rate
    for e in mgmt.get("nEvents") or []:
        d = _days_between(start, _md_to_iso(e["date"], year))
        if 0 <= d < days:
            n_arr[d] += e["kg"]
    for e in mgmt.get("irrigationEvents") or []:
        d = _days_between(start, _md_to_iso(e["date"], year))
        if 0 <= d < days:
            irr_arr[d] += e["mm"]
    for e in mgmt.get("fungicideEvents") or []:
        d = _days_between(start, _md_to_iso(e["date"], year))
        if 0 <= d < days:
            fung[d] = 1

    rzd = sp.get("rootDepth") or crop["rootDepth"]
    cap = sp["awc"] * rzd
    f_co2 = co2_response(events.get("co2", 420), crop["SCO2"])
    dz = crop["disease"]
    inoc = events.get("inoculum", 2e-4)
    disease_start = _days_between(start, _md_to_iso(events["diseaseStart"], year)) if events.get("diseaseStart") else 0
    hail = {_days_between(start, _md_to_iso(h["date"], year)): h["canopyLoss"] for h in events.get("hail", [])}

    auto_irr = mgmt.get("autoIrrigation")
    irr_left = auto_irr["allowanceMm"] if auto_irr else 0
    auto_f = mgmt.get("autoFungicide")
    sprays_left = auto_f["sprays"] if auto_f else 0
    risk_acc = 0.0

    s = {
        "phase": FALLOW, "tt": 0.0, "biomass": 0.0, "i50b": crop["I50B"], "fsolar": 0.0,
        "W": sp["initialFrac"] * cap, "nsoil": sp["nInit"], "nplant": 0.0, "nni": 1.0, "sev": 0.0,
        "protect": 0.0, "sinceSpray": 999, "canopyLoss": 0.0, "assimGain": 1.0, "matureDay": -1,
        "peakFsolar": 0.0, "sevYF": 0.0, "nYF": 0, "cap": cap,
    }
    latent = [0.0] * max(1, dz["latent"])
    T = {k: 0.0 for k in ["irr", "prcp", "runoff", "drain", "transp", "leach", "nUptake", "nFert", "sprays", "frostEvents", "heatDays", "stressDays", "waterlogDays"]}
    R = {k: [0.0] * days for k in RECORD_VARS} if record else None
    ncrit = crop.get("ncrit")
    legume = crop.get("legume", False)

    for i in range(days):
        w = weather[i]
        tmean = (w["tmax"] + w["tmin"]) / 2
        if i == plant_day and s["phase"] == FALLOW:
            s["phase"] = GROWING
            s["tt"] = crop.get("initTT") or 0
            s["biomass"] = crop.get("iniBio") or 0
            s["nplant"] = critical_n(ncrit, s["biomass"] / 1000) / 100 * s["biomass"] if s["biomass"] > 0 and ncrit else 0.0
        irr_today = irr_arr[i]
        if auto_irr and s["phase"] == GROWING and irr_left > 0 and s["W"] < (1 - auto_irr["triggerFrac"]) * cap:
            amt = min(auto_irr["amountMm"], irr_left)
            irr_today += amt
            irr_left -= amt
        n_today = n_arr[i]
        spray_today = fung[i] == 1

        runoff = scs_runoff(w["prcp"], sp["cn"])
        s["W"] += w["prcp"] - runoff + irr_today
        drain = 0.0
        if s["W"] > cap:
            drain = sp["ddc"] * (s["W"] - cap)
            s["W"] -= drain
        growing = s["phase"] == GROWING
        uptake_cap = ALPHA_UPTAKE * min(s["W"], cap)
        arid = 0.0
        if growing:
            cover = min(1.0, s["fsolar"] / crop["fsolmax"])
            etc = w["et0"] * (KC_MIN + (crop.get("kcMid", KC_MID) - KC_MIN) * cover)
            transp = min(uptake_cap, etc)
            arid = 1 - transp / etc if etc > 0 else 0.0
        else:
            transp = 0.35 * min(uptake_cap, w["et0"])
        s["W"] = max(0.0, s["W"] - transp)
        f_water = max(0.0, min(1.0, 1 - crop["Swater"] * arid))
        waterlogged = (s["W"] - cap) / cap > sp["waterlogTol"]
        f_log = 0.6 if waterlogged else 1.0

        s["nsoil"] += n_today
        f_tsoil = 2 ** ((max(0.0, tmean) - 20) / 10)
        f_moist = max(0.2, min(1.0, s["W"] / cap))
        s["nsoil"] += sp["nMin20"] * f_tsoil * f_moist * (1 if tmean > 0 else 0.1)
        leach = 0.0
        if drain > 0:
            leach = min(s["nsoil"], s["nsoil"] * 0.6 * drain / (s["W"] + drain + 1))
            s["nsoil"] -= leach

        dB = 0.0
        fT = 0.0
        fH = 1.0
        fN = 1.0
        fsol_eff = 0.0
        if growing:
            fT = temperature_response(tmean, crop["Tbase"], crop["Topt"])
            fH = heat_response(w["tmax"], crop["Theat"], crop["Text"])
            s["tt"] += max(0.0, tmean - crop["Tbase"])
            s["i50b"] = max(0.0, s["i50b"] + crop["I50maxH"] * (1 - fH) + crop["I50maxW"] * (1 - f_water))
            grow = crop["fsolmax"] / (1 + math.exp(-0.01 * (s["tt"] - crop["I50A"])))
            sen = crop["fsolmax"] / (1 + math.exp(0.01 * (s["tt"] - (crop["Tsum"] - s["i50b"]))))
            s["fsolar"] = min(grow, sen)
            s["peakFsolar"] = max(s["peakFsolar"], s["fsolar"])
            if w["tmin"] <= crop["frostKill"] and s["tt"] > 30:
                loss = min(0.9, 0.3 + 0.15 * (crop["frostKill"] - w["tmin"]))
                s["canopyLoss"] = 1 - (1 - s["canopyLoss"]) * (1 - loss)
                T["frostEvents"] += 1
            if i in hail:
                s["canopyLoss"] = 1 - (1 - s["canopyLoss"]) * (1 - hail[i])

            wet = 1.0 if (w["prcp"] >= 0.5 or irr_today >= 1) else (0.6 if w["tmax"] - w["tmin"] <= 9 else 0.2)
            eff = wet * beta_response(tmean, dz["Tmin"], dz["Topt"], dz["Tmax"])
            risk_acc += eff
            if auto_f and sprays_left > 0 and s["sinceSpray"] > dz["residual"] and risk_acc >= auto_f.get("riskThreshold", 3):
                spray_today = True
            if spray_today:
                s["sinceSpray"] = 0
                T["sprays"] += 1
                if auto_f and not fung[i]:
                    sprays_left -= 1
                risk_acc = 0.0
            s["protect"] = dz["fungEff"] if s["sinceSpray"] <= dz["residual"] else dz["fungEff"] * math.exp(-(s["sinceSpray"] - dz["residual"]) / 4)
            present = 1 if (i >= disease_start and s["tt"] >= (events.get("diseaseStartStage") or 0) * crop["Tsum"]) else 0
            new_inf = present * dz["rate"] * eff * (s["sev"] + inoc) * max(0.0, 1 - s["sev"]) * (1 - s["protect"]) * (1 if s["fsolar"] > 0.02 else 0)
            L = len(latent)
            emerging = latent[i % L]
            latent[i % L] = new_inf
            s["sev"] = min(0.98, s["sev"] + emerging)
            stg = s["tt"] / crop["Tsum"]
            if 0.45 <= stg <= 1:
                s["sevYF"] += s["sev"]
                s["nYF"] += 1

            fsol_eff = s["fsolar"] * (1 - s["sev"]) * (1 - s["canopyLoss"]) * s["assimGain"]
            if ncrit and not legume:
                fN = max(0.1, min(1.0, 1.25 * s["nni"] - 0.125))
            rue_mult = rue_multiplier(s, w, i) if rue_multiplier else 1.0
            dB = 10 * crop["RUE"] * rue_mult * fsol_eff * w["srad"] * f_co2 * fT * min(fH, f_water) * fN * f_log
            s["biomass"] += dB

            if ncrit:
                nc = critical_n(ncrit, s["biomass"] / 1000) / 100
                demand = max(0.0, nc * s["biomass"] - s["nplant"])
                uptake = min(demand, crop["nUptakeMax"], 0.15 * s["nsoil"])
                if legume:
                    uptake = demand
                else:
                    s["nsoil"] -= uptake
                s["nplant"] += uptake
                T["nUptake"] += uptake
                s["nni"] = min(1.5, s["nplant"] / (nc * s["biomass"])) if nc > 0 else 1.0

            s["canopyLoss"] *= 0.96 if s["tt"] < crop["Tsum"] * 0.6 else 0.99
            s["sinceSpray"] += 1
            if fH < 1:
                T["heatDays"] += 1
            if f_water < 0.8:
                T["stressDays"] += 1
            if waterlogged:
                T["waterlogDays"] += 1
            if s["tt"] >= crop["Tsum"] or (s["peakFsolar"] > 0.2 and s["fsolar"] < 0.005):
                s["phase"] = MATURE
                s["matureDay"] = i
        elif s["phase"] == MATURE and i - s["matureDay"] >= 7:
            s["phase"] = HARVESTED

        T["irr"] += irr_today
        T["prcp"] += w["prcp"]
        T["runoff"] += runoff
        T["drain"] += drain
        T["transp"] += transp if growing else 0.0
        T["leach"] += leach
        T["nFert"] += n_today

        if R is not None:
            R["phase"][i] = s["phase"]
            R["tt"][i] = s["tt"]
            R["stage"][i] = 0.0 if s["phase"] == FALLOW else min(1.2, s["tt"] / crop["Tsum"])
            R["fsolar"][i] = fsol_eff
            R["biomass"][i] = s["biomass"]
            R["yieldDM"][i] = s["biomass"] * crop["HI"]
            R["wfrac"][i] = s["W"] / cap
            R["nsoil"][i] = s["nsoil"]
            R["nni"][i] = s["nni"] if (ncrit and not legume) else 1.0
            R["sev"][i] = s["sev"]
            R["fwater"][i] = f_water if growing else 1.0
            R["fheat"][i] = fH if growing else 1.0
            R["ftemp"][i] = fT
            R["fn"][i] = fN
            R["irr"][i] = irr_today
            R["spray"][i] = 1 if spray_today else 0
            R["dB"][i] = dB
            R["canopyLoss"][i] = s["canopyLoss"]

    sev_yf = s["sevYF"] / s["nYF"] if s["nYF"] else 0.0
    organ_loss = dz.get("organLoss", 0) * sev_yf
    yield_dm = s["biomass"] * crop["HI"] * (1 - organ_loss)
    if R is not None:
        R["yieldDM"] = [v * (1 - organ_loss) for v in R["yieldDM"]]
    mature_date = (date.fromisoformat(start) + timedelta(days=s["matureDay"])).isoformat() if s["matureDay"] >= 0 else None
    return {
        "yieldDM": yield_dm,
        "biomass": s["biomass"],
        "matureDay": s["matureDay"],
        "matureDate": mature_date,
        "peakSev": s["sev"],
        "organLoss": organ_loss,
        "totals": T,
        "final": {"W": s["W"], "cap": cap, "nsoil": s["nsoil"], "nni": s["nni"], "tt": s["tt"]},
        "daily": R,
    }
