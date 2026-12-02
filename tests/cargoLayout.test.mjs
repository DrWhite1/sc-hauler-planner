import assert from "node:assert/strict";
import {
  BOX_SHAPES, footprint, footprintKey, sameFootprint, sizesOfFootprint, maxStack, shipGrids,
  inBounds, canPlace, collision, findSpot, autoPack, reconcile, moveStack, rotateStack,
  mergeStacks, moveTopBox, takeTopBox, addExtraBox, extractBoxes, extractBoxOfSize,
  canStackOn, canAddSize, canPlaceTopper, findTopperCell, hasToppers, cellHeight, addToCell,
  stackHeightCells, stackComposition, formatComposition, stackLabelVariants, stackAddableSizes,
  migrateSavedLayout, gridTotals, layoutTotal, stopTotals, layoutWarnings, boxesFor, toppersOf,
} from "../lib/cargoLayout.ts";
import { boxBreakdown } from "../lib/containers.ts";

let n = 0;
const ids = (p = "t") => `${p}${n++}`;
const grid = (cols, rows, height, id = "g0") => ({ id, label: id, cols, rows, height, scu: cols * rows * height, external: false });
const box = (id, size, stop = "A") => ({ id, size, legKey: "L", missionId: "m", stop });

// --- footprints (K: 1=1x1, 2=2x1, 4=2x2, 8=2x2, 16=4x2, 24=6x2, 32=8x2) ---
assert.deepEqual(footprint(1, false), { w: 1, h: 1 });
assert.deepEqual(footprint(2, false), { w: 2, h: 1 });
assert.deepEqual(footprint(4, false), { w: 2, h: 2 });
assert.deepEqual(footprint(8, false), { w: 2, h: 2 });
assert.deepEqual(footprint(16, false), { w: 4, h: 2 });
assert.deepEqual(footprint(24, false), { w: 6, h: 2 });
assert.deepEqual(footprint(32, false), { w: 8, h: 2 });
assert.deepEqual(footprint(32, true), { w: 2, h: 8 });
// footprint x height = SCU for every box
for (const [size, s] of Object.entries(BOX_SHAPES)) assert.equal(s.l * s.w * s.h, Number(size));

// --- real ship grids ---
const iron = shipGrids("ironclad", 2200);
assert.equal(iron.approximate, false);
assert.equal(iron.grids.length, 9);
assert.equal(iron.grids.reduce((a, g) => a + g.scu, 0), 2200);
assert.deepEqual(iron.grids.slice(0, 4).map((g) => [g.cols, g.rows, g.height]), [[20, 6, 6], [20, 6, 6], [10, 6, 6], [10, 6, 6]]);
assert.ok(iron.grids.slice(4).every((g) => g.cols === 2 && g.rows === 2 && g.height === 2));
const hullB = shipGrids("hull-b", 512);
assert.equal(hullB.grids.length, 16);
assert.ok(hullB.grids.every((g) => g.cols === 8 && g.rows === 2 && g.height === 2));
assert.equal(shipGrids("hull-e", 12288).approximate, true);
assert.ok(shipGrids("hull-e", 12288).grids[0].scu >= 12288);

// --- stacking limits ---
const ironBay = iron.grids[0];
assert.equal(maxStack(8, ironBay), 3); // K: Ironclad stacks 3 x 8 SCU
assert.equal(maxStack(4, ironBay), 6);
assert.equal(maxStack(32, ironBay), 3);
assert.equal(maxStack(32, hullB.grids[0]), 1);
assert.equal(maxStack(4, hullB.grids[0]), 2);
assert.equal(maxStack(8, grid(4, 4, 1)), 0);
assert.equal(inBounds(grid(4, 4, 1), 8, 0, 0, false), false); // too tall for a 1-high grid

