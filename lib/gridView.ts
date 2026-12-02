// Screen layout for the cargo grid panels: one panel per ship grid, flowed left to right and
// wrapped to the available width. Pure, so it can be tested without a browser.

import type { Grid } from "./cargoLayout";

export const LABEL_H = 14; // panel caption
export const GAP = 8; // between panels
export const EDGE = 4; // door marker margin on both sides of a panel

export type PanelPos = { grid: Grid; x: number; y: number }; // x/y = top-left of the cell area

export function flowPanels(grids: Grid[], cell: number, maxWidth: number) {
  const panels: PanelPos[] = [];
  let x = 0;
  let y = 0;
  let rowH = 0;
  let width = 0;
  for (const g of grids) {
    const pw = g.cols * cell + EDGE * 2;
    const ph = LABEL_H + g.rows * cell;
    if (x > 0 && x + pw > maxWidth) {
      x = 0;
      y += rowH + GAP;
      rowH = 0;
    }
    panels.push({ grid: g, x: x + EDGE, y: y + LABEL_H });
    x += pw + GAP;
    width = Math.max(width, x - GAP);
    rowH = Math.max(rowH, ph);
  }
  return { panels, width: Math.ceil(width), height: Math.ceil(y + rowH) };
}

// Biggest whole-pixel cell size where every panel fits the width and the total fits the height.
export function fitCell(grids: Grid[], maxWidth: number, maxHeight: number): number {
  for (let c = 40; c > 2; c--) {
    const f = flowPanels(grids, c, maxWidth);
    if (f.width <= maxWidth && f.height <= maxHeight) return c;
  }
  return 2;
}

// Pixel -> grid cell. `null` when the point is not over a grid.
export function hitCell(panels: PanelPos[], cell: number, px: number, py: number) {
  for (const p of panels) {
    const cx = Math.floor((px - p.x) / cell);
    const cy = Math.floor((py - p.y) / cell);
    if (cx >= 0 && cy >= 0 && cx < p.grid.cols && cy < p.grid.rows) return { gridId: p.grid.id, x: cx, y: cy };
  }
  return null;
}
