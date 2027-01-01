// Deck Builder integration for Deck Planner (YDK).
// Reads the active plan from localStorage (ygo-deck-planner-v1) shared with code/main.js.

const STORAGE_KEY = "ygo-deck-planner-v1";

function loadActivePlan() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.plans?.[parsed.active] || null;
  } catch {
    return null;
  }
}

function targetCounts(plan) {
  const map = new Map();
  if (!plan) return map;
  for (const id of [...(plan.main || []), ...(plan.extra || [])]) {
    const num = Number(id);
    map.set(num, (map.get(num) || 0) + 1);
  }
  return map;
}

export default function deckBuilder(db) {
  db.addTab({
    id: "planned",
    label: "Planned",
    filter(card) {
      return targetCounts(loadActivePlan()).has(Number(card.id));
    },
  });

  db.addSort({
    id: "planned-first",
    label: "Planned First",
    compare(a, b) {
      const targets = targetCounts(loadActivePlan());
      const ap = targets.has(Number(a.id)) ? 0 : 1;
      const bp = targets.has(Number(b.id)) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      return String(a.name).localeCompare(String(b.name));
    },
  });

  db.addButton({
    id: "auto-add-planned",
    label: "Add Planned",
    title: "Add owned copies of cards in your active .ydk plan",
    onClick(ctx) {
      if (ctx.readOnly) {
        ctx.toast("This duelist uses a fixed deck.");
        return;
      }
      const targets = targetCounts(loadActivePlan());
      if (!targets.size) {
        ctx.toast("No active .ydk plan loaded.");
        return;
      }
      const inDeck = new Map();
      for (const c of ctx.deck()) {
        const id = Number(c.id);
        inDeck.set(id, (inDeck.get(id) || 0) + 1);
      }
      let added = 0;
      for (const c of ctx.cards()) {
        if (c.inDeck) continue;
        const id = Number(c.id);
        const need = targets.get(id) || 0;
        const have = inDeck.get(id) || 0;
        if (have < need) {
          ctx.add(c.index);
          inDeck.set(id, have + 1);
          added++;
        }
      }
      ctx.toast(added ? `Added ${added} planned card${added === 1 ? "" : "s"}.` : "All owned planned cards are already in your deck.");
      ctx.redraw();
    },
  });

  db.addSection({
    id: "plan-bar",
    title: "Deck Plan",
    where: "top",
    render(root, ctx) {
      const plan = loadActivePlan();
      const targets = targetCounts(plan);
      if (!targets.size) {
        root.innerHTML = `<div class="dp-db-bar">No active .ydk plan. Open <strong>Deck Planner</strong> in the shop to import one.</div>`;
        return;
      }
      const owned = new Map();
      const inDeck = new Map();
      for (const c of ctx.cards()) {
        const id = Number(c.id);
        owned.set(id, (owned.get(id) || 0) + 1);
        if (c.inDeck) inDeck.set(id, (inDeck.get(id) || 0) + 1);
      }
      let total = 0;
      let haveTotal = 0;
      let deckTotal = 0;
      for (const [id, need] of targets) {
        total += need;
        haveTotal += Math.min(need, owned.get(id) || 0);
        deckTotal += Math.min(need, inDeck.get(id) || 0);
      }
      root.innerHTML = `<div class="dp-db-bar"><strong>${String(plan.name || "Plan")}</strong> — In Deck: <strong>${deckTotal}/${total}</strong> · Owned: <strong>${haveTotal}/${total}</strong></div>`;
    },
  });
}
