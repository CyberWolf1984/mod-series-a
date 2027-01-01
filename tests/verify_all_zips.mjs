import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const gameMods = path.resolve(root, "..", "ygo-rogue-duelist", "android", "web", "src", "mods");

const { readZip } = await import(`file://${path.join(gameMods, "mod-zip.js").replace(/\\/g, "/")}`);
const { inspectMod } = await import(`file://${path.join(gameMods, "mod-format.js").replace(/\\/g, "/")}`);

const expected = [
  { file: "card-trader.zip", id: "card-trader", version: "1.2.0" },
  { file: "feline-indenture.zip", id: "feline-indenture", version: "2.0.0" },
  { file: "deck-planner.zip", id: "deck-planner", version: "1.1.0" },
];

for (const item of expected) {
  const zipPath = path.join(root, "dist", item.file);
  const files = await readZip(new Uint8Array(fs.readFileSync(zipPath)));
  const info = await inspectMod(files);
  if (info.manifest?.id !== item.id || info.manifest?.version !== item.version) {
    console.error(`Mismatch in ${item.file}:`, info.manifest);
    process.exit(1);
  }
  console.log(`Verified ${item.file}: id=${info.manifest.id}, version=${info.manifest.version}, files=${files.size}, code=${info.code.join(", ")}`);
}
