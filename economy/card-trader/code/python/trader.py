"""Card Trader domain logic: unmodified 70% base shop pricing and safe pool mutation.

Imports the game's authoritative Python modules (`campaign`, `single_prices`, `content`,
`approved_relics`, `cursed_relics`, `run_timeline`) so pricing, deck minimums, and save
invariants stay 100% consistent with the running game.
"""

from typing import Any

import approved_relics
import campaign as g
import content
import cursed_relics
import run_timeline
import single_prices

DEFAULT_SELL_PERCENT = 15
MIN_SELL_PERCENT = 5
MAX_SELL_PERCENT = 50
VALID_BASES = ("midpoint", "low", "high")


def _norm_options(options: dict[str, Any] | None) -> dict[str, Any]:
    raw = options if isinstance(options, dict) else {}
    basis = str(raw.get("price_basis", "midpoint")).lower()
    if basis not in VALID_BASES:
        basis = "midpoint"
    try:
        pct = int(raw.get("sell_percent", DEFAULT_SELL_PERCENT))
    except (TypeError, ValueError):
        pct = DEFAULT_SELL_PERCENT
    pct = max(MIN_SELL_PERCENT, min(MAX_SELL_PERCENT, pct))
    return {
        "sell_percent": pct,
        "price_basis": basis,
        "allow_deck_cards": bool(raw.get("allow_deck_cards", True)),
        "protect_signatures": bool(raw.get("protect_signatures", True)),
        "count_coins_earned": bool(raw.get("count_coins_earned", True)),
    }


def sell_value(
    card_id: int,
    basis: str = "midpoint",
    sell_percent: int = DEFAULT_SELL_PERCENT,
) -> dict[str, Any]:
    """Compute sell_percent% of a card's unmodified base shop cost from single_prices.py.

    Explicitly bypasses shop discounts, relic price multipliers, Blood Toll, and
    mod shop multipliers.
    """
    lo, hi = single_prices.price_range(card_id)
    card_tier = single_prices.tier(card_id)
    if basis == "low":
        base = float(lo)
    elif basis == "high":
        base = float(hi)
    else:
        base = (lo + hi) / 2.0
    rate = max(MIN_SELL_PERCENT, min(MAX_SELL_PERCENT, int(sell_percent))) / 100.0
    coins = max(1, int(base * rate + 0.5))
    return {"tier": card_tier, "lo": lo, "hi": hi, "base": base, "coins": coins}


def _player_pool_limit(run: dict[str, Any]) -> int:
    pool = run.get("pool") or []
    partner_from = run.get("partner_from")
    if isinstance(partner_from, int) and 0 <= partner_from <= len(pool):
        return partner_from
    return len(pool)


def _is_main_eligible(run: dict[str, Any], card_id: int) -> bool:
    return not g.is_extra(card_id) and not g.ritual_set_aside(run, card_id)


def _shop_blocked_reason(run: dict[str, Any] | None) -> str | None:
    if not run:
        return "No active run."
    if run.get("stage") != "shop":
        return "Cards can only be sold while in the shop."
    if not run_timeline.shop_open(run):
        return "The shop is closed."
    if content.copies_deck(run):
        return "Copycat uses a borrowed deck and cannot sell cards."
    if content.fixed_deck(run):
        return "Fixed-deck duelists cannot sell cards."
    return None


def build_quote(run: dict[str, Any] | None, options: dict[str, Any] | None = None) -> dict[str, Any]:
    """Return every player-owned card in run['pool'] with its 70% base sell value and locks."""
    opts = _norm_options(options)
    blocked = _shop_blocked_reason(run)
    if blocked:
        return {"ok": False, "error": blocked}

    assert run is not None
    pool = run.get("pool") or []
    limit = _player_pool_limit(run)
    selected = set(run.get("selected") or [])
    card_mods = run.get("card_mods") or {}
    golden_ids = set(run.get("golden_cards") or [])
    sig_count = len(run.get("guaranteed") or [])
    min_main = int(approved_relics.minimum(run))

    total_main_pool = sum(
        1 for i in range(limit) if _is_main_eligible(run, pool[i])
    )
    active_main = g.main_deck_count(run, g.deck(run))
    max_main_sellable = max(0, total_main_pool - min_main)

    items = []
    for idx in range(limit):
        cid = int(pool[idx])
        in_deck = idx in selected
        signature = idx < sig_count
        misprint = str(idx) in card_mods
        golden = cid in golden_ids
        main_eligible = _is_main_eligible(run, cid)
        val = sell_value(cid, opts["price_basis"], opts["sell_percent"])

        locked_reason = None
        if signature and opts["protect_signatures"]:
            locked_reason = "Signature card (protected)"
        elif in_deck and not opts["allow_deck_cards"]:
            locked_reason = "In active deck"

        items.append(
            {
                "index": idx,
                "id": cid,
                "in_deck": in_deck,
                "signature": signature,
                "misprint": misprint,
                "golden": golden,
                "main_eligible": main_eligible,
                "tier": val["tier"],
                "lo": val["lo"],
                "hi": val["hi"],
                "coins": val["coins"],
                "locked_reason": locked_reason,
            }
        )

    return {
        "ok": True,
        "gold": int(run.get("gold", 0)),
        "min_main": min_main,
        "total_main_pool": total_main_pool,
        "active_main": active_main,
        "max_main_sellable": max_main_sellable,
        "options": opts,
        "items": items,
    }