// --- collision / bounds ---
const g = grid(10, 6, 6);
const stacks = [{ id: "s1", gridId: "g0", x: 0, y: 0, rot: false, size: 16, boxes: [box("b1", 16)] }];
assert.equal(collision(stacks, "g0", 3, 1, 2, 2)?.id, "s1");
assert.equal(collision(stacks, "g0", 4, 0, 2, 2), null);
assert.equal(canPlace(stacks, g, 8, 4, 0, false), true);
assert.equal(canPlace(stacks, g, 8, 3, 0, false), false);
assert.equal(canPlace(stacks, g, 32, 3, 0, false), false); // 8 long from x=3 overflows 10
assert.equal(canPlace(stacks, g, 32, 2, 2, false), true);
assert.equal(canPlace(stacks, g, 8, 9, 0, false), false); // out of bounds
assert.deepEqual(findSpot(stacks, g, 8, true), { x: 0, y: 2, rot: false });
assert.deepEqual(findSpot([], g, 8, false), { x: 8, y: 0, rot: false }); // door on the left: fill from the right

// --- auto-pack: 87 SCU at max 8 = 10x8 + 4 + 2 + 1 (K's example) ---
const split87 = boxBreakdown(87, 8);
assert.deepEqual(split87, [{ size: 8, count: 10 }, { size: 4, count: 1 }, { size: 2, count: 1 }, { size: 1, count: 1 }]);
const inputs = [
  { legKey: "first", missionId: "m1", stop: "Ruin", deliverOrder: 1, boxes: split87 },
  { legKey: "last", missionId: "m2", stop: "Checkmate", deliverOrder: 2, boxes: [{ size: 32, count: 2 }] },
];
let L = autoPack(inputs, iron.grids, true);
assert.equal(L.overflow.length, 0);
assert.equal(layoutTotal(L), 87 + 64);
const eights = L.stacks.filter((s) => s.boxes.every((b) => b.size === 8));
assert.deepEqual(eights.map((s) => s.boxes.length).sort(), [3, 3, 3]); // 3 x 8 fills a 6-high grid
const topped = L.stacks.find((s) => s.boxes.some((b) => b.size === 4) && s.boxes.some((b) => b.size === 8));
assert.ok(topped, "the leftover 8 is topped with the 4");
assert.deepEqual(topped.boxes.map((b) => b.size), [8, 4]);
assert.equal(stackHeightCells(topped), 3);
assert.equal(formatComposition(stackComposition(topped)), "8×1 + 4".replace("8×1", "8")); // 8 + 4
assert.equal(formatComposition(stackComposition(topped)), "8 + 4");
// last delivery loaded first = deepest (x = 0), first delivery nearer the door
const s32 = L.stacks.find((s) => s.size === 32);
assert.equal(s32.x, 0);
assert.equal(s32.boxes.length, 2); // two 32s stack (6 cells high)
assert.ok(eights.every((s) => s.x >= s32.x));
assert.ok(Math.max(...eights.map((s) => s.x)) > s32.x);
// no overlaps anywhere
for (const a of L.stacks) for (const b of L.stacks) {
  if (a === b || a.gridId !== b.gridId) continue;
  const fa = footprint(a.size, a.rot), fb = footprint(b.size, b.rot);
  assert.ok(!(a.x < b.x + fb.w && b.x < a.x + fa.w && a.y < b.y + fb.h && b.y < a.y + fa.h), "overlap");
}
// stops are never mixed in one stack
for (const s of L.stacks) assert.equal(new Set(s.boxes.map((b) => b.stop)).size, 1);
assert.equal(stopTotals(L).get("Ruin"), 87);

// Hull B: 32s, one per grid, can't stack
const hb = autoPack([{ legKey: "h", missionId: "m", stop: "X", deliverOrder: 1, boxes: [{ size: 32, count: 17 }] }], hullB.grids);
assert.equal(hb.stacks.length, 16);
assert.equal(hb.overflow.length, 1);
assert.deepEqual(layoutWarnings(hb, [{ legKey: "h", missionId: "m", stop: "X", deliverOrder: 1, boxes: [{ size: 32, count: 17 }] }]), [
  "1 box (32 SCU) don't fit in the grid.",
]);
// Hull B: 4 SCU boxes stack 2 high (2-cell grid)
const hb4 = autoPack([{ legKey: "h", missionId: "m", stop: "X", deliverOrder: 1, boxes: [{ size: 4, count: 3 }] }], hullB.grids);
assert.deepEqual(hb4.stacks.map((s) => s.boxes.length), [2, 1]);

