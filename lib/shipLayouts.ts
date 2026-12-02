// Top-down ship arrangements for cargo-grid panels.
// Ship space: x increases to starboard (right), y increases toward the tail (down). The nose is at y = 0 (top).
// Each grid is placed at (sx, sy) in cells and optionally view-rotated so its long axis runs nose-to-tail.
// Packing still uses each grid's local coordinates; this file is the view (and the pack order, aft-first).

import type { Grid } from "./cargoLayout";

export type ViewRot = 0 | 90;

export type GridPlacement = {
  gridIndex: number;
  sx: number;
  sy: number;
  viewRot: ViewRot;
};

export type ShipLayout = {
  id: string;
  placements: GridPlacement[];
  width: number;
  height: number;
  outline: { x: number; y: number }[];
  // Short note when the arrangement is an assumption, not from official deck-plan data.
  assumed?: string;
};

export function displaySize(grid: { cols: number; rows: number }, viewRot: ViewRot) {
  return viewRot === 90 ? { dw: grid.rows, dh: grid.cols } : { dw: grid.cols, dh: grid.rows };
}

// Map a local cell (lx along cols, ly along rows) to a ship-space cell.
// viewRot 90 stands the grid up; loadAtNose puts local high-x (the door) at the nose (top).
export function localToViewCell(
  p: GridPlacement,
  grid: { cols: number; rows: number },
  lx: number,
  ly: number,
  loadAtNose: boolean
): { vx: number; vy: number } {
  if (p.viewRot === 90) {
    if (loadAtNose) return { vx: p.sx + ly, vy: p.sy + (grid.cols - 1 - lx) };
    return { vx: p.sx + ly, vy: p.sy + lx };
  }
  if (loadAtNose) return { vx: p.sx + (grid.cols - 1 - lx), vy: p.sy + ly };
  return { vx: p.sx + lx, vy: p.sy + ly };
}

export function viewToLocalCell(
  p: GridPlacement,
  grid: { cols: number; rows: number },
  vx: number,
  vy: number,
  loadAtNose: boolean
): { lx: number; ly: number } | null {
  const { dw, dh } = displaySize(grid, p.viewRot);
  const ox = vx - p.sx;
  const oy = vy - p.sy;
  if (ox < 0 || oy < 0 || ox >= dw || oy >= dh) return null;
  if (p.viewRot === 90) {
    if (loadAtNose) return { lx: grid.cols - 1 - oy, ly: ox };
    return { lx: oy, ly: ox };
  }
  if (loadAtNose) return { lx: grid.cols - 1 - ox, ly: oy };
  return { lx: ox, ly: oy };
}

export function localRectToView(
  p: GridPlacement,
  grid: { cols: number; rows: number },
  x: number,
  y: number,
  w: number,
  h: number,
  loadAtNose: boolean
): { vx: number; vy: number; vw: number; vh: number } {
  const cells = [
    localToViewCell(p, grid, x, y, loadAtNose),
    localToViewCell(p, grid, x + Math.max(1, w) - 1, y, loadAtNose),
    localToViewCell(p, grid, x, y + Math.max(1, h) - 1, loadAtNose),
    localToViewCell(p, grid, x + Math.max(1, w) - 1, y + Math.max(1, h) - 1, loadAtNose),
  ];
  const vxs = cells.map((c) => c.vx);
  const vys = cells.map((c) => c.vy);
  const vx = Math.min(...vxs);
  const vy = Math.min(...vys);
  return { vx, vy, vw: Math.max(...vxs) - vx + 1, vh: Math.max(...vys) - vy + 1 };
}

export function defaultOutline(width: number, height: number, nose = 0, tail = 0): { x: number; y: number }[] {
  const n = nose || Math.max(2, Math.round(height * 0.1));
  const t = tail || Math.max(1, Math.round(height * 0.05));
  const tip = Math.max(1.2, width * 0.28);
  const mid = width / 2;
  const pad = 0.45;
  return [
    { x: mid, y: -n },
    { x: mid + tip / 2, y: 0 },
    { x: width + pad, y: 0.3 },
    { x: width + pad, y: height },
    { x: mid + tip * 0.65, y: height + t },
    { x: mid - tip * 0.65, y: height + t },
    { x: -pad, y: height },
    { x: -pad, y: 0.3 },
    { x: mid - tip / 2, y: 0 },
  ];
}

