"""Hybrid (mechanistic + neural) modelling: learn a correction term inside the ODEs.

The idea, which is the long-term goal of digi.farm with every.farm data:

    dB/dt = f_mechanistic(state, weather) * g_theta(state, weather)

f is the SIMPLE-based growth rate; g_theta is a small neural network that learns what
the equations miss (here, a multiplier on radiation use efficiency). Because g only
rescales a physically meaningful term, the hybrid keeps the model's structure,
extrapolates more safely than a black box, and g can later be inspected or replaced by
a fitted formula (symbolic regression).

Training uses derivative matching (collocation): along each observed trajectory we
evaluate the mechanistic rate f and fit g so that f * g reproduces the observed daily
growth. No backpropagation through the whole season is needed, which keeps it fast.

Demo (python -m digifarm.hybrid): a hidden "truth" adds a heat penalty on RUE that the
base model does not have. The network recovers it from biomass time series alone.
"""

from __future__ import annotations

import math

from .crops import CROPS, to_market_units
from .model import default_management, simulate
from .weather import generate_weather, season_span

FEATURES = ["tmax", "tmin", "srad", "wfrac", "stage"]


def hidden_truth(state, w, i):
    """The process the base model is missing (unknown to the learner)."""
    return 1.0 - 0.35 * min(1.0, max(0.0, (w["tmax"] - 27.0) / 8.0))


def collect(crop, seeds, year=2027, truth=hidden_truth, heat=0.0):
    """Simulate 'observed' seasons and return per-day (features, f_mech, observed dB)."""
    start, days = season_span(year)
    X, F, Y, finals = [], [], [], []
    for s in seeds:
        w = generate_weather(start, days, seed=s)
        if heat:
            for d in w:
                d["tmax"] += heat
                d["tmin"] += heat * 0.6
        trace = {}

        def hook(state, wd, i):
            m = truth(state, wd, i)
            trace[i] = m
            return m

        r = simulate(w, crop, mgmt=default_management(crop), rue_multiplier=hook)
        D = r["daily"]
        finals.append((w, r["biomass"]))
        for i, m in trace.items():
            if D["dB"][i] <= 0:
                continue
            f_mech = D["dB"][i] / m  # mechanistic rate evaluated on the observed trajectory
            X.append([w[i]["tmax"] / 35, w[i]["tmin"] / 25, w[i]["srad"] / 30, D["wfrac"][i], D["stage"][i]])
            F.append(f_mech)
            Y.append(D["dB"][i])
    return X, F, Y, finals


def train(crop_id="corn", n_train=24, n_test=8, epochs=400, seed=0, verbose=True):
    import torch
    from torch import nn

    torch.manual_seed(seed)
    crop = CROPS[crop_id]
    X, F, Y, _ = collect(crop, range(1, n_train + 1))
    X = torch.tensor(X, dtype=torch.float32)
    F = torch.tensor(F, dtype=torch.float32)
    Y = torch.tensor(Y, dtype=torch.float32)
    scale = Y.mean()

    net = nn.Sequential(nn.Linear(len(FEATURES), 32), nn.Tanh(), nn.Linear(32, 32), nn.Tanh(), nn.Linear(32, 1))
    opt = torch.optim.Adam(net.parameters(), lr=3e-3)

    def g(x):
        return 0.5 + torch.sigmoid(net(x)).squeeze(-1)  # multiplier bounded to (0.5, 1.5)

    for ep in range(epochs):
        opt.zero_grad()
        loss = torch.mean(((F * g(X) - Y) / scale) ** 2)
        loss.backward()
        opt.step()
        if verbose and (ep % 100 == 0 or ep == epochs - 1):
            print(f"epoch {ep:4d}  loss {loss.item():.5f}")

    def learned(state, w, i):
        with torch.no_grad():
            x = torch.tensor([[w["tmax"] / 35, w["tmin"] / 25, w["srad"] / 30, state["W"] / state["cap"], min(1.2, state["tt"] / crop["Tsum"])]], dtype=torch.float32)
            return float(g(x))

    # evaluation on held-out seasons, including a hotter climate the net never saw
    report = {}
    for label, heat in [("held-out seasons", 0.0), ("held-out, +3 C warmer", 3.0)]:
        _, _, _, finals = collect(crop, range(1000, 1000 + n_test), heat=heat)
        err_base, err_hyb = [], []
        for w, b_true in finals:
            b_base = simulate(w, crop, mgmt=default_management(crop), record=False)["biomass"]
            b_hyb = simulate(w, crop, mgmt=default_management(crop), record=False, rue_multiplier=learned)["biomass"]
            err_base.append(abs(b_base - b_true) / b_true)
            err_hyb.append(abs(b_hyb - b_true) / b_true)
        report[label] = (sum(err_base) / len(err_base), sum(err_hyb) / len(err_hyb))
        if verbose:
            print(f"{label:24s} biomass error: mechanistic only {report[label][0]:.1%}, hybrid {report[label][1]:.1%}")

    if verbose:
        print("learned RUE multiplier vs Tmax (truth in brackets):")
        for t in [20, 25, 28, 31, 34]:
            m = learned({"W": 100, "cap": 150, "tt": crop["Tsum"] * 0.5}, {"tmax": t, "tmin": t - 11, "srad": 22}, 0)
            print(f"  Tmax {t} C: {m:.2f}  [{hidden_truth(None, {'tmax': t}, 0):.2f}]")
    return net, report


if __name__ == "__main__":
    train()