// --- move / rotate / collision on move ---
const G = [g];
const base = { stacks: [
  { id: "a", gridId: "g0", x: 0, y: 0, rot: false, size: 8, boxes: [box("a1", 8), box("a2", 8)] },
  { id: "b", gridId: "g0", x: 2, y: 0, rot: false, size: 8, boxes: [box("b1", 8)] },
  { id: "c", gridId: "g0", x: 4, y: 0, rot: false, size: 4, boxes: [box("c1", 4)] },
  { id: "d", gridId: "g0", x: 0, y: 2, rot: false, size: 16, boxes: [box("d1", 16)] },
], overflow: [] };
let r = moveStack(base, G, "a", "g0", 6, 0, false);
assert.ok(r.ok);
assert.equal(r.layout.stacks.find((s) => s.id === "a").x, 6);
assert.equal(base.stacks[0].x, 0, "original layout untouched");
r = moveStack(base, G, "a", "g0", 1, 0, false);
assert.equal(r.ok, false);
r = rotateStack(base, G, "d");
assert.ok(r.ok);
assert.deepEqual(footprint(16, r.layout.stacks.find((s) => s.id === "d").rot), { w: 2, h: 4 });
r = rotateStack({ ...base, stacks: [{ ...base.stacks[3], y: 4, x: 0 }] }, G, "d"); // 4 tall from y=4 overflows 6 rows
assert.equal(r.ok, false);
// moving a 3-high stack into a 2-high grid fails
const small = grid(4, 4, 2, "g1");
r = moveStack({ stacks: [{ id: "t", gridId: "g0", x: 0, y: 0, rot: false, size: 4, boxes: [box("1", 4), box("2", 4), box("3", 4)] }], overflow: [] }, [g, small], "t", "g1", 0, 0, false);
assert.equal(r.ok, false);

// --- stack / unstack ---
r = mergeStacks(base, G, "b", "a");
assert.ok(r.ok);
assert.equal(r.layout.stacks.find((s) => s.id === "a").boxes.length, 3);
assert.equal(r.layout.stacks.some((s) => s.id === "b"), false);
r = mergeStacks(r.layout, G, "a", "a");
assert.equal(r.ok, false);
// 4 on 8 is allowed on a 6-high grid (8+8+4 = 5 cells)
r = mergeStacks(base, G, "c", "a");
assert.ok(r.ok);
assert.deepEqual(r.layout.stacks.find((s) => s.id === "a").boxes.map((b) => b.size), [8, 8, 4]);
assert.equal(r.layout.stacks.some((s) => s.id === "c"), false);
const full = mergeStacks(base, G, "b", "a").layout;
const extraB = { ...full, stacks: [...full.stacks, { id: "e", gridId: "g0", x: 8, y: 0, rot: false, size: 8, boxes: [box("e1", 8)] }] };
r = mergeStacks(extraB, G, "e", "a");
assert.equal(r.ok, false); // already 3 high
assert.match(r.reason, /6 high/);
// shift-drag top box only
r = mergeStacks(base, G, "a", "b", true);
assert.ok(r.ok);
assert.equal(r.layout.stacks.find((s) => s.id === "a").boxes.length, 1);
assert.equal(r.layout.stacks.find((s) => s.id === "b").boxes.length, 2);
r = moveTopBox(base, G, "a", "g0", 6, 0, false, ids);
assert.ok(r.ok);
assert.equal(r.layout.stacks.find((s) => s.id === "a").boxes.length, 1);
assert.equal(r.layout.stacks.find((s) => s.id === r.stackId).boxes[0].id, "a2");
r = takeTopBox(base, G, "a", true, ids);
assert.ok(r.ok);
assert.equal(r.layout.stacks.length, 5);
assert.equal(takeTopBox(base, G, "b").ok, false); // single box

