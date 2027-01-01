"""RPC command entry point for the Card Trader mod (mod:card-trader:<action>)."""

import mobile_backend

from . import trader


def dispatch(name, value, save):
    """Handle 'quote' and 'sell' commands from code/main.js."""
    payload = value if isinstance(value, dict) else {}
    options = payload.get("options") if isinstance(payload.get("options"), dict) else payload

    if name == "quote":
        return trader.build_quote(mobile_backend.run, options)

    if name == "sell":
        indices = payload.get("indices", [])
        result = trader.execute_sale(mobile_backend.run, indices, options)
        # Writing to ModSave sets persist=True on mobile_backend's partial reply,
        # ensuring mobile.js flushes updated /game/saves (run.json & profile.json) to disk.
        history = save.read({"cards_sold": 0, "coins_earned": 0})
        if not isinstance(history, dict):
            history = {"cards_sold": 0, "coins_earned": 0}
        history["cards_sold"] = int(history.get("cards_sold", 0)) + result["sold_count"]
        history["coins_earned"] = (
            int(history.get("coins_earned", 0)) + result["coins_gained"]
        )
        save.write(history)
        return result

    return {"ok": False, "error": f"Unknown Card Trader command: {name}"}
