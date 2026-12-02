// Top-down cargo grid model: each box is a tile with its real footprint (in 1.25 m SCU cells).
// Boxes that share a footprint (today: 4 SCU and 8 SCU, both 2x2) can stack on one tile;
// stack height is the sum of box heights, up to the grid's height limit.
// Pure functions only (no React), so the store, the canvas and the tests share them.

import type { BoxCount, ContainerSize } from "./containers";
import { STANDARD_CONTAINERS } from "./containers";
import { SHIP_GRIDS } from "./shipGrids";

export type BoxSize = ContainerSize;

// Footprint long side (l) x short side (w), and height (h), in SCU cells.
export const BOX_SHAPES: Record<BoxSize, { l: number; w: number; h: number }> = {
  1: { l: 1, w: 1, h: 1 },
  2: { l: 2, w: 1, h: 1 },
  4: { l: 2, w: 2, h: 1 },
  8: { l: 2, w: 2, h: 2 },
  16: { l: 4, w: 2, h: 2 },
  24: { l: 6, w: 2, h: 2 },
  32: { l: 8, w: 2, h: 2 },
};

export type Grid = {
  id: string;
  label: string;
  cols: number; // footprint along the ship (x), door edge at x = cols by default
  rows: number; // footprint across (y)
  height: number; // max stack height in cells
  scu: number;
  external: boolean;
};

export type Box = {
  id: string; // stable: `${legKey}#${size}#${n}` for mission boxes, `x…` for extras
  size: BoxSize;
  legKey: string; // pickup leg (`${missionId}:pickup:${location}`) the box belongs to
  missionId: string;
  stop: string; // delivery stop (colour + auto-stacking key)
  extra?: boolean; // added by hand (spare / extra pickup), not in the mission's box split
};

export type Stack = {
  id: string;
  gridId: string;
  x: number;
  y: number;
  rot: boolean; // false: long side along x (cols); true: long side along y (rows)
  size: BoxSize; // footprint reference (bottom box); boxes may mix sizes of that footprint
  boxes: Box[]; // bottom -> top, all the same footprint
};

export type Layout = { stacks: Stack[]; overflow: Box[] };

export type PackInput = {
  legKey: string;
  missionId: string;
  stop: string;
  deliverOrder: number; // 1 = delivered first (ends up nearest the door)
  boxes: BoxCount[];
};

export type Result = { ok: true; layout: Layout; stackId?: string } | { ok: false; layout: Layout; reason: string };

// ---------- grids ----------

// Real grids from the wiki snapshot; ships without data (concepts) get one approximate grid.
export function shipGrids(shipId: string, scu: number): { grids: Grid[]; approximate: boolean } {
  const data = SHIP_GRIDS[shipId];
  if (data && data.grids.length > 0) {
    const grids = data.grids.map((g, i) => ({
      id: `g${i}`,
      label: `${g.external ? "Ext " : ""}Grid ${i + 1}`,
      cols: g.cols,
      rows: g.rows,
      height: g.height,
      scu: g.scu,
      external: g.external,
    }));
    return { grids, approximate: false };
  }
  const height = 4;
  const area = Math.max(1, Math.ceil(scu / height));
  let rows = Math.max(2, Math.round(Math.sqrt(area / 2.5)));
  if (rows % 2) rows += 1;
  const cols = Math.max(2, Math.ceil(area / rows));
  return {
    grids: [{ id: "g0", label: "Hold (approx.)", cols, rows, height, scu: cols * rows * height, external: false }],
    approximate: true,
  };
}

// ---------- geometry ----------

export function boxHeight(size: BoxSize): number {
  return BOX_SHAPES[size].h;
}

export function boxesHeight(boxes: { size: BoxSize }[]): number {
  return boxes.reduce((n, b) => n + boxHeight(b.size), 0);
}

// Footprint as "long x short", rotation-invariant. 4 SCU and 8 SCU both "2x2".
export function footprintKey(size: BoxSize): string {
  const s = BOX_SHAPES[size];
  return `${Math.max(s.l, s.w)}x${Math.min(s.l, s.w)}`;
}