// --- count extra / extract ---
r = addExtraBox(base, G, "a", undefined, ids);
assert.ok(r.ok);
const a3 = r.layout.stacks.find((s) => s.id === "a");
assert.equal(a3.boxes.length, 3);
assert.equal(a3.boxes[2].extra, true);
assert.equal(addExtraBox(r.layout, G, "a", undefined, ids).ok, false); // at height limit (3 x 8 in 6 cells)
assert.equal(layoutTotal(r.layout), layoutTotal(base) + 8);
let x = extractBoxes(base, "a", 1);
assert.equal(x.removed.length, 1);
assert.equal(x.removed[0].id, "a2");
assert.equal(layoutTotal(x.layout), layoutTotal(base) - 8);
x = extractBoxes(base, "a", 5); // more than there are: takes all, tile disappears
assert.equal(x.removed.length, 2);
assert.equal(x.layout.stacks.some((s) => s.id === "a"), false);
assert.equal(gridTotals(base, G).get("g0"), 16 + 8 + 4 + 16);

// --- reconcile: manual layout survives cargo changes ---
const inp = [{ legKey: "L1", missionId: "m", stop: "S", deliverOrder: 1, boxes: [{ size: 8, count: 2 }] }];
const auto = autoPack(inp, G);
const moved = moveStack(auto, G, auto.stacks[0].id, "g0", 5, 3, false).layout;
let rec = reconcile(moved.stacks, inp, G);
assert.deepEqual([rec.stacks[0].x, rec.stacks[0].y], [5, 3]);
// a new pickup gets added around it
const inp2 = [...inp, { legKey: "L2", missionId: "m2", stop: "T", deliverOrder: 2, boxes: [{ size: 4, count: 1 }] }];
rec = reconcile(moved.stacks, inp2, G);
assert.equal(layoutTotal(rec), 20);
assert.deepEqual([rec.stacks[0].x, rec.stacks[0].y], [5, 3]);
// extracted boxes stay out; delivered (no longer expected) boxes vanish; extras stay
const ex = extractBoxes(moved, moved.stacks[0].id, 1);
rec = reconcile(ex.layout.stacks, inp, G, ex.removed.map((b) => b.id));
assert.equal(layoutTotal(rec), 8);
assert.deepEqual(layoutWarnings(rec, inp), ["1 box (8 SCU) extracted but the stop isn't checked off yet."]);
const withExtra = addExtraBox(moved, G, moved.stacks[0].id, undefined, ids).layout;
rec = reconcile(withExtra.stacks, [], G);
assert.equal(layoutTotal(rec), 8);
assert.equal(rec.stacks[0].boxes[0].extra, true);
assert.deepEqual(layoutWarnings(rec, []), ["1 extra box (8 SCU) not in the mission split."]);
// grid that no longer exists (ship changed): boxes get placed again
rec = reconcile([{ ...moved.stacks[0], gridId: "gone" }], inp, G);
assert.equal(layoutTotal(rec), 16);
assert.equal(boxesFor(inp[0]).length, 2);

console.log("cargoLayout tests passed");

// --- footprints: only 4 and 8 share a 2x2; everyone else is unique ---
const byFp = new Map();
for (const size of Object.keys(BOX_SHAPES).map(Number)) {
  const k = footprintKey(size);
  byFp.set(k, [...(byFp.get(k) || []), size]);
}
assert.deepEqual([...byFp.entries()].sort(), [
  ["1x1", [1]],
  ["2x1", [2]],
  ["2x2", [4, 8]],
  ["4x2", [16]],
  ["6x2", [24]],
  ["8x2", [32]],
]);
assert.equal(sameFootprint(4, 8), true);
assert.equal(sameFootprint(8, 16), false);
assert.deepEqual(sizesOfFootprint(8), [4, 8]);
assert.deepEqual(sizesOfFootprint(16), [16]);

// --- mixed stacking: 4 on 8 / 8 on 4, height is the sum ---
const mixed0 = {
  stacks: [
    { id: "m8", gridId: "g0", x: 0, y: 0, rot: false, size: 8, boxes: [box("e1", 8)] },
    { id: "m4", gridId: "g0", x: 2, y: 0, rot: false, size: 4, boxes: [box("f1", 4)] },
  ],
  overflow: [],
};
assert.equal(canStackOn(mixed0.stacks[0], [box("f1", 4)], G), true); // 2+1=3 <= 6
r = mergeStacks(mixed0, G, "m4", "m8");
assert.ok(r.ok);
assert.deepEqual(r.layout.stacks.find((s) => s.id === "m8").boxes.map((b) => b.size), [8, 4]);
assert.equal(stackHeightCells(r.layout.stacks[0]), 3);
assert.equal(formatComposition(stackComposition(r.layout.stacks[0])), "8 + 4");
assert.ok(stackLabelVariants(r.layout.stacks[0]).includes("8 + 4"));
// 8 on 4
r = mergeStacks(mixed0, G, "m8", "m4");
assert.ok(r.ok);
assert.deepEqual(r.layout.stacks.find((s) => s.id === "m4").boxes.map((b) => b.size), [4, 8]);
assert.equal(stackHeightCells(r.layout.stacks.find((s) => s.id === "m4")), 3);

