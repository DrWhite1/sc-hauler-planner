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
import { shipView, hitCell, placeViewInBox } from "../lib/gridView.ts";

const { grids: hullB } = shipGrids("hull-b", 512);
const hb = getShipLayout("hull-b", hullB);
assert.equal(hb.placements.length, 16);
assert.equal(hb.width, 8);
assert.equal(hb.height, 32);
assert.ok(hb.placements.every((p) => p.viewRot === 90));
for (let r = 0; r < 4; r++) {
  const row = hb.placements.slice(r * 4, r * 4 + 4);
  assert.ok(row.every((p) => p.sy === r * 8));
  assert.deepEqual(row.map((p) => p.sx), [0, 2, 4, 6]);
}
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
assert.equal(assault.length, 2, "API has two 20×6×6h grids (1,440 SCU); no extra small grids today");
assert.deepEqual(assault.map((g) => [g.cols, g.rows, g.height, g.scu]), [[20, 6, 6, 720], [20, 6, 6, 720]]);
const ia = getShipLayout("ironclad-assault", assault);
assert.equal(ia.placements.length, 2);
assert.ok(ia.placements.every((p) => p.viewRot === 90));
assert.deepEqual(ia.placements.map((p) => [p.gridIndex, p.sx, p.sy]), [[0, 0, 0], [1, 7, 0]]);
assert.equal(ia.width, 13);
assert.equal(ia.height, 20);
assert.ok(ia.placements.every((p) => Number.isInteger(p.sx) && Number.isInteger(p.sy)));

// Extra small grids from a future API snapshot stay on the integer lattice aft of the two 20×6 bays.
const withLocker = [...assault, { ...assault[0], id: "g2", cols: 2, rows: 2, height: 2, scu: 8, label: "extra" }];
const ia2 = getShipLayout("ironclad-assault", withLocker);
assert.equal(ia2.placements.length, 3);
assert.deepEqual(ia2.placements[2], { gridIndex: 2, sx: 0, sy: 20, viewRot: 90 });
assert.ok(ia2.placements.every((p) => Number.isInteger(p.sx) && Number.isInteger(p.sy)));

// Auto fallback still produces a layout that covers every grid
const { grids: cat } = shipGrids("caterpillar", 576);
const cl = getShipLayout("caterpillar", cat);
assert.equal(cl.placements.length, cat.length);
assert.ok(cl.width > 0 && cl.height > 0);

// Placements and ship-view pixels stay on an integer lattice for every cell size
// (the outline may use fractional padding; the grid origin must not).
function assertIntegerView(shipId, grids, layout) {
  assert.ok(
    layout.placements.every((p) => Number.isInteger(p.sx) && Number.isInteger(p.sy)),
    `${shipId} placements must be integer cells`
  );
  for (let cell = 3; cell <= 40; cell++) {
    const view = shipView(grids, shipId, cell, true);
    assert.ok(Number.isInteger(view.originX) && Number.isInteger(view.originY), `${shipId} origin at cell ${cell}`);
    for (const p of view.panels) {
      assert.ok(Number.isInteger(p.x) && Number.isInteger(p.y), `${shipId} panel pixel at cell ${cell}`);
      // Centre of each display cell must hit the same local cell (snapping).
      for (let dx = 0; dx < p.dw; dx++) {
        for (let dy = 0; dy < p.dh; dy++) {
          const px = p.x + (dx + 0.5) * cell;
          const py = p.y + (dy + 0.5) * cell;
          const hit = hitCell(view, px, py, true);
          assert.ok(hit && hit.gridId === p.grid.id, `${shipId} miss at cell ${cell} ${p.grid.id} ${dx},${dy}`);
          const back = viewToLocalCell(p.placement, p.grid, p.placement.sx + dx, p.placement.sy + dy, true);
          assert.deepEqual(hit, { gridId: p.grid.id, x: back.lx, y: back.ly });
        }
      }
    }
  }
}
assertIntegerView("ironclad-assault", assault, ia);
assertIntegerView("ironclad", iron, ic);
assertIntegerView("hull-b", hullB, hb);

// Centered views keep a whole-pixel origin and still snap at cell centres.
function assertCentered(shipId, grids) {
  const cell = 21; // odd, so rounding matters
  const tight = shipView(grids, shipId, cell, true);
  const boxed = placeViewInBox(tight, tight.width + 37, tight.height + 51);
  assert.ok(boxed.originX > tight.originX && boxed.originY > tight.originY, `${shipId} is padded`);
  assert.ok(Number.isInteger(boxed.originX) && Number.isInteger(boxed.originY), `${shipId} centered origin`);
  assert.ok(boxed.panels.every((p) => Number.isInteger(p.x) && Number.isInteger(p.y)), `${shipId} centered panels`);
  const mid = boxed.panels[0];
  const hit = hitCell(boxed, mid.x + 0.5 * cell, mid.y + 0.5 * cell, true);
  assert.ok(hit && hit.gridId === mid.grid.id, `${shipId} snap after centering`);
  const tightHit = hitCell(tight, tight.panels[0].x + 0.5 * cell, tight.panels[0].y + 0.5 * cell, true);
  assert.deepEqual({ x: hit.x, y: hit.y, gridId: hit.gridId }, { x: tightHit.x, y: tightHit.y, gridId: tightHit.gridId });
}
assertCentered("ironclad", iron);
assertCentered("ironclad-assault", assault);
assertCentered("hull-b", hullB);


// Regular Ironclad lockers sit on the same whole-cell lattice as the bays.
assert.ok(ic.placements.slice(4).every((p) => Number.isInteger(p.sx) && p.sy === 30));
assert.deepEqual(ic.placements.slice(4).map((p) => p.sx), [1, 3, 5, 7, 9]);

console.log("shipLayout tests passed");