export function sameFootprint(a: BoxSize, b: BoxSize): boolean {
  return footprintKey(a) === footprintKey(b);
}

export function sizesOfFootprint(size: BoxSize): BoxSize[] {
  return STANDARD_CONTAINERS.filter((s) => sameFootprint(s, size));
}

export function footprint(size: BoxSize, rot: boolean): { w: number; h: number } {
  const s = BOX_SHAPES[size];
  return rot ? { w: s.w, h: s.l } : { w: s.l, h: s.w };
}

// Largest number of this one size that fits in an empty grid (used by tests / UI hints).
export function maxStack(size: BoxSize, grid: Grid): number {
  return Math.floor(grid.height / BOX_SHAPES[size].h);
}

export function stackScu(s: Stack): number {
  return s.boxes.reduce((n, b) => n + b.size, 0);
}

export function stackHeightCells(s: Stack): number {
  return boxesHeight(s.boxes);
}

// Group consecutive same-size boxes, bottom to top: 8,8,4 -> [{8,2},{4,1}].
export function stackComposition(s: Stack): BoxCount[] {
  const out: BoxCount[] = [];
  for (const b of s.boxes) {
    const last = out[out.length - 1];
    if (last && last.size === b.size) last.count += 1;
    else out.push({ size: b.size, count: 1 });
  }
  return out;
}

export function formatComposition(groups: BoxCount[]): string {
  return groups.map((g) => (g.count > 1 ? `${g.size}×${g.count}` : `${g.size}`)).join(" + ");
}

// Label variants, widest first, so the canvas can pick one that fits the tile.
export function stackLabelVariants(s: Stack): string[] {
  const n = s.boxes.length;
  if (n === 0) return [];
  if (n === 1) return [`${s.boxes[0].size}`];
  const comp = formatComposition(stackComposition(s));
  const tight = comp.replace(/ /g, "");
  const total = String(stackScu(s));
  const out: string[] = [];
  for (const v of [`${comp} = ${total}`, comp, `${tight}=${total}`, tight, total]) {
    if (!out.includes(v)) out.push(v);
  }
  return out;
}

function syncSize(s: Stack) {
  if (s.boxes.length) s.size = s.boxes[0].size;
}

export function inBounds(grid: Grid, size: BoxSize, x: number, y: number, rot: boolean): boolean {
  const f = footprint(size, rot);
  return x >= 0 && y >= 0 && x + f.w <= grid.cols && y + f.h <= grid.rows && BOX_SHAPES[size].h <= grid.height;
}

function overlaps(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function rectOf(s: Stack) {
  const f = footprint(s.size, s.rot);
  return { x: s.x, y: s.y, w: f.w, h: f.h };
}

// First stack whose footprint overlaps the area (ignoring the given stack ids).
export function collision(
  stacks: Stack[],
  gridId: string,
  x: number,
  y: number,
  w: number,
  h: number,
  ignore: string[] = []
): Stack | null {
  const r = { x, y, w, h };
  for (const s of stacks) {
    if (s.gridId !== gridId || ignore.includes(s.id)) continue;
    if (overlaps(r, rectOf(s))) return s;
  }
  return null;
}

export function canPlace(
  stacks: Stack[],
  grid: Grid,
  size: BoxSize,
  x: number,
  y: number,
  rot: boolean,
  ignore: string[] = []
): boolean {
  if (!inBounds(grid, size, x, y, rot)) return false;
  const f = footprint(size, rot);
  return !collision(stacks, grid.id, x, y, f.w, f.h, ignore);
}

export function stackAt(stacks: Stack[], gridId: string, x: number, y: number): Stack | null {
  return collision(stacks, gridId, x, y, 1, 1);
}

// Free spot for a footprint, deepest first (far from the door), so later boxes end up nearer the door.
export function findSpot(
  stacks: Stack[],
  grid: Grid,
  size: BoxSize,
  doorRight = true,
  ignore: string[] = []
): { x: number; y: number; rot: boolean } | null {
  if (BOX_SHAPES[size].h > grid.height) return null;
  const xs: number[] = [];
  for (let x = 0; x < grid.cols; x++) xs.push(x);
  if (!doorRight) xs.reverse();
  for (const x of xs) {
    for (let y = 0; y < grid.rows; y++) {
      for (const rot of [false, true]) {
        const f = footprint(size, rot);
        const px = doorRight ? x : x - f.w + 1;
        if (canPlace(stacks, grid, size, px, y, rot, ignore)) return { x: px, y, rot };
      }
    }
  }
  return null;
}

// ---------- ids ----------

let seq = 0;
export function newId(prefix = "s"): string {
  seq = (seq + 1) % 1e6;
  return `${prefix}${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function clone(l: Layout): Layout {
  return { stacks: l.stacks.map((s) => ({ ...s, boxes: [...s.boxes] })), overflow: [...l.overflow] };
}

// ---------- auto layout ----------

export function boxesFor(input: PackInput): Box[] {
  const out: Box[] = [];
  const sorted = [...input.boxes].sort((a, b) => b.size - a.size);
  for (const b of sorted) {
    for (let n = 0; n < b.count; n++) {
      out.push({ id: `${input.legKey}#${b.size}#${n}`, size: b.size, legKey: input.legKey, missionId: input.missionId, stop: input.stop });
    }
  }
  return out;
}