// 8+8+8 is 6 high: a 4 does not fit
const full8 = { stacks: [{ id: "f", gridId: "g0", x: 0, y: 0, rot: false, size: 8, boxes: [box("1", 8), box("2", 8), box("3", 8)] }, { id: "q", gridId: "g0", x: 2, y: 0, rot: false, size: 4, boxes: [box("q", 4)] }], overflow: [] };
assert.equal(canStackOn(full8.stacks[0], [box("q", 4)], G), false);
assert.equal(mergeStacks(full8, G, "q", "f").ok, false);

// Hull B (2 high): an 8 already fills the grid, a 4 on it is rejected
const hbG = hullB.grids;
const hbMix = {
  stacks: [
    { id: "h8", gridId: hbG[0].id, x: 0, y: 0, rot: false, size: 8, boxes: [box("h8", 8)] },
    { id: "h4", gridId: hbG[0].id, x: 2, y: 0, rot: false, size: 4, boxes: [box("h4", 4)] },
  ],
  overflow: [],
};
assert.equal(canStackOn(hbMix.stacks[0], [box("h4", 4)], hbG), false);
assert.equal(mergeStacks(hbMix, hbG, "h4", "h8").ok, false);
assert.equal(canAddSize(hbMix.stacks[0], 4, hbG), false);
// two 4s on Hull B still stack (1+1=2)
const hbTwo4 = { stacks: [
  { id: "a", gridId: hbG[0].id, x: 0, y: 0, rot: false, size: 4, boxes: [box("a", 4)] },
  { id: "b", gridId: hbG[0].id, x: 2, y: 0, rot: false, size: 4, boxes: [box("b", 4)] },
], overflow: [] };
assert.ok(mergeStacks(hbTwo4, hbG, "b", "a").ok);

// --- take top / shift-drag of a mixed stack removes the actual top box ---
const mixedStack = { stacks: [{ id: "ms", gridId: "g0", x: 0, y: 0, rot: false, size: 8, boxes: [box("b8a", 8), box("b8b", 8), box("b4", 4)] }], overflow: [] };
assert.equal(stackHeightCells(mixedStack.stacks[0]), 5);
r = takeTopBox(mixedStack, G, "ms", true, ids);
assert.ok(r.ok);
const left = r.layout.stacks.find((s) => s.id === "ms");
const took = r.layout.stacks.find((s) => s.id === r.stackId);
assert.deepEqual(left.boxes.map((b) => b.size), [8, 8]);
assert.equal(left.size, 8);
assert.deepEqual(took.boxes.map((b) => b.id), ["b4"]);
assert.equal(took.size, 4);
r = moveTopBox(mixedStack, G, "ms", "g0", 6, 0, false, ids);
assert.ok(r.ok);
assert.equal(r.layout.stacks.find((s) => s.id === r.stackId).boxes[0].id, "b4");

// +/- per size on a mixed stack
r = addExtraBox(mixedStack, G, "ms", 4, ids); // 8+8+4+4 = 6, fits
assert.ok(r.ok);
assert.deepEqual(r.layout.stacks[0].boxes.map((b) => b.size), [8, 8, 4, 4]);
assert.equal(addExtraBox(r.layout, G, "ms", 4, ids).ok, false);
assert.equal(addExtraBox(mixedStack, G, "ms", 8, ids).ok, false); // 5+2=7 > 6
const ex2 = extractBoxOfSize(r.layout, "ms", 8); // topmost 8 (the second), 4s drop
assert.ok(ex2.ok);
assert.deepEqual(ex2.removed.map((b) => b.id), ["b8b"]);
assert.deepEqual(ex2.layout.stacks[0].boxes.map((b) => b.size), [8, 4, 4]);

