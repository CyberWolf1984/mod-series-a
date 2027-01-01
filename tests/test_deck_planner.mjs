import assert from "node:assert/strict";
import {
  parseYdk,
  exportYdk,
  missingCounts,
  packPlanHits,
  validatePlan,
} from "../utility/deck-planner/code/ydk.js";

const sample = `
#created by EDOPro
#main
89631139
89631139
46986414
#extra
45467446
!side
53129443
not-a-number
`;

const parsed = parseYdk(sample);
assert.deepEqual(parsed.main, [89631139, 89631139, 46986414]);
assert.deepEqual(parsed.extra, [45467446]);
assert.deepEqual(parsed.side, [53129443]);

const exported = exportYdk(parsed);
const roundTrip = parseYdk(exported);
assert.deepEqual(roundTrip, parsed);

// Own 1 Blue-Eyes (89631139) -> still need 1 Blue-Eyes, 1 Dark Magician, 1 Extra
const missing = missingCounts(parsed, [89631139]);
assert.equal(missing.get(89631139), 1);
assert.equal(missing.get(46986414), 1);
assert.equal(missing.get(45467446), 1);
assert.equal(missing.has(53129443), false);

const hits = packPlanHits(
  { common: [89631139, 123456], rare: [46986414, 89631139] },
  missing,
);
assert.equal(hits, 2);

// Validation checks: missing card, >3 copy limit, Fusion in Main, Main Deck < 40
const cardsById = new Map([
  [74677422, { id: 74677422, name: "Red-Eyes Black Dragon", data: { type: 0x11 } }],
  [23995346, { id: 23995346, name: "Blue-Eyes Ultimate Dragon", data: { type: 0x41 } }],
]);
const badPlan = {
  main: [74677422, 74677422, 74677422, 74677422, 23995346, 99999999],
  extra: [74677422],
  side: [],
};
const val = validatePlan(badPlan, cardsById);
assert.equal(val.valid, false);
assert.equal(val.unknownIds.has(99999999), true);
assert.equal(val.errors.some((e) => e.kind === "missing" && e.cardId === 99999999), true);
assert.equal(val.errors.some((e) => e.kind === "limit" && e.cardId === 74677422), true);
assert.equal(val.errors.some((e) => e.kind === "zone" && e.cardId === 23995346), true);
assert.equal(val.errors.some((e) => e.kind === "zone" && e.cardId === 74677422), true);
assert.equal(val.errors.some((e) => e.kind === "size"), true);

console.log("test_deck_planner.mjs: ALL CHECKS PASSED");