// Put one box in: on a same-stop, same-footprint stack with room (best fit: least leftover height),
// else on a free spot in the first grid that has one. Mutates `stacks`; false = no room.
export function placeBox(stacks: Stack[], grids: Grid[], box: Box, doorRight = true, makeId: () => string = newId): boolean {
  let best: Stack | null = null;
  let bestLeft = Infinity;
  for (const s of stacks) {
    if (s.boxes.length === 0 || s.boxes[0].stop !== box.stop) continue;
    if (!sameFootprint(s.size, box.size)) continue;
    const g = grids.find((x) => x.id === s.gridId);
    if (!g) continue;
    const used = stackHeightCells(s) + boxHeight(box.size);
    if (used > g.height) continue;
    const left = g.height - used;
    if (left < bestLeft) {
      best = s;
      bestLeft = left;
    }
  }
  if (best) {
    best.boxes.push(box);
    return true;
  }
  for (const g of grids) {
    const spot = findSpot(stacks, g, box.size, doorRight);
    if (spot) {
      stacks.push({ id: makeId(), gridId: g.id, ...spot, size: box.size, boxes: [box] });
      return true;
    }
  }
  return false;
}

// Last delivery is loaded first (deepest), first delivery last (nearest the door).
export function autoPack(inputs: PackInput[], grids: Grid[], doorRight = true): Layout {
  let n = 0;
  const makeId = () => `a${n++}`;
  const stacks: Stack[] = [];
  const overflow: Box[] = [];
  const order = [...inputs].sort((a, b) => b.deliverOrder - a.deliverOrder);
  for (const input of order) {
    for (const box of boxesFor(input)) {
      if (!placeBox(stacks, grids, box, doorRight, makeId)) overflow.push(box);
    }
  }
  return { stacks, overflow };
}

// How many boxes from the bottom fit under the grid's height.
function fitFromBottom(boxes: Box[], grid: Grid): { keep: Box[]; rest: Box[] } {
  const keep: Box[] = [];
  let h = 0;
  for (const b of boxes) {
    const bh = boxHeight(b.size);
    if (h + bh <= grid.height) {
      keep.push(b);
      h += bh;
    } else break;
  }
  return { keep, rest: boxes.slice(keep.length) };
}

// Older saved layouts used a single size for the whole stack; boxes already carry their own size.
export function normalizeStack(s: Stack): Stack {
  const boxes = Array.isArray(s.boxes) ? s.boxes.filter((b) => b && b.size) : [];
  return { ...s, boxes, size: boxes[0]?.size ?? s.size };
}

export function migrateSavedLayout(
  saved: { stacks?: Stack[]; removed?: string[]; at?: number } | null | undefined
): { stacks: Stack[]; removed: string[]; at: number } | null {
  if (!saved || !Array.isArray(saved.stacks)) return null;
  const stacks = saved.stacks.map(normalizeStack).filter((s) => s.boxes.length > 0 && s.gridId != null);
  return { stacks, removed: Array.isArray(saved.removed) ? saved.removed.map(String) : [], at: Number(saved.at) || 0 };
}