// Auto-pack does not mix delivery stops on one tile
const mixedStops = autoPack(
  [
    { legKey: "A", missionId: "mA", stop: "Ruin", deliverOrder: 1, boxes: [{ size: 4, count: 1 }] },
    { legKey: "B", missionId: "mB", stop: "Orbituary", deliverOrder: 2, boxes: [{ size: 8, count: 1 }] },
  ],
  G
);
assert.equal(mixedStops.stacks.length, 2);
assert.ok(mixedStops.stacks.every((s) => new Set(s.boxes.map((b) => b.stop)).size === 1));

// Manual drag may mix stops; warn when a lower box is delivered before an upper one
const ruin = { ...box("r4", 4), stop: "Ruin", missionId: "mA", legKey: "A" };
const orb = { ...box("o8", 8), stop: "Orbituary", missionId: "mB", legKey: "B" };
const orders = [
  { legKey: "A", missionId: "mA", stop: "Ruin", deliverOrder: 1, boxes: [{ size: 4, count: 1 }] },
  { legKey: "B", missionId: "mB", stop: "Orbituary", deliverOrder: 2, boxes: [{ size: 8, count: 1 }] },
];
const bury = {
  stacks: [
    { id: "low", gridId: "g0", x: 0, y: 0, rot: false, size: 4, boxes: [ruin] },
    { id: "up", gridId: "g0", x: 2, y: 0, rot: false, size: 8, boxes: [orb] },
  ],
  overflow: [],
};
r = mergeStacks(bury, G, "up", "low"); // Orbituary on top of Ruin (delivered first) — buried
assert.ok(r.ok);
const warns = layoutWarnings(r.layout, orders);
assert.ok(warns.some((w) => w.includes("Ruin") && w.includes("Orbituary") && w.includes("upper stop")), warns.join("|"));
// The other way (Ruin on top of Orbituary) is deliverable from the top, no burial warning
r = mergeStacks(bury, G, "low", "up");
assert.ok(r.ok);
assert.ok(layoutWarnings(r.layout, orders).every((w) => !w.includes("under")));

// Older saved layouts (uniform size field, boxes already sized) still load
const oldBoxes = boxesFor({ legKey: "L", missionId: "m", stop: "A", deliverOrder: 1, boxes: [{ size: 8, count: 2 }] });
const old = migrateSavedLayout({
  stacks: [{ id: "old", gridId: "g0", x: 5, y: 3, rot: false, size: 8, boxes: oldBoxes }],
  removed: ["gone"],
  at: 1,
});
assert.ok(old);
rec = reconcile(old.stacks, [{ legKey: "L", missionId: "m", stop: "A", deliverOrder: 1, boxes: [{ size: 8, count: 2 }] }], G, old.removed);
assert.equal(layoutTotal(rec), 16);
assert.deepEqual([rec.stacks[0].x, rec.stacks[0].y], [5, 3]);
assert.equal(migrateSavedLayout(null), null);
assert.equal(migrateSavedLayout({}), null);
assert.equal(migrateSavedLayout({ stacks: [] }).stacks.length, 0);

console.log("cargoLayout mixed-stack tests passed");

// --- 1 SCU toppers on larger boxes ---
const ironBayG = [iron.grids[0]]; // 20x6, height 6
const eight = { id: "e8", gridId: iron.grids[0].id, x: 0, y: 0, rot: false, size: 8, boxes: [box("e8b", 8)] };
const one = { id: "o1", gridId: iron.grids[0].id, x: 4, y: 0, rot: false, size: 1, boxes: [box("one", 1)] };
const L1 = { stacks: [eight, one], overflow: [] };

