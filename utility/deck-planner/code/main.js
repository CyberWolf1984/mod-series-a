// Deck Planner (YDK) — TFT-style target decklist planner with .ydk import/export,
// shop single & booster pack highlighting, and persistent localStorage plans.

const STORAGE_KEY = "ygo-deck-planner-v1";
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

function parseYdk(text) {
  const result = { main: [], extra: [], side: [] };
  let zone = "main";
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line === "#main") {
      zone = "main";
      continue;
    }
    if (line === "#extra") {
      zone = "extra";
      continue;
    }
    if (line === "!side") {
      zone = "side";
      continue;
    }
    if (line.startsWith("#") || line.startsWith("!")) continue;
    if (/^\d+$/.test(line)) result[zone].push(Number(line));
  }
  return result;
}

function exportYdk(plan) {
  const lines = ["#created by Deck Planner (YGO Rogue Duelist)"];
  lines.push("#main", ...(plan?.main || []).map(String));
  lines.push("#extra", ...(plan?.extra || []).map(String));
  lines.push("!side", ...(plan?.side || []).map(String));
  return lines.join("\n") + "\n";
}

function planCounts(plan) {
  const map = new Map();
  for (const id of [...(plan?.main || []), ...(plan?.extra || [])]) {
    map.set(Number(id), (map.get(Number(id)) || 0) + 1);
  }
  return map;
}

function missingCounts(plan, pool) {
  const target = planCounts(plan);
  const owned = new Map();
  for (const id of pool || []) owned.set(Number(id), (owned.get(Number(id)) || 0) + 1);
  const missing = new Map();
  for (const [id, need] of target) {
    const left = need - (owned.get(id) || 0);
    if (left > 0) missing.set(id, left);
  }
  return missing;
}

function packPlanHits(pack, missingMap) {
  if (!pack || !missingMap?.size) return 0;
  const seen = new Set();
  for (const id of [...(pack.common || []), ...(pack.rare || [])]) {
    const num = Number(id);
    if (missingMap.has(num)) seen.add(num);
  }
  return seen.size;
}

const EXTRA_DECK_TYPES = 0x40 | 0x2000 | 0x800000 | 0x4000000;

function validatePlan(plan, cardsById, run = null) {
  const errors = [];
  const cardErrors = new Map();
  const addCardErr = (id, msg) => {
    if (!cardErrors.has(id)) cardErrors.set(id, []);
    const list = cardErrors.get(id);
    if (!list.includes(msg)) list.push(msg);
  };

  const main = plan?.main || [];
  const extra = plan?.extra || [];
  const side = plan?.side || [];
  const mainMax = run?.deck_rules?.max ?? 60;
  const extraMax = run?.deck_rules?.extra ?? 15;
  const minMain = run?.deck_rules?.min ?? 40;
  const singleton = (run?.artifacts || []).includes("cursed_singleton_pact");
  const unlimited = (run?.artifacts || []).includes("broken_limiter");
  const defaultLimit = unlimited ? null : singleton ? 1 : (run?.deck_rules?.copies ?? 3);
  const customLimits = run?.deck_rules?.cards || {};

  if (main.length > 0 && main.length < minMain) {
    errors.push({ kind: "size", message: `Main Deck has ${main.length} cards (needs at least ${minMain}).` });
  }
  if (main.length > mainMax) {
    errors.push({ kind: "size", message: `Main Deck has ${main.length} cards (maximum is ${mainMax}).` });
  }
  if (extra.length > extraMax) {
    errors.push({ kind: "size", message: `Extra Deck has ${extra.length} cards (maximum is ${extraMax}).` });
  }

  const unknownIds = new Set();
  const checkZone = (ids, zone) => {
    for (const rawId of ids) {
      const id = Number(rawId);
      const card = cardsById.get(id);
      if (!card) {
        unknownIds.add(id);
        addCardErr(id, `Card #${id} does not exist in the game yet.`);
        continue;
      }
      const isExtra = Boolean(Number(card?.data?.type || 0) & EXTRA_DECK_TYPES);
      if (zone === "main" && isExtra) {
        const msg = `${card.name} is an Extra Deck monster and cannot be in the Main Deck.`;
        addCardErr(id, msg);
        errors.push({ kind: "zone", cardId: id, message: msg });
      } else if (zone === "extra" && !isExtra) {
        const msg = `${card.name} is not an Extra Deck monster and cannot be in the Extra Deck.`;
        addCardErr(id, msg);
        errors.push({ kind: "zone", cardId: id, message: msg });
      }
    }
  };
  checkZone(main, "main");
  checkZone(extra, "extra");
  checkZone(side, "side");

  for (const id of unknownIds) {
    errors.push({ kind: "missing", cardId: id, message: `Card #${id} is not in the game (yet).` });
  }

  const counts = new Map();
  const repId = new Map();
  for (const rawId of [...main, ...extra]) {
    const id = Number(rawId);
    const card = cardsById.get(id);
    if (!card) continue;
    const aliasId = Number(card?.data?.alias || 0);
    const baseCard = (aliasId && cardsById.get(aliasId)) || card;
    const key = String(baseCard.name || id).toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
    if (!repId.has(key)) repId.set(key, { id, name: baseCard.name || `Card #${id}` });
  }
  for (const [key, count] of counts) {
    const { id, name } = repId.get(key);
    const cardLimit = customLimits[String(id)] ?? defaultLimit;
    if (cardLimit !== null && count > cardLimit) {
      const msg =
        cardLimit === 0
          ? `${name} is Forbidden.`
          : `${name} has ${count} copies (max ${cardLimit} allowed).`;
      addCardErr(id, msg);
      errors.push({ kind: "limit", cardId: id, message: msg });
    }
  }

  return { valid: errors.length === 0, errors, cardErrors, unknownIds };
}

