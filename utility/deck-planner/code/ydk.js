// Standalone YDK parser/exporter helper (used by Node tests).
// Note: code/main.js and code/deck-builder.js inline these helpers because
// mod-loader.js loads each mod JS entry as an isolated blob: URL.

export function parseYdk(text) {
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
    if (/^\d+$/.test(line)) {
      result[zone].push(Number(line));
    }
  }
  return result;
}

export function exportYdk(plan) {
  const lines = ["#created by Deck Planner (YGO Rogue Duelist)"];
  lines.push("#main", ...(plan?.main || []).map(String));
  lines.push("#extra", ...(plan?.extra || []).map(String));
  lines.push("!side", ...(plan?.side || []).map(String));
  return lines.join("\n") + "\n";
}

export function planCounts(plan) {
  const map = new Map();
  for (const id of [...(plan?.main || []), ...(plan?.extra || [])]) {
    map.set(Number(id), (map.get(Number(id)) || 0) + 1);
  }
  return map;
}

export function missingCounts(plan, pool) {
  const target = planCounts(plan);
  const owned = new Map();
  for (const id of pool || []) {
    owned.set(Number(id), (owned.get(Number(id)) || 0) + 1);
  }
  const missing = new Map();
  for (const [id, need] of target) {
    const left = need - (owned.get(id) || 0);
    if (left > 0) missing.set(id, left);
  }
  return missing;
}

export function packPlanHits(pack, missingMap) {
  if (!pack || !missingMap?.size) return 0;
  const seen = new Set();
  for (const id of [...(pack.common || []), ...(pack.rare || [])]) {
    const num = Number(id);
    if (missingMap.has(num)) seen.add(num);
  }
  return seen.size;
}

const EXTRA_DECK_TYPES = 0x40 | 0x2000 | 0x800000 | 0x4000000;

export function validatePlan(plan, cardsById, run = null) {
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

  // Copy-limit checks across Main + Extra (grouped by alias/name like campaign.py limit_identity).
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
