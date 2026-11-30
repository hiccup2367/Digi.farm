import pytest

from digifarm import CROPS, default_management, generate_weather, season_span, simulate, to_market_units


def test_baseline_corn_yield_plausible():
    start, days = season_span(2027)
    ys = sorted(to_market_units(CROPS["corn"], simulate(generate_weather(start, days, seed=s), CROPS["corn"], record=False)["yieldDM"]) for s in range(1, 21))
    assert 130 < ys[10] < 200


def test_env_runs_a_season():
    gym = pytest.importorskip("gymnasium")
    from digifarm.env import DigiFarmEnv

    env = DigiFarmEnv("corn")
    obs, _ = env.reset(seed=3)
    assert env.observation_space.contains(obs)
    total, done, steps = 0.0, False, 0
    while not done:
        obs, r, done, _, info = env.step(env.action_space.sample())
        total += r
        steps += 1
    assert steps < 60
    assert "yield_units_per_ac" in info


def test_hybrid_learns_heat_penalty():
    pytest.importorskip("torch")
    from digifarm.hybrid import train

    _, report = train(n_train=10, n_test=4, epochs=250, verbose=False)
    base, hyb = report["held-out, +3 C warmer"]
    assert hyb < base
