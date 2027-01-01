"""Automated unit tests for the Feline Indenture relic mod."""

import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MOD_PY = ROOT / "relics" / "feline-indenture" / "relics" / "feline_indenture.py"

spec = importlib.util.spec_from_file_location("feline_indenture", MOD_PY)
fi = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(fi)


class _FixedRng:
    def __init__(self, result: int):
        self._result = result

    def randint(self, a: int, b: int) -> int:
        return self._result


def test_stake_rounds_down_50_percent():
    assert fi.calculate_stake(20) == 10
    assert fi.calculate_stake(21) == 10
    assert fi.calculate_stake(100) == 50
    assert fi.calculate_stake(1) == 0
    assert fi.calculate_stake(0) == 0
    assert fi.calculate_stake(-10) == 0


def test_on_duel_won_heads_adds_50_percent():
    run = {"gold": 20, "loop": 0, "round": 1, "stats": {"coins_earned": 50}}
    fi.on_duel_won(run, {"rng": _FixedRng(1)})
    assert run["gold"] == 30
    assert run["stats"]["coins_earned"] == 60
    assert run["feline_indenture_flip"] == {
        "id": "0:1",
        "pre_coins": 20,
        "stake": 10,
        "won": True,
        "delta": 10,
    }
    # Normal duel winnings (+40) added afterward by finish_duel
    run["gold"] += 40
    assert run["gold"] == 70


def test_on_duel_won_tails_subtracts_50_percent():
    run = {"gold": 21, "loop": 0, "round": 2, "stats": {"coins_earned": 50}}
    fi.on_duel_won(run, {"rng": _FixedRng(0)})
    assert run["gold"] == 11
    assert run["stats"]["coins_earned"] == 50  # No earned credit on loss
    assert run["feline_indenture_flip"] == {
        "id": "0:2",
        "pre_coins": 21,
        "stake": 10,
        "won": False,
        "delta": -10,
    }


def test_on_duel_won_noop_when_stake_zero():
    run = {"gold": 1, "stats": {"coins_earned": 10}}
    fi.on_duel_won(run, {"rng": _FixedRng(1)})
    assert run["gold"] == 1
    assert "feline_indenture_flip" not in run