function bounds(grids: Grid[], placements: GridPlacement[]) {
  let width = 0;
  let height = 0;
  for (const p of placements) {
    const g = grids[p.gridIndex];
    if (!g) continue;
    const { dw, dh } = displaySize(g, p.viewRot);
    width = Math.max(width, p.sx + dw);
    height = Math.max(height, p.sy + dh);
  }
  return { width, height };
}

function finish(id: string, grids: Grid[], placements: GridPlacement[], extra?: Partial<ShipLayout>): ShipLayout {
  const { width, height } = bounds(grids, placements);
  return { id, placements, width, height, outline: defaultOutline(width, height), ...extra };
}

// Always stand the grid up (long / door axis along the ship) so high-x can map to the nose.
function upright(grid: Grid): ViewRot {
  return 90;
}

function hullFamily(grids: Grid[], cols: number): GridPlacement[] | null {
  if (!grids.length) return null;
  const dw = grids[0].rows;
  const dh = grids[0].cols;
  if (!grids.every((g) => g.cols === grids[0].cols && g.rows === grids[0].rows)) return null;
  const n = grids.length;
  if (n % cols !== 0) return null;
  const placements: GridPlacement[] = [];
  for (let i = 0; i < n; i++) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    placements.push({ gridIndex: i, sx: c * dw, sy: r * dh, viewRot: 90 });
  }
  return placements;
}

function layoutHullB(grids: Grid[]): ShipLayout | null {
  const p = hullFamily(grids, 4);
  if (!p || grids.length !== 16) return null;
  return finish("hull-b", grids, p);
}

function layoutHullA(grids: Grid[]): ShipLayout | null {
  const p = hullFamily(grids, 2);
  if (!p || grids.length !== 4) return null;
  return finish("hull-a", grids, p);
}

// Two side-by-side lanes, nose at the top. 20-long bays just inside the front ramp, 10-long bays aft,
// five 2×2 internal lockers in a row at the tail.
function layoutIronclad(grids: Grid[]): ShipLayout | null {
  if (grids.length !== 9) return null;
  const aisle = 1;
  const laneW = grids[0].rows; // 6
  if (grids[0].cols !== 20 || grids[2].cols !== 10) return null;
  const placements: GridPlacement[] = [
    { gridIndex: 0, sx: 0, sy: 0, viewRot: 90 },
    { gridIndex: 1, sx: laneW + aisle, sy: 0, viewRot: 90 },
    { gridIndex: 2, sx: 0, sy: 20, viewRot: 90 },
    { gridIndex: 3, sx: laneW + aisle, sy: 20, viewRot: 90 },
  ];
  const bodyW = laneW * 2 + aisle;
  const locker = 2;
  // 13-wide body cannot centre a 10-wide locker row; use a whole-cell start so they share the bay lattice.
  const startX = Math.floor((bodyW - 5 * locker) / 2);
  for (let i = 0; i < 5; i++) {
    placements.push({ gridIndex: 4 + i, sx: startX + i * locker, sy: 30, viewRot: 90 });
  }
  return finish("ironclad", grids, placements, {
    assumed:
      "Front ramp at the nose (top). Two 20×6 bays side by side just inside the ramp, two 10×6 bays aft, five 2×2 internal grids in a row at the tail. Lane width and a 1-cell aisle are inferred from the grid sizes, not from an official deck plan.",
    outline: defaultOutline(bodyW, 32, 5, 2),
  });
}

