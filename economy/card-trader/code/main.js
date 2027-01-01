// Card Trader mod UI: injects a "Sell Cards" button into the shop and opens an accessible
// native <dialog> modal (integrating with Esc dismissal and gamepad.js top-layer tracking).

const MOD_ID = "card-trader";
const TYPE_MONSTER = 0x1;
const TYPE_SPELL = 0x2;
const TYPE_TRAP = 0x4;
const EXTRA_DECK_TYPES = 0x40 | 0x2000 | 0x800000 | 0x4000000;

const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

function cardKind(card) {
  const t = Number(card?.data?.type || 0);
  if (t & EXTRA_DECK_TYPES) return "extra";
  if (t & TYPE_MONSTER) return "monster";
  if (t & TYPE_SPELL) return "spell";
  if (t & TYPE_TRAP) return "trap";
  return "other";
}

function cardMap(api) {
  const list = api.content?.()?.cards || [];
  const map = new Map();
  for (const c of list) map.set(Number(c.id), c);
  return map;
}

// Cache of resolved card image URLs (from mod assets, browser Cache API ygo-card-art-v1, or direct path).
const resolvedArt = new Map();
let artCachePromise = null;

function getArtCache() {
  if (!artCachePromise) {
    artCachePromise =
      typeof globalThis.caches !== "undefined"
        ? globalThis.caches.open("ygo-card-art-v1").catch(() => null)
        : Promise.resolve(null);
  }
  return artCachePromise;
}

function cardImage(api, card, id) {
  const numId = Number(id);
  if (resolvedArt.has(numId)) return resolvedArt.get(numId);
  const rel = `assets/cards/${numId}.jpg`;
  const modUrl = api.asset?.(rel);
  if (modUrl && modUrl !== rel) {
    resolvedArt.set(numId, modUrl);
    return modUrl;
  }
  return card?.image || rel;
}

async function hydrateCardImages(api, dlg, items, cardsById) {
  const cache = await getArtCache();
  if (!cache) return;
  const needed = [...new Set(items.map((it) => Number(it.id)))].filter(
    (id) => !resolvedArt.has(id),
  );
  if (!needed.length) return;
  const base = new URL("./", location.href);
  await Promise.all(
    needed.map(async (id) => {
      const rel = `assets/cards/${id}.jpg`;
      const modUrl = api.asset?.(rel);
      if (modUrl && modUrl !== rel) {
        resolvedArt.set(id, modUrl);
        return;
      }
      try {
        const match =
          (await cache.match(new URL(rel, base).href)) ||
          (await cache.match(rel));
        if (match) {
          const blob = await match.blob();
          if (blob && blob.size > 0) {
            const url = URL.createObjectURL(blob);
            resolvedArt.set(id, url);
            for (const img of dlg.querySelectorAll(`img[data-ct-card-id="${id}"]`)) {
              img.src = url;
            }
            return;
          }
        }
      } catch {
        // Fall back to direct path
      }
      resolvedArt.set(id, cardsById.get(id)?.image || rel);
    }),
  );
}

