import assert from "node:assert/strict";
import {
  BOX_SHAPES, footprint, maxStack, shipGrids, inBounds, canPlace, collision, findSpot,
  autoPack, reconcile, moveStack, rotateStack, mergeStacks, moveTopBox, takeTopBox,
  addExtraBox, extractBoxes, gridTotals, layoutTotal, stopTotals, layoutWarnings, boxesFor,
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
const eights = L.stacks.filter((s) => s.size === 8);
assert.deepEqual(eights.map((s) => s.boxes.length).sort(), [1, 3, 3, 3]); // stacked up to 3 high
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
assert.equal(mergeStacks(base, G, "c", "a").ok, false); // 4 on 8: different box
const full = mergeStacks(base, G, "b", "a").layout;
const extraB = { ...full, stacks: [...full.stacks, { id: "e", gridId: "g0", x: 8, y: 0, rot: false, size: 8, boxes: [box("e1", 8)] }] };
r = mergeStacks(extraB, G, "e", "a");
assert.equal(r.ok, false); // already 3 high
assert.match(r.reason, /max 3/);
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
r = addExtraBox(base, G, "a", ids);
assert.ok(r.ok);
const a3 = r.layout.stacks.find((s) => s.id === "a");
assert.equal(a3.boxes.length, 3);
assert.equal(a3.boxes[2].extra, true);
assert.equal(addExtraBox(r.layout, G, "a", ids).ok, false); // at height limit (3 x 8 in 6 cells)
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
const withExtra = addExtraBox(moved, G, moved.stacks[0].id, ids).layout;
rec = reconcile(withExtra.stacks, [], G);
assert.equal(layoutTotal(rec), 8);
assert.equal(rec.stacks[0].boxes[0].extra, true);
assert.deepEqual(layoutWarnings(rec, []), ["1 extra box (8 SCU) not in the mission split."]);
// grid that no longer exists (ship changed): boxes get placed again
rec = reconcile([{ ...moved.stacks[0], gridId: "gone" }], inp, G);
assert.equal(layoutTotal(rec), 16);
assert.equal(boxesFor(inp[0]).length, 2);

console.log("cargoLayout tests passed");