function layoutIroncladAssault(grids: Grid[]): ShipLayout | null {
  // Wiki/API: 2×(20×6×6h) = 1,440 SCU, plus any small grids the data may add.
  const mains = grids
    .map((g, i) => ({ g, i }))
    .filter(({ g }) => g.cols === 20 && g.rows === 6);
  if (mains.length !== 2) return null;
  const extras = grids
    .map((g, i) => ({ g, i }))
    .filter(({ g }) => !(g.cols === 20 && g.rows === 6));
  const laneW = mains[0].g.rows;
  const aisle = 1;
  const bodyW = laneW * 2 + aisle;
  const length = mains[0].g.cols;
  const placements: GridPlacement[] = [
    { gridIndex: mains[0].i, sx: 0, sy: 0, viewRot: 90 },
    { gridIndex: mains[1].i, sx: laneW + aisle, sy: 0, viewRot: 90 },
  ];
  if (extras.length) {
    let sx = 0;
    let sy = length;
    let rowH = 0;
    for (const { g, i } of extras) {
      const { dw, dh } = displaySize(g, 90);
      if (sx > 0 && sx + dw > bodyW) {
        sx = 0;
        sy += rowH;
        rowH = 0;
      }
      placements.push({ gridIndex: i, sx, sy, viewRot: 90 });
      sx += dw;
      rowH = Math.max(rowH, dh);
    }
  }
  return finish("ironclad-assault", grids, placements, {
    assumed: "Front ramp at the nose (top). Two 20×6 bays side by side, same as the Ironclad's forward hold.",
    outline: defaultOutline(bodyW, length, 5, 2),
  });
}

function autoArrange(grids: Grid[]): GridPlacement[] {
  const items = grids.map((g, i) => ({ i, viewRot: upright(g) as ViewRot, dw: g.rows, dh: g.cols }));
  const same = items.every((it) => it.dw === items[0].dw && it.dh === items[0].dh);
  if (same && items.length) {
    const { dw, dh } = items[0];
    const n = items.length;
    let best = { cols: 1, score: Infinity };
    for (let c = 1; c <= n; c++) {
      const r = Math.ceil(n / c);
      const aspect = (r * dh) / Math.max(1, c * dw);
      const score =
        (aspect < 0.7 ? (0.7 - aspect) * 3 : 0) + (aspect > 2.2 ? aspect - 2.2 : 0) + Math.abs(aspect - 1.2) * 0.3;
      if (score < best.score) best = { cols: c, score };
    }
    return items.map((it, i) => ({
      gridIndex: it.i,
      sx: (i % best.cols) * dw,
      sy: Math.floor(i / best.cols) * dh,
      viewRot: 90,
    }));
  }
  const maxW = Math.max(0, ...items.map((it) => it.dw));
  const target = Math.max(maxW, items.slice().sort((a, b) => b.dw - a.dw).slice(0, 2).reduce((s, it) => s + it.dw, 0));
  const placements: GridPlacement[] = [];
  let sx = 0;
  let sy = 0;
  let rowH = 0;
  for (const it of items) {
    if (sx > 0 && sx + it.dw > target) {
      sx = 0;
      sy += rowH;
      rowH = 0;
    }
    placements.push({ gridIndex: it.i, sx, sy, viewRot: 90 });
    sx += it.dw;
    rowH = Math.max(rowH, it.dh);
  }
  return placements;
}

const EXPLICIT: Record<string, (grids: Grid[]) => ShipLayout | null> = {
  "hull-b": layoutHullB,
  "hull-a": layoutHullA,
  ironclad: layoutIronclad,
  "ironclad-assault": layoutIroncladAssault,
};

export function getShipLayout(shipId: string, grids: Grid[]): ShipLayout {
  const built = EXPLICIT[shipId]?.(grids);
  if (built && built.placements.length === grids.length) return built;
  return finish(shipId, grids, autoArrange(grids));
}

// Furthest from the door first, so last-delivery cargo (loaded first) goes aft.
export function orderGridsForPacking(grids: Grid[], layout: ShipLayout, loadAtNose: boolean): Grid[] {
  const scored = layout.placements.map((p) => {
    const g = grids[p.gridIndex];
    const { dh } = displaySize(g, p.viewRot);
    const depth = loadAtNose ? p.sy + dh : layout.height - p.sy;
    return { g, depth };
  });
  scored.sort((a, b) => b.depth - a.depth);
  return scored.map((s) => s.g);
}
