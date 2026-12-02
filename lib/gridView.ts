// Screen layout for the cargo grid: a top-down ship view (nose at the top, tail at the bottom).
// Pure, so it can be tested without a browser.

import type { Grid } from "./cargoLayout";
import {
  displaySize,
  getShipLayout,
  viewToLocalCell,
  type GridPlacement,
  type ShipLayout,
} from "./shipLayouts";

export const LABEL_H = 16;
export const EDGE = 8;

export type PanelPos = {
  grid: Grid;
  placement: GridPlacement;
  x: number; // pixel top-left of the display cell area
  y: number;
  dw: number;
  dh: number;
};

export type ShipView = {
  layout: ShipLayout;
  panels: PanelPos[];
  outline: { x: number; y: number }[];
  originX: number; // pixel origin of ship-cell (0,0)
  originY: number;
  width: number;
  height: number;
  cell: number;
};

export function shipView(grids: Grid[], shipId: string, cell: number, _loadAtNose = true): ShipView {
  const layout = getShipLayout(shipId, grids);
  const xs = layout.outline.map((p) => p.x);
  const ys = layout.outline.map((p) => p.y);
  const minX = Math.min(0, ...xs);
  const minY = Math.min(0, ...ys);
  const maxX = Math.max(layout.width, ...xs);
  const maxY = Math.max(layout.height, ...ys);
  // Outline padding can be fractional (e.g. 0.45 cells). Snap the cell-grid
  // origin to whole pixels so boxes and grid lines stay integer-aligned.
  const originX = EDGE + Math.ceil(Math.max(0, -minX) * cell);
  const originY = LABEL_H + EDGE + Math.ceil(Math.max(0, -minY) * cell);
  const panels: PanelPos[] = layout.placements.map((p) => {
    const grid = grids[p.gridIndex];
    const { dw, dh } = displaySize(grid, p.viewRot);
    return {
      grid,
      placement: p,
      x: originX + p.sx * cell,
      y: originY + p.sy * cell,
      dw,
      dh,
    };
  });
  const outline = layout.outline.map((p) => ({
    x: originX + p.x * cell,
    y: originY + p.y * cell,
  }));
  const width = Math.ceil(originX + maxX * cell + EDGE);
  // Extra LABEL_H at the bottom so the TAIL caption is not clipped.
  const height = Math.ceil(originY + maxY * cell + EDGE + LABEL_H);
  return { layout, panels, outline, originX, originY, width, height, cell };
}

// Shift a tight ship view into a box, keeping a whole-pixel origin so snap/hit tests stay aligned.
export function placeViewInBox(view: ShipView, boxW: number, boxH: number): ShipView {
  const width = Math.max(Math.ceil(boxW), view.width);
  const height = Math.max(Math.ceil(boxH), view.height);
  const padX = Math.max(0, Math.floor((width - view.width) / 2));
  const padY = Math.max(0, Math.floor((height - view.height) / 2));
  if (padX === 0 && padY === 0 && width === view.width && height === view.height) return view;
  return {
    ...view,
    originX: view.originX + padX,
    originY: view.originY + padY,
    width,
    height,
    panels: view.panels.map((p) => ({ ...p, x: p.x + padX, y: p.y + padY })),
    outline: view.outline.map((p) => ({ x: p.x + padX, y: p.y + padY })),
  };
}

export function fitCell(grids: Grid[], shipId: string, maxWidth: number, maxHeight: number): number {
  for (let c = 40; c > 2; c--) {
    const v = shipView(grids, shipId, c, true);
    if (v.width <= maxWidth && v.height <= maxHeight) return c;
  }
  return 2;
}

// Pixel -> local grid cell. `null` when the point is not over a grid.
export function hitCell(view: ShipView, px: number, py: number, loadAtNose: boolean) {
  const vx = Math.floor((px - view.originX) / view.cell);
  const vy = Math.floor((py - view.originY) / view.cell);
  for (const p of view.panels) {
    const local = viewToLocalCell(p.placement, p.grid, vx, vy, loadAtNose);
    if (local) return { gridId: p.grid.id, x: local.lx, y: local.ly };
  }
  return null;
}