// Manual layout + current cargo: drop boxes no longer on board, add new ones (unless the user
// extracted them), keep hand-added extras, re-place stacks whose grid no longer exists.
export function reconcile(
  manual: Stack[],
  inputs: PackInput[],
  grids: Grid[],
  removed: string[] = [],
  doorRight = true
): Layout {
  const expected = new Map<string, Box>();
  for (const input of [...inputs].sort((a, b) => b.deliverOrder - a.deliverOrder)) {
    for (const b of boxesFor(input)) expected.set(b.id, b);
  }
  const gone = new Set(removed);
  const gridIds = new Set(grids.map((g) => g.id));
  const stacks: Stack[] = [];
  const homeless: Box[] = [];
  const present = new Set<string>();
  for (const raw of manual) {
    const s = normalizeStack(raw);
    const boxes = s.boxes.filter((b) => b.extra || (expected.has(b.id) && !gone.has(b.id)));
    boxes.forEach((b) => present.add(b.id));
    if (boxes.length === 0) continue;
    const g = grids.find((x) => x.id === s.gridId);
    const size = boxes[0].size;
    if (!g || !gridIds.has(s.gridId) || !inBounds(g, size, s.x, s.y, s.rot)) {
      homeless.push(...boxes);
      continue;
    }
    const { keep, rest } = fitFromBottom(boxes, g);
    homeless.push(...rest);
    const next = { ...s, size: keep[0].size, boxes: keep };
    stacks.push(next);
  }
  const overflow: Box[] = [];
  const toAdd = [...homeless, ...[...expected.values()].filter((b) => !present.has(b.id) && !gone.has(b.id))];
  for (const b of toAdd) if (!placeBox(stacks, grids, b, doorRight)) overflow.push(b);
  return { stacks, overflow };
}

// ---------- actions ----------

function find(l: Layout, id: string) {
  return l.stacks.find((s) => s.id === id) || null;
}
const fail = (layout: Layout, reason: string): Result => ({ ok: false, layout, reason });

export function moveStack(layout: Layout, grids: Grid[], stackId: string, gridId: string, x: number, y: number, rot: boolean): Result {
  const l = clone(layout);
  const s = find(l, stackId);
  const g = grids.find((q) => q.id === gridId);
  if (!s || !g) return fail(layout, "Unknown stack or grid");
  if (!inBounds(g, s.size, x, y, rot)) return fail(layout, "Doesn't fit there");
  if (stackHeightCells(s) > g.height) return fail(layout, `Too tall for ${g.label} (${stackHeightCells(s)} / ${g.height} cells)`);
  if (!canPlace(l.stacks, g, s.size, x, y, rot, [s.id])) return fail(layout, "Another box is in the way");
  Object.assign(s, { gridId, x, y, rot });
  return { ok: true, layout: l, stackId };
}

export function rotateStack(layout: Layout, grids: Grid[], stackId: string): Result {
  const s = find(layout, stackId);
  if (!s) return fail(layout, "Unknown stack");
  return moveStack(layout, grids, stackId, s.gridId, s.x, s.y, !s.rot);
}

// Can these boxes go on top of `target`? Same footprint, and the combined height must fit.
// Stops may differ (manual drag); auto-pack refuses mixed stops on its own.
export function canStackOn(target: Stack, moving: { size: BoxSize }[], grids: Grid[]): boolean {
  const g = grids.find((q) => q.id === target.gridId);
  if (!g || moving.length === 0 || target.boxes.length === 0) return false;
  const base = target.size;
  if (!moving.every((b) => sameFootprint(base, b.size))) return false;
  return stackHeightCells(target) + boxesHeight(moving) <= g.height;
}

export function canAddSize(target: Stack, size: BoxSize, grids: Grid[]): boolean {
  return canStackOn(target, [{ size }], grids);
}