export default function start(api) {
  let dialogEl = null;

  function ensureDialog() {
    if (dialogEl && document.body.contains(dialogEl)) return dialogEl;
    dialogEl = document.createElement("dialog");
    dialogEl.className = "ct-dialog";
    dialogEl.setAttribute("aria-labelledby", "ct-title");
    document.body.append(dialogEl);
    return dialogEl;
  }

  async function openTrader() {
    const opts = api.options || {};
    const reply = await api.command(`mod:${MOD_ID}:quote`, { options: opts });
    const quote = reply?.result || reply;
    if (!quote?.ok) {
      api.toast(quote?.error || "Card Trader is unavailable right now.");
      return;
    }

    const cardsById = cardMap(api);
    const dlg = ensureDialog();
    const ui = {
      quote,
      selected: new Set(),
      filter: "trunk",
      search: "",
      sort: "value-desc",
      confirming: false,
      busy: false,
    };

    const selectedMainCount = () => {
      let n = 0;
      for (const idx of ui.selected) {
        const it = ui.quote.items[idx];
        if (it?.main_eligible) n++;
      }
      return n;
    };

    const selectedSummary = () => {
      let coins = 0;
      let risky = false;
      for (const idx of ui.selected) {
        const it = ui.quote.items[idx];
        if (!it) continue;
        coins += it.coins;
        if (it.in_deck || it.tier >= 4 || it.misprint) risky = true;
      }
      return { count: ui.selected.size, coins, risky };
    };

    const visibleItems = () => {
      const q = ui.search.trim().toLowerCase();
      const list = ui.quote.items.filter((it) => {
        const card = cardsById.get(it.id);
        const kind = cardKind(card);
        if (ui.filter === "trunk" && it.in_deck) return false;
        if (ui.filter === "monster" && kind !== "monster") return false;
        if (ui.filter === "spell" && kind !== "spell") return false;
        if (ui.filter === "trap" && kind !== "trap") return false;
        if (ui.filter === "extra" && kind !== "extra") return false;
        if (q) {
          const name = (card?.name || String(it.id)).toLowerCase();
          if (!name.includes(q)) return false;
        }
        return true;
      });
      list.sort((a, b) => {
        const na = cardsById.get(a.id)?.name || String(a.id);
        const nb = cardsById.get(b.id)?.name || String(b.id);
        if (ui.sort === "value-desc") return b.coins - a.coins || na.localeCompare(nb);
        if (ui.sort === "value-asc") return a.coins - b.coins || na.localeCompare(nb);
        return na.localeCompare(nb);
      });
      return list;
    };

    async function doSell() {
      if (ui.busy || !ui.selected.size) return;
      ui.busy = true;
      draw();
      try {
        const res = await api.command(`mod:${MOD_ID}:sell`, {
          indices: [...ui.selected],
          options: opts,
        });
        const out = res?.result || res;
        if (!out?.ok) {
          api.toast(out?.error || "Could not sell selected cards.");
          ui.busy = false;
          ui.confirming = false;
          draw();
          return;
        }
        // Reload authoritative state() so shop coin balance, pool, and deck stay in sync.
        const slot = api.state?.()?.activeSlot || 1;
        await api.command("select-slot", slot);
        api.playSound?.("assets/sfx/purchase.mp3", 1);
        const suffix = out.deck_below_min
          ? " — Fill your deck in Edit Deck before dueling."
          : "";
        api.toast(`Sold ${out.sold_count} card${out.sold_count === 1 ? "" : "s"} for +${out.coins_gained} Coins${suffix}`);
        api.render?.();

        // Refresh modal quote for continued selling.
        const nextReply = await api.command(`mod:${MOD_ID}:quote`, { options: opts });
        const nextQuote = nextReply?.result || nextReply;
        if (!nextQuote?.ok) {
          dlg.close();
          return;
        }
        ui.quote = nextQuote;
        ui.selected.clear();
        ui.confirming = false;
        ui.busy = false;
        draw();
      } catch (err) {
        api.toast(`Trade-in failed: ${err?.message || err}`);
        ui.busy = false;
        ui.confirming = false;
        draw();
      }
    }

    function selectAllVisibleSafe() {
      const items = visibleItems();
      // Prefer trunk copies first so active deck cards stay untouched when possible.
      const ordered = [...items].sort((a, b) => Number(a.in_deck) - Number(b.in_deck));
      let mainChosen = selectedMainCount();
      for (const it of ordered) {
        if (it.locked_reason || ui.selected.has(it.index)) continue;
        if (it.main_eligible) {
          if (mainChosen >= ui.quote.max_main_sellable) continue;
          mainChosen++;
        }
        ui.selected.add(it.index);
      }
      ui.confirming = false;
      draw();
    }

    function selectAllTrunkSafe() {
      ui.selected.clear();
      let mainChosen = 0;
      for (const it of ui.quote.items) {
        if (it.in_deck || it.locked_reason) continue;
        if (it.main_eligible) {
          if (mainChosen >= ui.quote.max_main_sellable) continue;
          mainChosen++;
        }
        ui.selected.add(it.index);
      }
      const { count, risky } = selectedSummary();
      if (!count) {
        api.toast("No sellable trunk cards available.");
        draw();
        return;
      }
      if (risky) {
        ui.confirming = true;
        draw();
      } else {
        void doSell();
      }
    }

    function draw() {
      const items = visibleItems();
      const { count, coins, risky } = selectedSummary();
      const mainChosen = selectedMainCount();
      const mainRoom = ui.quote.max_main_sellable - mainChosen;
      const sellPct = ui.quote.options?.sell_percent ?? 15;
      const trunkSellableCount = ui.quote.items.filter(
        (it) => !it.in_deck && !it.locked_reason,
      ).length;
      const tabs = [
        ["trunk", "Trunk Only"],
        ["all", "All Owned"],
        ["monster", "Monsters"],
        ["spell", "Spells"],
        ["trap", "Traps"],
        ["extra", "Extra"],
      ];

      dlg.innerHTML = `
        <div class="ct-head">
          <div>
            <h1 id="ct-title">Sell Cards (${sellPct}% Base Value)</h1>
          </div>
          <div class="ct-stats">
            <span class="ct-pill ct-pill-gold">${ui.quote.gold} Coins</span>
            <span class="ct-pill">Main Pool: ${ui.quote.total_main_pool - mainChosen} / Min ${ui.quote.min_main}</span>
            <button type="button" class="ct-close" data-ct="close">Close</button>
          </div>
        </div>
        <div class="ct-controls">
          <div class="ct-search-wrap">
            <label for="ct-search">Search</label>
            <input id="ct-search" type="search" value="${esc(ui.search)}" placeholder="Card name..." />
          </div>
          <div class="ct-tabs" role="group" aria-label="Filter owned cards">
            ${tabs
              .map(
                ([id, label]) =>
                  `<button type="button" class="ct-tab" data-ct-tab="${id}" aria-pressed="${ui.filter === id}">${label}</button>`,
              )
              .join("")}
          </div>
          <select class="ct-sort" aria-label="Sort cards" data-ct="sort">
            <option value="value-desc"${ui.sort === "value-desc" ? " selected" : ""}>Highest Value</option>
            <option value="value-asc"${ui.sort === "value-asc" ? " selected" : ""}>Lowest Value</option>
            <option value="name"${ui.sort === "name" ? " selected" : ""}>Name A–Z</option>
          </select>
          <button type="button" class="ct-tab" data-ct="select-all" ${items.length && !ui.busy ? "" : "disabled"}>Select All Safe</button>
        </div>
        <div class="ct-body">
          ${
            items.length
              ? `<div class="ct-grid">
                  ${items
                    .map((it) => {
                      const card = cardsById.get(it.id);
                      const name = card?.name || `Card #${it.id}`;
                      const picked = ui.selected.has(it.index);
                      const blockedByFloor = !picked && it.main_eligible && mainRoom <= 0;
                      const disabled = Boolean(it.locked_reason || blockedByFloor || ui.busy);
                      const tags = [];
                      tags.push(
                        it.in_deck
                          ? `<span class="ct-tag ct-tag-deck">In Deck</span>`
                          : `<span class="ct-tag">Trunk</span>`,
                      );
                      if (it.signature) tags.push(`<span class="ct-tag ct-tag-warn">Signature</span>`);
                      if (it.misprint) tags.push(`<span class="ct-tag ct-tag-warn">Misprint</span>`);
                      const reason = it.locked_reason || (blockedByFloor ? "At Main Deck minimum" : "");
                      return `
                        <button type="button" class="ct-card" data-ct-idx="${it.index}"
                          aria-pressed="${picked}"
                          aria-label="${esc(`${name}, +${it.coins} coins${it.in_deck ? ", in deck" : ", in trunk"}${reason ? `, ${reason}` : ""}`)}"
                          ${disabled ? "disabled" : ""}
                          ${reason ? `title="${esc(reason)}"` : ""}>
                          <span class="ct-price">+${it.coins}</span>
                          <img data-ct-card-id="${it.id}" src="${esc(cardImage(api, card, it.id))}" alt="${esc(name)}" />
                          <span class="ct-card-name">${esc(name)}</span>
                          <span class="ct-tags">${tags.join("")}</span>
                        </button>`;
                    })
                    .join("")}
                </div>`
              : `<div class="ct-empty">No matching cards in this view. Try switching to <strong>All Owned</strong>.</div>`
          }
        </div>
        <div class="ct-foot">
          ${
            ui.confirming
              ? `<div class="ct-confirm-bar" role="alert">
                  <span>Confirm selling <strong>${count}</strong> card${count === 1 ? "" : "s"} (includes in-deck, Tier 4, or misprinted cards) for <strong>+${coins} Coins</strong>?</span>
                  <div class="ct-actions">
                    <button type="button" class="ct-btn" data-ct="cancel-confirm" autofocus>Cancel</button>
                    <button type="button" class="ct-btn ct-btn-primary" data-ct="confirm-sell" ${ui.busy ? "disabled" : ""}>Confirm Sale (+${coins})</button>
                  </div>
                </div>`
              : `<span>${count ? `Selected: <strong>${count}</strong> card${count === 1 ? "" : "s"} (+${coins} Coins)` : "Click cards or use Select All Safe for bulk trade-in."}</span>
                <div class="ct-actions">
                  <button type="button" class="ct-btn" data-ct="sell-all-trunk" ${trunkSellableCount && !ui.busy ? "" : "disabled"}>Sell All Trunk</button>
                  <button type="button" class="ct-btn" data-ct="clear" ${count && !ui.busy ? "" : "disabled"}>Clear</button>
                  <button type="button" class="ct-btn ct-btn-primary" data-ct="sell" ${count && !ui.busy ? "" : "disabled"}>${
                    ui.busy ? "Selling..." : `Sell ${count || ""} Card${count === 1 ? "" : "s"}${coins ? ` (+${coins})` : ""}`
                  }</button>
                </div>`
          }
        </div>
      `;
      void hydrateCardImages(api, dlg, items, cardsById);

      const searchInput = dlg.querySelector("#ct-search");
      searchInput?.addEventListener("input", (e) => {
        ui.search = e.target.value;
        ui.confirming = false;
        draw();
        const next = dlg.querySelector("#ct-search");
        if (next) {
          next.focus();
          next.setSelectionRange(next.value.length, next.value.length);
        }
      });

      dlg.querySelector('[data-ct="sort"]')?.addEventListener("change", (e) => {
        ui.sort = e.target.value;
        draw();
      });

      dlg.onclick = (e) => {
        const btn = e.target.closest("button");
        if (!btn) return;
        const action = btn.dataset.ct;
        if (action === "close") {
          dlg.close();
          return;
        }
        if (action === "select-all") {
          selectAllVisibleSafe();
          return;
        }
        if (action === "sell-all-trunk") {
          selectAllTrunkSafe();
          return;
        }
        if (action === "clear") {
          ui.selected.clear();
          ui.confirming = false;
          draw();
          return;
        }
        if (action === "cancel-confirm") {
          ui.confirming = false;
          draw();
          return;
        }
        if (action === "confirm-sell") {
          void doSell();
          return;
        }
        if (action === "sell") {
          if (risky) {
            ui.confirming = true;
            draw();
          } else {
            void doSell();
          }
          return;
        }
        if (btn.dataset.ctTab) {
          ui.filter = btn.dataset.ctTab;
          ui.confirming = false;
          draw();
          return;
        }
        if (btn.dataset.ctIdx !== undefined) {
          const idx = Number(btn.dataset.ctIdx);
          if (ui.selected.has(idx)) ui.selected.delete(idx);
          else ui.selected.add(idx);
          ui.confirming = false;
          draw();
        }
      };
    }

    draw();
    if (!dlg.open) dlg.showModal();
  }

  api.on("shop", ({ run, addButton }) => {
    if (!run || run.stage !== "shop") return;
    addButton("Sell Cards", () => {
      void openTrader();
    });
  });
}