def execute_sale(
    run: dict[str, Any] | None,
    indices: list[int],
    options: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Validate and atomically sell the chosen pool indices for 70% unmodified base coins."""
    opts = _norm_options(options)
    blocked = _shop_blocked_reason(run)
    if blocked:
        raise ValueError(blocked)
    assert run is not None
    cursed_relics.require_choice(run)

    if not isinstance(indices, list) or not indices:
        raise ValueError("Select at least one card to sell.")

    pool = run.get("pool") or []
    limit = _player_pool_limit(run)
    selected = set(run.get("selected") or [])
    sig_count = len(run.get("guaranteed") or [])

    clean_indices: list[int] = []
    seen: set[int] = set()
    for raw_idx in indices:
        if isinstance(raw_idx, bool):
            raise ValueError("Invalid card index.")
        idx = int(raw_idx)
        if idx in seen:
            continue
        if idx < 0 or idx >= limit:
            raise ValueError("Selected card is out of range or belongs to your partner.")
        if idx < sig_count and opts["protect_signatures"]:
            raise ValueError("Starter signature cards are protected.")
        if idx in selected and not opts["allow_deck_cards"]:
            raise ValueError("Remove cards from your active deck before selling them.")
        seen.add(idx)
        clean_indices.append(idx)

    if not clean_indices:
        raise ValueError("Select at least one card to sell.")

    min_main = int(approved_relics.minimum(run))
    total_main_pool = sum(
        1 for i in range(limit) if _is_main_eligible(run, pool[i])
    )
    selling_main = sum(
        1 for idx in clean_indices if _is_main_eligible(run, pool[idx])
    )
    if total_main_pool - selling_main < min_main:
        raise ValueError(
            f"Cannot sell below your Main Deck minimum ({min_main} cards)."
        )

    total_coins = sum(
        sell_value(int(pool[idx]), opts["price_basis"], opts["sell_percent"])["coins"]
        for idx in clean_indices
    )

    removed_set = set(clean_indices)
    remap: dict[int, int] = {}
    new_pool: list[int] = []
    for old_idx, cid in enumerate(pool):
        if old_idx in removed_set:
            continue
        remap[old_idx] = len(new_pool)
        new_pool.append(cid)

    run["pool"] = new_pool
    run["selected"] = [
        remap[i] for i in (run.get("selected") or []) if i in remap
    ]

    if run.get("card_mods"):
        run["card_mods"] = {
            str(remap[int(k)]): v
            for k, v in run["card_mods"].items()
            if int(k) in remap
        }

    if run.get("guaranteed"):
        sold_sigs = {i for i in removed_set if i < sig_count}
        if sold_sigs:
            run["guaranteed"] = [
                cid for i, cid in enumerate(run["guaranteed"]) if i not in sold_sigs
            ]

    if run.get("deck_slots"):
        updated_slots = []
        for slot in run["deck_slots"]:
            if not isinstance(slot, list):
                updated_slots.append(slot)
                continue
            updated_slots.append(
                [
                    [remap[pair[0]], pair[1]]
                    for pair in slot
                    if isinstance(pair, list) and len(pair) == 2 and pair[0] in remap
                ]
            )
        run["deck_slots"] = updated_slots

    if run.get("golden_cards"):
        remaining_ids = set(new_pool)
        run["golden_cards"] = [
            cid for cid in run["golden_cards"] if cid in remaining_ids
        ]

    if isinstance(run.get("partner_from"), int):
        sold_before_partner = sum(1 for i in removed_set if i < run["partner_from"])
        run["partner_from"] = max(0, run["partner_from"] - sold_before_partner)

    run["gold"] = int(run.get("gold", 0)) + total_coins
    if opts["count_coins_earned"]:
        stats = run.setdefault("stats", {})
        stats["coins_earned"] = int(stats.get("coins_earned", 0)) + total_coins

    g.update_profile(run)
    g.save(run)

    active_main = g.main_deck_count(run, g.deck(run))
    return {
        "ok": True,
        "sold_count": len(clean_indices),
        "coins_gained": total_coins,
        "gold": int(run.get("gold", 0)),
        "active_main": active_main,
        "min_main": min_main,
        "deck_below_min": active_main < min_main,
    }