// Drop a stack (or only its top box) onto another stack.
export function mergeStacks(layout: Layout, grids: Grid[], srcId: string, dstId: string, topOnly = false): Result {
  if (srcId === dstId) return fail(layout, "Same stack");
  const l = clone(layout);
  const src = find(l, srcId);
  const dst = find(l, dstId);
  if (!src || !dst) return fail(layout, "Unknown stack");
  if (!sameFootprint(src.size, dst.size))
    return fail(layout, `Only ${footprintKey(dst.size)} boxes stack on this tile`);
  const moving = topOnly ? src.boxes.slice(-1) : src.boxes;
  const g = grids.find((q) => q.id === dst.gridId)!;
  if (!canStackOn(dst, moving, grids))
    return fail(layout, `Stack limit: ${stackHeightCells(dst) + boxesHeight(moving)} cells, ${g.label} is ${g.height} high`);
  dst.boxes.push(...moving);
  src.boxes = src.boxes.slice(0, src.boxes.length - moving.length);
  if (src.boxes.length === 0) l.stacks = l.stacks.filter((s) => s.id !== srcId);
  else syncSize(src);
  return { ok: true, layout: l, stackId: dstId };
}

// Shift-drag: only the top box goes to a free spot as a new tile.
export function moveTopBox(
  layout: Layout,
  grids: Grid[],
  stackId: string,
  gridId: string,
  x: number,
  y: number,
  rot: boolean,
  makeId: () => string = newId
): Result {
  const l = clone(layout);
  const s = find(l, stackId);
  const g = grids.find((q) => q.id === gridId);
  if (!s || !g) return fail(layout, "Unknown stack or grid");
  if (s.boxes.length < 2) return moveStack(layout, grids, stackId, gridId, x, y, rot);
  const top = s.boxes[s.boxes.length - 1];
  if (!canPlace(l.stacks, g, top.size, x, y, rot)) return fail(layout, "No room there");
  s.boxes.pop();
  syncSize(s);
  const id = makeId();
  l.stacks.push({ id, gridId, x, y, rot, size: top.size, boxes: [top] });
  return { ok: true, layout: l, stackId: id };
}

// "Take top box": split the actual top box off into a new tile on the nearest free spot.
export function takeTopBox(layout: Layout, grids: Grid[], stackId: string, doorRight = true, makeId: () => string = newId): Result {
  const s = find(layout, stackId);
  if (!s) return fail(layout, "Unknown stack");
  if (s.boxes.length < 2) return fail(layout, "Only one box on this tile");
  const top = s.boxes[s.boxes.length - 1];
  const home = grids.find((g) => g.id === s.gridId);
  for (const g of [home, ...grids.filter((x) => x !== home)]) {
    if (!g) continue;
    const spot = findSpot(layout.stacks, g, top.size, doorRight);
    if (spot) return moveTopBox(layout, grids, stackId, g.id, spot.x, spot.y, spot.rot, makeId);
  }
  return fail(layout, "No free spot for another tile");
}

// Count extra: one more box of this size on the stack (spare / extra pickup).
export function addExtraBox(
  layout: Layout,
  grids: Grid[],
  stackId: string,
  size?: BoxSize,
  makeId: (prefix?: string) => string = newId
): Result {
  const l = clone(layout);
  const s = find(l, stackId);
  if (!s) return fail(layout, "Unknown stack");
  const add = size ?? s.boxes[s.boxes.length - 1].size;
  if (!canAddSize(s, add, grids)) return fail(layout, "Stack is at the height limit");
  const top = s.boxes[s.boxes.length - 1];
  s.boxes.push({ id: makeId("x"), size: add, legKey: top.legKey, missionId: top.missionId, stop: top.stop, extra: true });
  return { ok: true, layout: l, stackId };
}

// Extract: take n boxes off the top (delivered / removed). Returns the removed boxes too.
export function extractBoxes(layout: Layout, stackId: string, n: number): Result & { removed: Box[] } {
  const l = clone(layout);
  const s = find(l, stackId);
  if (!s) return { ...fail(layout, "Unknown stack"), removed: [] } as Result & { removed: Box[] };
  const k = Math.max(0, Math.min(Math.floor(n), s.boxes.length));
  const removed = s.boxes.splice(s.boxes.length - k, k);
  if (s.boxes.length === 0) l.stacks = l.stacks.filter((x) => x.id !== stackId);
  else syncSize(s);
  return { ok: true, layout: l, stackId: s.boxes.length ? stackId : undefined, removed };
}

