"""Feline Indenture relic: after every Duel victory, gamble 50% of pre-duel Coins (rounded down).

campaign_expansion.finish_duel() calls mod_hooks.duel_ended() -> relic_moment(run, "duel_won")
BEFORE adding the round's duel winnings to run["gold"], so run["gold"] at this hook is
the exact leftover currency from before the match. The flip result is persisted on
run["feline_indenture_flip"] so refreshing cannot reroll a lost flip, and code/main.js
plays the 3D coinflip animation at the start of the next duel.
"""

import random

INTEREST_PERCENT = 50


def calculate_stake(coins: int) -> int:
    """Return 50% of pre-duel Coins rounded down to the nearest whole number."""
    return (max(0, int(coins)) * INTEREST_PERCENT) // 100


def on_duel_won(run, info):
    """Flip a 50/50 coin on 50% of pre-duel Coins after winning a Duel."""
    pre_duel_coins = max(0, int(run.get("gold", 0)))
    stake = calculate_stake(pre_duel_coins)
    if stake <= 0:
        return

    rng = (info or {}).get("rng") or random
    won = bool(rng.randint(0, 1))
    if won:
        run["gold"] = pre_duel_coins + stake
        stats = run.setdefault("stats", {})
        stats["coins_earned"] = int(stats.get("coins_earned", 0)) + stake
        delta = stake
    else:
        run["gold"] = max(0, pre_duel_coins - stake)
        delta = -stake

    run["feline_indenture_flip"] = {
        "id": f"{run.get('loop', 0)}:{run.get('round', 0)}",
        "pre_coins": pre_duel_coins,
        "stake": stake,
        "won": won,
        "delta": delta,
    }
