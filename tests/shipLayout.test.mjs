import assert from "node:assert/strict";
import { shipGrids } from "../lib/cargoLayout.ts";
import {
  getShipLayout,
  displaySize,
  localToViewCell,
  viewToLocalCell,
  localRectToView,
  orderGridsForPacking,
} from "../lib/shipLayouts.ts";

const { grids: hullB } = shipGrids("hull-b", 512);
const hb = getShipLayout("hull-b", hullB);
assert.equal(hb.placements.length, 16);
assert.equal(hb.width, 16);
assert.equal(hb.height, 16);
assert.ok(hb.placements.every((p) => p.viewRot === 90));
assert.ok(hb.placements.slice(0, 8).every((p) => p.sy === 0));
assert.ok(hb.placements.slice(8).every((p) => p.sy === 8));
assert.deepEqual(hb.placements.slice(0, 8).map((p) => p.sx), [0, 2, 4, 6, 8, 10, 12, 14]);
assert.equal(displaySize(hullB[0], 90).dw, 2);
assert.equal(displaySize(hullB[0], 90).dh, 8);

// Transforms are inverses, and high-x (door) maps to the nose (top) when loadAtNose
const p0 = hb.placements[0];
for (let lx = 0; lx < 8; lx++) {
  for (let ly = 0; ly < 2; ly++) {
    const v = localToViewCell(p0, hullB[0], lx, ly, true);
    const back = viewToLocalCell(p0, hullB[0], v.vx, v.vy, true);
    assert.deepEqual(back, { lx, ly });
  }
}
const door = localToViewCell(p0, hullB[0], 7, 0, true);
const deep = localToViewCell(p0, hullB[0], 0, 0, true);
assert.ok(door.vy < deep.vy, "door (high x) is closer to the nose (top)");
const rect = localRectToView(p0, hullB[0], 0, 0, 8, 2, true);
assert.deepEqual(rect, { vx: 0, vy: 0, vw: 2, vh: 8 });

const { grids: iron } = shipGrids("ironclad", 2200);
const ic = getShipLayout("ironclad", iron);
assert.equal(ic.placements.length, 9);
assert.ok(ic.assumed);
// 20×6 bays at the front (sy=0), 10×6 aft (sy=20), 2×2 at the tail (sy=30)
assert.deepEqual(ic.placements.slice(0, 2).map((p) => [p.gridIndex, p.sx, p.sy]), [[0, 0, 0], [1, 7, 0]]);
assert.deepEqual(ic.placements.slice(2, 4).map((p) => [p.gridIndex, p.sx, p.sy]), [[2, 0, 20], [3, 7, 20]]);
assert.ok(ic.placements.slice(4).every((p) => p.sy === 30));
assert.equal(ic.width, 13);
assert.equal(ic.height, 32);
const packNose = orderGridsForPacking(iron, ic, true);
assert.equal(packNose[0].id, "g4"); // first of the aft 2×2 lockers
assert.equal(packNose[packNose.length - 1].cols, 20); // forward 20×6 last (nearest the ramp)
const packTail = orderGridsForPacking(iron, ic, false);
assert.equal(packTail[0].cols, 20); // 20×6 now furthest from a tail-side door

const { grids: assault } = shipGrids("ironclad-assault", 1440);
const ia = getShipLayout("ironclad-assault", assault);
assert.equal(ia.placements.length, 2);
assert.equal(ia.placements[0].sy, 0);
assert.equal(ia.placements[1].sy, 0);

// Auto fallback still produces a layout that covers every grid
const { grids: cat } = shipGrids("caterpillar", 576);
const cl = getShipLayout("caterpillar", cat);
assert.equal(cl.placements.length, cat.length);
assert.ok(cl.width > 0 && cl.height > 0);

console.log("shipLayout tests passed");