// A 1 on an 8 on the Ironclad (8 is 2 high, grid is 6) is OK
assert.equal(canPlaceTopper(eight, 1, 0, 0, ironBayG), true);
assert.equal(canPlaceTopper(eight, 1, 1, 1, ironBayG), true);
assert.equal(canPlaceTopper(eight, 1, 2, 0, ironBayG), false); // outside 2x2
r = mergeStacks(L1, ironBayG, "o1", "e8", false, { dx: 0, dy: 0 });
assert.ok(r.ok, r.reason);
const topped8 = r.layout.stacks.find((s) => s.id === "e8");
assert.equal(r.layout.stacks.some((s) => s.id === "o1"), false);
assert.equal(hasToppers(topped8), true);
assert.equal(cellHeight(topped8, 0, 0), 3); // 2 + 1
assert.equal(cellHeight(topped8, 1, 0), 2); // bare
assert.equal(stackHeightCells(topped8), 3);
assert.equal(layoutTotal(r.layout), 9);
assert.ok(formatComposition(stackComposition(topped8)).includes("1"));
assert.ok(stackAddableSizes(8).includes(1));

// A 1 on a full-height Hull B 8 is rejected (8 already fills 2 cells)
const hb8 = { id: "h8", gridId: hullB.grids[0].id, x: 0, y: 0, rot: false, size: 8, boxes: [box("hb8", 8)] };
const hb1 = { id: "h1", gridId: hullB.grids[0].id, x: 2, y: 0, rot: false, size: 1, boxes: [box("hb1", 1)] };
assert.equal(canPlaceTopper(hb8, 1, 0, 0, hullB.grids), false);
assert.equal(mergeStacks({ stacks: [hb8, hb1], overflow: [] }, hullB.grids, "h1", "h8").ok, false);

// Several 1s on a 32 (8x2 surface): one per cell, then a second layer on one cell
const t32 = { id: "t32", gridId: iron.grids[0].id, x: 0, y: 0, rot: false, size: 32, boxes: [box("b32", 32)] };
let pack1 = { stacks: [t32], overflow: [] };
for (let i = 0; i < 16; i++) {
  pack1.stacks.push({ id: `p${i}`, gridId: iron.grids[0].id, x: 8 + (i % 4), y: i % 6, rot: false, size: 1, boxes: [box(`p1-${i}`, 1)] });
}
let cur = pack1;
for (let i = 0; i < 16; i++) {
  const dx = i % 8, dy = Math.floor(i / 8);
  const rr = mergeStacks(cur, ironBayG, `p${i}`, "t32", false, { dx, dy });
  assert.ok(rr.ok, `1 #${i} at ${dx},${dy}: ${rr.reason}`);
  cur = rr.layout;
}
const on32 = cur.stacks.find((s) => s.id === "t32");
assert.equal(toppersOf(on32).length, 16);
assert.equal(stackHeightCells(on32), 3); // 2 + one 1
assert.equal(layoutTotal(cur), 32 + 16);
// a 17th 1 stacks on cell (0,0) — still under 6
cur.stacks.push({ id: "p16", gridId: iron.grids[0].id, x: 10, y: 0, rot: false, size: 1, boxes: [box("p1-16", 1)] });
r = mergeStacks(cur, ironBayG, "p16", "t32", false, { dx: 0, dy: 0 });
assert.ok(r.ok);
assert.equal(cellHeight(r.layout.stacks.find((s) => s.id === "t32"), 0, 0), 4);

// Moving the base takes the 1s with it
const movedBase = moveStack(r.layout, ironBayG, "t32", iron.grids[0].id, 4, 2, false);
assert.ok(movedBase.ok, movedBase.reason);
const afterMove = movedBase.layout.stacks.find((s) => s.id === "t32");
assert.deepEqual([afterMove.x, afterMove.y], [4, 2]);
assert.equal(toppersOf(afterMove).length, 16);
assert.equal(cellHeight(afterMove, 0, 0), 4);
// rotate remaps toppers invertibly (transpose). Use an 8 (2x2 still fits when rotated).
const eightRot = { stacks: [{ id: "er", gridId: iron.grids[0].id, x: 0, y: 0, rot: false, size: 8, boxes: [box("erb", 8)] }], overflow: [] };
addToCell(eightRot.stacks[0], 1, 0, [box("er1", 1)]);
const rot1 = moveStack(eightRot, ironBayG, "er", iron.grids[0].id, 0, 0, true);
assert.ok(rot1.ok, rot1.reason);
const rotS = rot1.layout.stacks.find((s) => s.id === "er");
assert.equal(rotS.rot, true);
assert.equal(cellHeight(rotS, 1, 0), 2); // transposed away
assert.equal(cellHeight(rotS, 0, 1), 3); // (1,0) -> (0,1)
const rot2 = moveStack(rot1.layout, ironBayG, "er", iron.grids[0].id, 0, 0, false);
assert.ok(rot2.ok);
assert.equal(cellHeight(rot2.layout.stacks.find((s) => s.id === "er"), 1, 0), 3);
assert.equal(cellHeight(rot2.layout.stacks.find((s) => s.id === "er"), 0, 1), 2);
// moving an 8+1 onto a 2-high Hull B grid is rejected
const with1 = mergeStacks(L1, ironBayG, "o1", "e8", false, { dx: 0, dy: 0 });
assert.ok(with1.ok);
r = moveStack(with1.layout, hullB.grids, "e8", hullB.grids[0].id, 0, 0, false);
assert.equal(r.ok, false);

