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