// Remove the topmost box of a given size (boxes above it drop down).
export function extractBoxOfSize(layout: Layout, stackId: string, size: BoxSize): Result & { removed: Box[] } {
  const l = clone(layout);
  const s = find(l, stackId);
  if (!s) return { ...fail(layout, "Unknown stack"), removed: [] } as Result & { removed: Box[] };
  let i = -1;
  for (let k = s.boxes.length - 1; k >= 0; k--) if (s.boxes[k].size === size) { i = k; break; }
  if (i < 0) return { ...fail(layout, `No ${size} SCU box on this tile`), removed: [] } as Result & { removed: Box[] };
  const removed = s.boxes.splice(i, 1);
  if (s.boxes.length === 0) l.stacks = l.stacks.filter((x) => x.id !== stackId);
  else syncSize(s);
  return { ok: true, layout: l, stackId: s.boxes.length ? stackId : undefined, removed };
}

// ---------- totals / warnings ----------

export function gridTotals(layout: Layout, grids: Grid[]): Map<string, number> {
  const m = new Map<string, number>(grids.map((g) => [g.id, 0]));
  for (const s of layout.stacks) m.set(s.gridId, (m.get(s.gridId) || 0) + stackScu(s));
  return m;
}

export function layoutTotal(layout: Layout): number {
  return layout.stacks.reduce((n, s) => n + stackScu(s), 0);
}

export function stopTotals(layout: Layout): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of layout.stacks) for (const b of s.boxes) m.set(b.stop, (m.get(b.stop) || 0) + b.size);
  return m;
}

export function stackStops(s: Stack): string[] {
  const out: string[] = [];
  for (const b of s.boxes) if (!out.includes(b.stop)) out.push(b.stop);
  return out;
}

const sum = (boxes: Box[]) => boxes.reduce((n, b) => n + b.size, 0);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "es"}`;

function orderOf(box: Box, inputs: PackInput[]): number {
  const hit =
    inputs.find((i) => i.legKey === box.legKey) ||
    inputs.find((i) => i.missionId === box.missionId) ||
    inputs.find((i) => i.stop === box.stop);
  return hit?.deliverOrder ?? 999;
}

// Differences between the grid and the missions' box split, plus buried deliveries on mixed stacks.
export function layoutWarnings(layout: Layout, inputs: PackInput[]): string[] {
  const out: string[] = [];
  const inGrid = new Set<string>();
  const extras: Box[] = [];
  for (const s of layout.stacks) {
    for (const b of s.boxes) {
      inGrid.add(b.id);
      if (b.extra) extras.push(b);
    }
  }
  const overflowIds = new Set(layout.overflow.map((b) => b.id));
  const missing = inputs.flatMap(boxesFor).filter((b) => !inGrid.has(b.id) && !overflowIds.has(b.id));
  if (layout.overflow.length)
    out.push(`${plural(layout.overflow.length, "box")} (${sum(layout.overflow)} SCU) don't fit in the grid.`);
  if (missing.length)
    out.push(`${plural(missing.length, "box")} (${sum(missing)} SCU) extracted but the stop isn't checked off yet.`);
  if (extras.length) out.push(`${plural(extras.length, "extra box")} (${sum(extras)} SCU) not in the mission split.`);

  const buried = new Set<string>();
  for (const s of layout.stacks) {
    if (stackStops(s).length < 2) continue;
    for (let i = 0; i < s.boxes.length; i++) {
      for (let j = i + 1; j < s.boxes.length; j++) {
        const lower = s.boxes[i];
        const upper = s.boxes[j];
        if (lower.stop === upper.stop) continue;
        if (orderOf(lower, inputs) < orderOf(upper, inputs)) {
          buried.add(`${lower.stop} is under ${upper.stop} — deliver the upper stop first.`);
        }
      }
    }
  }
  out.push(...buried);
  return out;
}