// Take top / extract remove 1s first
r = takeTopBox(with1.layout, ironBayG, "e8", true, ids);
assert.ok(r.ok);
assert.equal(r.layout.stacks.find((s) => s.id === r.stackId).boxes[0].size, 1);
assert.equal(hasToppers(r.layout.stacks.find((s) => s.id === "e8")), false);
const ex1 = extractBoxes(with1.layout, "e8", 1);
assert.equal(ex1.removed[0].size, 1);
assert.equal(ex1.layout.stacks.find((s) => s.id === "e8").boxes.map((b) => b.size).join(), "8");

// Auto-pack: leftover 1 sits on the same-stop 8, not on a new floor tile
const ap = autoPack(
  [{ legKey: "Z", missionId: "mZ", stop: "Ruin", deliverOrder: 1, boxes: [{ size: 8, count: 1 }, { size: 1, count: 1 }] }],
  iron.grids
);
assert.equal(ap.overflow.length, 0);
assert.equal(ap.stacks.length, 1);
assert.equal(hasToppers(ap.stacks[0]), true);
assert.equal(layoutTotal(ap), 9);
// and not on a different-stop stack
const ap2 = autoPack(
  [
    { legKey: "A", missionId: "mA", stop: "Ruin", deliverOrder: 1, boxes: [{ size: 1, count: 1 }] },
    { legKey: "B", missionId: "mB", stop: "Orbituary", deliverOrder: 2, boxes: [{ size: 8, count: 1 }] },
  ],
  iron.grids
);
assert.equal(ap2.stacks.length, 2);
assert.ok(ap2.stacks.every((s) => !hasToppers(s) || s.boxes[0].stop === toppersOf(s)[0].boxes[0].stop));

// Burial: a later-delivery 1 on an earlier-delivery 8 warns
const early8 = { ...box("early8", 8), stop: "Ruin", missionId: "mA", legKey: "A" };
const late1 = { ...box("late1", 1), stop: "Orbituary", missionId: "mB", legKey: "B" };
const bury1 = {
  stacks: [
    { id: "b8", gridId: "g0", x: 0, y: 0, rot: false, size: 8, boxes: [early8] },
    { id: "b1", gridId: "g0", x: 4, y: 0, rot: false, size: 1, boxes: [late1] },
  ],
  overflow: [],
};
r = mergeStacks(bury1, G, "b1", "b8", false, { dx: 0, dy: 0 });
assert.ok(r.ok);
assert.ok(layoutWarnings(r.layout, orders).some((w) => w.includes("Ruin") && w.includes("Orbituary")));

// Older saved layouts with no toppers field still load
const oldNoTop = migrateSavedLayout({
  stacks: [{ id: "old", gridId: "g0", x: 1, y: 1, rot: false, size: 8, boxes: boxesFor({ legKey: "L", missionId: "m", stop: "A", deliverOrder: 1, boxes: [{ size: 8, count: 1 }] }) }],
  removed: [],
  at: 1,
});
assert.ok(oldNoTop);
assert.equal(hasToppers(oldNoTop.stacks[0]), false);
rec = reconcile(oldNoTop.stacks, [{ legKey: "L", missionId: "m", stop: "A", deliverOrder: 1, boxes: [{ size: 8, count: 1 }] }], G);
assert.equal(layoutTotal(rec), 8);

console.log("cargoLayout 1-SCU topper tests passed");
