"""Automated unit tests for Card Trader against the real ygo-rogue-duelist/game/ modules."""

import json
from pathlib import Path
import sys
import pytest

WORKSPACE = Path(__file__).resolve().parent.parent
GAME_ROOT = WORKSPACE.parent / "ygo-rogue-duelist" / "game"
MOD_PY = WORKSPACE / "economy" / "card-trader" / "code" / "python"

if str(GAME_ROOT) not in sys.path:
    sys.path.insert(0, str(GAME_ROOT))
for sub in ("core", "run", "relics", "cards", "progression", "modding"):
    p = str(GAME_ROOT / sub)
    if p not in sys.path:
        sys.path.insert(0, p)
if str(MOD_PY) not in sys.path:
    sys.path.insert(0, str(MOD_PY))

import approved_relics
import campaign as g
import single_prices
import trader


def _pick_card_by_tier(target_tier: int) -> int:
    for cid in g.BY_ID:
        if single_prices.tier(cid) == target_tier and not g.is_extra(cid):
            return cid
    raise AssertionError(f"No main-deck card found for tier {target_tier}")


def _pick_extra_card() -> int:
    for cid in g.BY_ID:
        if g.is_extra(cid):
            return cid
    raise AssertionError("No Extra Deck card found")


def _make_shop_run(monkeypatch) -> dict:
    monkeypatch.setattr(g, "save", lambda run: None)
    monkeypatch.setattr(g, "update_profile", lambda run: None)
    t1 = _pick_card_by_tier(1)
    t2 = _pick_card_by_tier(2)
    t3 = _pick_card_by_tier(3)
    t4 = _pick_card_by_tier(4)
    extra = _pick_extra_card()
    # 22 Main Deck cards (min is 20 at round 0) + 1 Extra Deck card = 23 total
    pool = [t1] * 18 + [t2, t3, t4, t2, extra]
    selected = list(range(20)) + [22]  # 20 main + 1 extra
    return {
        "stage": "shop",
        "round": 0,
        "loop": 0,
        "character": 0,
        "variant": 0,
        "gold": 50,
        "lp": 8000,
        "pool": pool,
        "selected": selected,
        "guaranteed": [t1, t1],  # indices 0, 1 are signature cards
        "artifacts": [],
        "cursed_artifacts": [],
        "card_mods": {"20": [200, 0, None, None], "21": [0, 300, None, None]},
        "golden_cards": [t4],
        "deck_slots": [[[0, t1], [20, t4], [21, t2]]],
        "stats": {"coins_earned": 100},
        "singles_bought": 0,
        "card_purchases": 0,
        "purchased": 0,
    }


def test_sell_value_tiers_and_bases():
    t1 = _pick_card_by_tier(1)
    t2 = _pick_card_by_tier(2)
    t3 = _pick_card_by_tier(3)
    t4 = _pick_card_by_tier(4)

    # Default 15% midpoint: 2 / 2 / 2 / 4
    assert trader.sell_value(t1, "midpoint")["coins"] == 2
    assert trader.sell_value(t2, "midpoint")["coins"] == 2
    assert trader.sell_value(t3, "midpoint")["coins"] == 2
    assert trader.sell_value(t4, "midpoint")["coins"] == 4

    # Custom 20% midpoint: 2 / 3 / 3 / 5
    assert trader.sell_value(t1, "midpoint", 20)["coins"] == 2
    assert trader.sell_value(t2, "midpoint", 20)["coins"] == 3
    assert trader.sell_value(t3, "midpoint", 20)["coins"] == 3
    assert trader.sell_value(t4, "midpoint", 20)["coins"] == 5

    assert trader.sell_value(t1, "low")["coins"] == 1
    assert trader.sell_value(t2, "low")["coins"] == 2
    assert trader.sell_value(t3, "low")["coins"] == 2
    assert trader.sell_value(t4, "low")["coins"] == 3

    assert trader.sell_value(t1, "high")["coins"] == 2
    assert trader.sell_value(t2, "high")["coins"] == 2
    assert trader.sell_value(t3, "high")["coins"] == 3
    assert trader.sell_value(t4, "high")["coins"] == 5


def test_pricing_ignores_discounts_and_relic_modifiers(monkeypatch):
    run = _make_shop_run(monkeypatch)
    run["artifacts"] = [
        "cursed_black_market_seal",
        "cursed_cursed_refund",
        "cursed_blood_toll",
    ]
    quote = trader.build_quote(run)
    assert quote["ok"] is True
    # Index 20 is t4 -> must still be exactly 4 coins (15% of midpoint 25)
    assert quote["items"][20]["coins"] == 4
    # Index 19 is t3 -> must still be exactly 2 coins (15% of midpoint 16.5)
    assert quote["items"][19]["coins"] == 2


def test_execute_sale_remaps_indices_and_preserves_frugal_run(monkeypatch):
    run = _make_shop_run(monkeypatch)
    # Sell trunk card at index 20 (t4, misprint, golden) and Extra Deck card at index 22
    res = trader.execute_sale(run, [20, 22])
    assert res["ok"] is True
    assert res["sold_count"] == 2
    expected_extra_coins = trader.sell_value(
        _pick_extra_card(), "midpoint"
    )["coins"]
    assert res["coins_gained"] == 4 + expected_extra_coins
    assert run["gold"] == 50 + res["coins_gained"]
    assert run["stats"]["coins_earned"] == 100 + res["coins_gained"]
    # Frugal run & singles_bought counters untouched
    assert run["singles_bought"] == 0
    assert run["card_purchases"] == 0
    assert run["purchased"] == 0
    # Pool shrank from 23 -> 21
    assert len(run["pool"]) == 21
    # Index 22 was in selected and removed; indices 0..19 unchanged
    assert run["selected"] == list(range(20))
    # card_mods: index 20 dropped, old index 21 shifted down to "20"
    assert run["card_mods"] == {"20": [0, 300, None, None]}
    # golden_cards pruned because last copy of t4 was sold
    assert run["golden_cards"] == []
    # deck_slots remapped old index 21 -> 20 and dropped 20
    assert run["deck_slots"] == [[[0, run["pool"][0]], [20, run["pool"][20]]]]


def test_guards_min_deck_signatures_stage_and_partner(monkeypatch):
    run = _make_shop_run(monkeypatch)
    assert approved_relics.minimum(run) == 20

    # Signature card at index 0 is protected by default
    with pytest.raises(ValueError, match="signature"):
        trader.execute_sale(run, [0])

    # Selling 3 Main Deck cards drops Main Pool from 22 -> 19 (< 20) -> rejected
    with pytest.raises(ValueError, match="Main Deck minimum"):
        trader.execute_sale(run, [18, 19, 20])

    # Tag partner_from guard
    run["partner_from"] = 21
    with pytest.raises(ValueError, match="partner"):
        trader.execute_sale(run, [21])

    # Non-shop stage rejected
    run["stage"] = "draft"
    with pytest.raises(ValueError, match="only be sold while in the shop"):
        trader.execute_sale(run, [20])

