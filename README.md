# Mod Series A — YGO Rogue Duelist

A categorized collection of standalone mods for **YGO Rogue Duelist**, organized by mod type.

## Included Mods

| Category | Mod | Version | Package | Summary |
| :--- | :--- | :---: | :--- | :--- |
| **Economy** | **Card Trader** | `1.2.0` | `dist/card-trader.zip` | Sell owned cards (individually or in bulk) in the shop for Coins equal to a configurable percentage (default **15%**) of their unmodified base shop cost. |
| **Relics** | **Feline Indenture** | `2.0.0` | `dist/feline-indenture.zip` | After every Duel victory, gamble **50%** of your pre-duel Coins (rounded down) on a witty 3D coinflip when the next duel starts (**Heads = +50%**, **Tails = -50%**). |
| **Utility** | **Deck Planner (YDK)** | `1.0.0` | `dist/deck-planner.zip` | TFT-style target decklist planner using standard `.ydk` files: highlights needed singles (`NEED N`) and booster packs (`★ N planned`) in the shop, and adds a `Planned` tab, sort, progress bar, and `Add Planned` button in the Deck Builder. |

## Installing

1. Download the desired `.zip` file(s) from `dist/`.
2. In **YGO Rogue Duelist**, open **Mods → Install a mod…** and select the `.zip`.
3. Click **Trust** when prompted (these mods contain JS/Python code) and restart the game.

## Building & Testing

```powershell
# Build all 3 categorized mod ZIPs into dist/
py -3 tools/build_all.py

# Run Python unit tests (Card Trader + Feline Indenture)
py -3 -m pytest tests/test_trader_python.py tests/test_feline_indenture.py -v

# Run Deck Planner JS unit tests & Mod Manager ZIP inspection
node tests/test_deck_planner.mjs
node tests/verify_all_zips.mjs
```