function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && parsed.active) return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return {
    active: "default",
    plans: { default: { name: "My Target Deck", main: [], extra: [], side: [] } },
  };
}

function saveStore(store) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage errors
  }
}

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

async function hydrateArt(dlg, ids, cardsById) {
  const cache = await getArtCache();
  if (!cache) return;
  const base = new URL("./", location.href);
  const needed = [...new Set(ids)].filter((id) => !resolvedArt.has(id));
  await Promise.all(
    needed.map(async (id) => {
      const rel = `assets/cards/${id}.jpg`;
      try {
        const hit = (await cache.match(new URL(rel, base).href)) || (await cache.match(rel));
        if (hit) {
          const blob = await hit.blob();
          if (blob?.size) {
            const url = URL.createObjectURL(blob);
            resolvedArt.set(id, url);
            for (const img of dlg.querySelectorAll(`img[data-dp-card="${id}"]`)) img.src = url;
            return;
          }
        }
      } catch {
        // Ignore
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
    dialogEl.className = "dp-dialog";
    dialogEl.setAttribute("aria-labelledby", "dp-title");
    document.body.append(dialogEl);
    return dialogEl;
  }

  function decorateShop(root, run, content) {
    const opts = api.options || {};
    const store = loadStore();
    const plan = store.plans[store.active];
    if (!plan || (!plan.main.length && !plan.extra.length)) return;
    const missing = missingCounts(plan, run?.pool || []);
    if (!missing.size) return;

    const packsById = new Map();
    for (const p of content?.packs || []) packsById.set(String(p.id), p);

    for (const old of root.querySelectorAll(".dp-badge")) old.remove();
    for (const old of root.querySelectorAll(".dp-wanted")) old.classList.remove("dp-wanted");

    (run?.shop || []).forEach((item, idx) => {
      const tile = root.querySelector(`[data-shop-item="${idx}"]`)?.closest(".shop-product");
      if (!tile || item.sold) return;
      if (item.kind === "single" && opts.highlight_shop_singles !== false) {
        const need = missing.get(Number(item.id));
        if (need > 0) {
          tile.classList.add("dp-wanted");
          const badge = document.createElement("span");
          badge.className = "dp-badge";
          badge.textContent = `NEED ${need}`;
          tile.append(badge);
        }
      } else if (item.kind === "pack" && opts.highlight_shop_packs !== false) {
        const hits = packPlanHits(packsById.get(String(item.id)), missing);
        if (hits > 0) {
          tile.classList.add("dp-wanted");
          const badge = document.createElement("span");
          badge.className = "dp-badge";
          badge.textContent = `★ ${hits} planned`;
          tile.append(badge);
        }
      }
    });
  }

function renderHighlightedYdk(text, cardsById, validation) {
  const lines = String(text || "").split(/\r?\n/);
  if (!text.trim()) {
    return `<span class="dp-hl-comment">// Paste or import a .ydk file to see live syntax highlighting</span>`;
  }
  return lines
    .map((raw) => {
      const trimmed = raw.trim();
      if (!trimmed) return `<span class="dp-hl-line"> </span>`;
      if (trimmed === "#main" || trimmed === "#extra" || trimmed === "!side") {
        return `<span class="dp-hl-line dp-hl-header">${esc(trimmed)}</span>`;
      }
      if (trimmed.startsWith("#") || trimmed.startsWith("!")) {
        return `<span class="dp-hl-line dp-hl-comment">${esc(raw)}</span>`;
      }
      if (/^\d+$/.test(trimmed)) {
        const id = Number(trimmed);
        const card = cardsById.get(id);
        const errs = validation.cardErrors.get(id) || [];
        if (!card) {
          return `<span class="dp-hl-line"><span class="dp-hl-error">${esc(trimmed)}</span><span class="dp-hl-reason">// Not in game</span></span>`;
        }
        if (errs.length) {
          return `<span class="dp-hl-line"><span class="dp-hl-error">${esc(trimmed)}</span><span class="dp-hl-reason">// ${esc(card.name)} — ${esc(errs[0])}</span></span>`;
        }
        return `<span class="dp-hl-line"><span class="dp-hl-valid">${esc(trimmed)}</span><span class="dp-hl-card-hint">// ${esc(card.name)}</span></span>`;
      }
      return `<span class="dp-hl-line"><span class="dp-hl-error">${esc(raw)}</span><span class="dp-hl-reason">// Invalid passcode</span></span>`;
    })
    .join("");
}

function openPlanner() {
    const dlg = ensureDialog();
    const cardsById = new Map();
    for (const c of api.content?.()?.cards || []) cardsById.set(Number(c.id), c);
    const initialStore = loadStore();
    const initialPlan = initialStore.plans[initialStore.active];
    let draftName = initialPlan?.name || "My Target Deck";
    let draftYdk =
      initialPlan && (initialPlan.main?.length || initialPlan.extra?.length || initialPlan.side?.length)
        ? exportYdk(initialPlan)
        : "";
    let showPaste = !draftYdk;

    function draw() {
      const store = loadStore();
      const plan = store.plans[store.active] || { name: "My Target Deck", main: [], extra: [], side: [] };
      const run = api.state?.()?.run || null;
      const pool = run?.pool || [];
      const draftParsed = parseYdk(draftYdk);
      const draftValidation = validatePlan(draftParsed, cardsById, run);
      const owned = new Map();
      for (const id of pool) owned.set(Number(id), (owned.get(Number(id)) || 0) + 1);
      const targets = planCounts(plan);
      let ownedTotal = 0;
      let targetTotal = 0;
      for (const [id, need] of targets) {
        targetTotal += need;
        ownedTotal += Math.min(need, owned.get(id) || 0);
      }

      const renderZone = (label, key) => {
        const counts = new Map();
        for (const id of plan[key] || []) counts.set(Number(id), (counts.get(Number(id)) || 0) + 1);
        if (!counts.size) return "";
        const ids = [...counts.keys()];
        return `
          <h2 class="dp-section-title">${label} (${plan[key].length})</h2>
          <div class="dp-grid">
            ${ids
              .map((id) => {
                const need = counts.get(id);
                const have = owned.get(id) || 0;
                const card = cardsById.get(id);
                const name = card?.name || `Card #${id}`;
                const src = resolvedArt.get(id) || card?.image || `assets/cards/${id}.jpg`;
                return `
                  <div class="dp-card${have >= need ? " dp-complete" : ""}">
                    <img data-dp-card="${id}" src="${esc(src)}" alt="${esc(name)}" />
                    <span class="dp-card-name">${esc(name)}</span>
                    <div class="dp-card-meta">
                      <span>${have}/${need}</span>
                      <button type="button" class="dp-rm" data-dp-rm="${key}:${id}">-1</button>
                    </div>
                  </div>`;
              })
              .join("")}
          </div>`;
      };

      const errorBanner =
        showPaste && !draftValidation.valid && (draftParsed.main.length || draftParsed.extra.length || draftParsed.side.length)
          ? `<div class="dp-errors" role="alert">
              <div class="dp-errors-head">
                <span class="dp-errors-title">${draftValidation.errors.length} problem${draftValidation.errors.length === 1 ? "" : "s"} in .ydk</span>
                ${
                  draftValidation.unknownIds.size
                    ? `<button type="button" class="dp-btn" data-dp="strip-unknown">Remove ${draftValidation.unknownIds.size} unavailable card${draftValidation.unknownIds.size === 1 ? "" : "s"}</button>`
                    : ""
                }
              </div>
              <ul>${draftValidation.errors
                .slice(0, 8)
                .map((e) => `<li><span class="dp-squiggle">${esc(e.message)}</span></li>`)
                .join("")}${draftValidation.errors.length > 8 ? `<li>…and ${draftValidation.errors.length - 8} more</li>` : ""}</ul>
            </div>`
          : "";

      dlg.innerHTML = `
        <div class="dp-head">
          <h1 id="dp-title">Deck Planner (YDK) — ${ownedTotal}/${targetTotal} Owned</h1>
          <button type="button" class="dp-btn" data-dp="close">Close</button>
        </div>
        <div class="dp-toolbar">
          <input class="dp-input" id="dp-plan-name" value="${esc(draftName)}" aria-label="Plan name" />
          <label class="dp-btn" style="display:inline-flex;align-items:center;">
            Import .ydk
            <input type="file" id="dp-file" accept=".ydk,.txt" hidden />
          </label>
          <button type="button" class="dp-btn" data-dp="toggle-paste">${showPaste ? "Hide Editor" : "Edit .ydk"}</button>
          <button type="button" class="dp-btn dp-btn-primary" data-dp="save-plan">Save Plan</button>
          <button type="button" class="dp-btn" data-dp="export">Export .ydk</button>
          <button type="button" class="dp-btn" data-dp="clear">Clear</button>
        </div>
        <div class="dp-body">
          ${errorBanner}
          ${
            showPaste
              ? `<div class="dp-editor-wrap">
                  <textarea class="dp-paste" id="dp-paste-box" spellcheck="false" aria-label="YDK text editor" placeholder="#main\n89631139\n#extra\n!side">${esc(draftYdk)}</textarea>
                  <div class="dp-highlight-box" id="dp-hl-preview" aria-label="Syntax-highlighted YDK preview">${renderHighlightedYdk(draftYdk, cardsById, draftValidation)}</div>
                 </div>`
              : ""
          }
          ${
            plan.main.length || plan.extra.length || plan.side.length
              ? renderZone("Main Deck", "main") +
                renderZone("Extra Deck", "extra") +
                renderZone("Side Deck", "side")
              : `<div class="dp-empty">Import or paste a standard <strong>.ydk</strong> decklist above, review the syntax highlighting, and click <strong>Save Plan</strong>.</div>`
          }
        </div>
      `;

      const allIds = [...new Set([...plan.main, ...plan.extra, ...plan.side].map(Number))];
      void hydrateArt(dlg, allIds, cardsById);

      dlg.querySelector("#dp-plan-name")?.addEventListener("input", (e) => {
        draftName = e.target.value;
      });

      dlg.querySelector("#dp-paste-box")?.addEventListener("input", (e) => {
        draftYdk = e.target.value;
        const parsed = parseYdk(draftYdk);
        const validation = validatePlan(parsed, cardsById, run);
        const preview = dlg.querySelector("#dp-hl-preview");
        if (preview) preview.innerHTML = renderHighlightedYdk(draftYdk, cardsById, validation);
      });

      dlg.querySelector("#dp-file")?.addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        draftYdk = await file.text();
        draftName = file.name.replace(/\.ydk$/i, "") || draftName;
        showPaste = true;
        api.toast(`Loaded ${file.name} into editor — review and click Save Plan.`);
        draw();
      });

      dlg.onclick = (e) => {
        const btn = e.target.closest("button");
        if (!btn) return;
        const act = btn.dataset.dp;
        if (act === "close") {
          dlg.close();
          return;
        }
        if (act === "toggle-paste") {
          showPaste = !showPaste;
          draw();
          return;
        }
        if (act === "save-plan") {
          const parsed = parseYdk(draftYdk);
          const s = loadStore();
          s.plans[s.active] = {
            name: draftName.trim() || "My Target Deck",
            ...parsed,
          };
          saveStore(s);
          api.toast(`Saved plan: ${parsed.main.length} Main / ${parsed.extra.length} Extra cards.`);
          draw();
          api.render?.();
          return;
        }
        if (act === "export") {
          const blob = new Blob([draftYdk || exportYdk(plan)], { type: "text/plain" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `${(draftName || "deck-plan").replace(/[^\w-]+/g, "_")}.ydk`;
          a.click();
          URL.revokeObjectURL(url);
          return;
        }
        if (act === "strip-unknown") {
          const cleaned = parseYdk(draftYdk);
          for (const z of ["main", "extra", "side"]) {
            cleaned[z] = cleaned[z].filter((id) => cardsById.has(Number(id)));
          }
          draftYdk = exportYdk(cleaned);
          api.toast("Removed unavailable cards from the .ydk editor.");
          draw();
          return;
        }
        if (act === "clear") {
          draftYdk = "";
          draftName = "My Target Deck";
          const s = loadStore();
          s.plans[s.active] = { name: "My Target Deck", main: [], extra: [], side: [] };
          saveStore(s);
          draw();
          api.render?.();
          return;
        }
        if (btn.dataset.dpRm) {
          const [zone, idStr] = btn.dataset.dpRm.split(":");
          const id = Number(idStr);
          const s = loadStore();
          const arr = s.plans[s.active][zone] || [];
          const idx = arr.indexOf(id);
          if (idx >= 0) arr.splice(idx, 1);
          saveStore(s);
          draftYdk = exportYdk(s.plans[s.active]);
          draw();
          api.render?.();
        }
      };
    }

    draw();
    if (!dlg.open) dlg.showModal();
  }

  api.on("shop", ({ root, run, content, addButton }) => {
    addButton("Deck Planner", () => openPlanner());
    decorateShop(root, run, content);
  });
}
