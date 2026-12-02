"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useHaulerStore } from "@/lib/store";
import { planRoute } from "@/lib/optimizer";
import { buildPackingOrder } from "@/lib/packing";
import { boxBreakdown } from "@/lib/containers";
import {
  addExtraBox,
  allBoxes,
  autoPack,
  boxHeight,
  boxesHeight,
  canAddSize,
  canPlace,
  canPlaceTopper,
  canStackOn,
  extractBoxOfSize,
  extractBoxes,
  footprint,
  formatComposition,
  gridTotals,
  hasToppers,
  layoutTotal,
  layoutWarnings,
  mergeStacks,
  migrateSavedLayout,
  moveStack,
  moveTopBox,
  reconcile,
  rotateStack,
  shipGrids,
  stackAddableSizes,
  stackAt,
  stackComposition,
  stackHeightCells,
  stackLabelVariants,
  stackScu,
  stackStops,
  takeTopBox,
  toppersOf,
  type Box,
  type BoxSize,
  type Grid,
  type Layout,
  type PackInput,
  type Result,
  type Stack,
} from "@/lib/cargoLayout";
import { fitCell, hitCell, placeViewInBox, shipView, type PanelPos, type ShipView } from "@/lib/gridView";
import { localRectToView, orderGridsForPacking, getShipLayout } from "@/lib/shipLayouts";
import { MISSION_COLORS, buildCargoColors, cargoColor, colorKey, normalizeCommodity } from "@/lib/cargoColors";

const COLORS = MISSION_COLORS;
const EMPTY = "#12161c";
const LINE = "#1c222b";
const GOLD = "#d4a84b";
const ACTUAL_CELL = 14;

// Width of the panel (re-measured on resize) and a height budget based on the window.
function usePanelSize() {
  // Callback ref: the panel only exists once a ship is selected, so re-attach when it appears.
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [availH, setAvailH] = useState(180);

  useEffect(() => {
    if (!el) return;
    const measure = () => {
      setWidth(Math.floor(el.clientWidth));
      const box = el.getBoundingClientRect();
      const parentBox = el.parentElement?.getBoundingClientRect();
      const below = parentBox ? Math.max(0, parentBox.bottom - box.bottom) : 0;
      const available = Math.floor(window.innerHeight - box.top - below - 16);
      setAvailH(Math.round(Math.min(1200, Math.max(180, available))));
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    ro?.observe(document.body);
    const onWin = () => measure();
    window.addEventListener("resize", onWin);
    window.addEventListener("scroll", onWin, true);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", onWin);
      window.removeEventListener("scroll", onWin, true);
    };
  }, [el]);

  const maxHeight = availH;
  return { ref: setEl, width, maxHeight };
}

type Drag = {
  stackId: string;
  topOnly: boolean; // Shift held: move only the top box (1 SCU on top first)
  fromCell?: { dx: number; dy: number }; // local cell a 1 SCU is being peeled from
  rot: boolean;
  offX: number;
  offY: number;
  startX: number;
  startY: number;
  moved: boolean;
  target: { gridId: string; x: number; y: number } | null; // footprint top-left
  over: string | null; // stack under the pointer (merge target)
  valid: boolean;
  hit: { gridId: string; x: number; y: number } | null; // cell under the pointer
};

function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export function CargoGrid() {
  const {
    missions,
    selectedShip,
    currentLocation,
    completedStops,
    gridFit,
    setGridFit,
    cargoLayouts,
    setCargoLayout,
    gridDoorRight: doorRight,
    setGridDoorRight,
  } = useHaulerStore();
  const { ref: panelRef, width, maxHeight } = usePanelSize();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<string>("");
  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [msg, setMsg] = useState<string>("");
  const [extractN, setExtractN] = useState(1);
  const [pickSize, setPickSize] = useState<BoxSize>(8);

  const route = useMemo(
    () => (missions.length > 0 && selectedShip ? planRoute(missions, selectedShip, currentLocation) : null),
    [missions, selectedShip, currentLocation]
  );

  const { grids, approximate } = useMemo(
    () => (selectedShip ? shipGrids(selectedShip.id, selectedShip.scu) : { grids: [] as Grid[], approximate: false }),
    [selectedShip]
  );

  // What is on board right now: checked pickups minus checked deliveries, per pickup leg.
  const { inputs, labels, stopOrder } = useMemo(() => {
    const inputs: PackInput[] = [];
    const labels = new Map<string, string>();
    const stopOrder: string[] = [];
    if (!selectedShip || !route) return { inputs, labels, stopOrder };
    const packing = buildPackingOrder(route.stops, missions, selectedShip.maxContainer);
    const pickupDone = (p: { missionId: string; location: string }) =>
      completedStops.includes(`${p.missionId}:pickup:${p.location}`);
    const legs = packing
      .map((p) => ({
        ...p,
        legKey: p.commodity
          ? `${p.missionId}:pickup:${p.location}:${normalizeCommodity(p.commodity)}`
          : `${p.missionId}:pickup:${p.location}`,
      }))
      .filter((p) => pickupDone(p))
      .map((p) => ({ ...p, onBoard: p.scu }));

    // Delivery stop per mission (first dropoff in route order), for colours and stacking.
    const dropOf = new Map<string, string>();
    for (const s of route.stops) {
      if (s.type !== "dropoff") continue;
      if (!dropOf.has(s.missionId)) dropOf.set(s.missionId, s.location);
      if (!stopOrder.includes(s.location)) stopOrder.push(s.location);
    }

    for (const stop of route.stops) {
      if (stop.type !== "dropoff") continue;
      if (!completedStops.includes(`${stop.missionId}:dropoff:${stop.location}`)) continue;
      let left = stop.scu;
      const mine = legs.filter((l) => l.missionId === stop.missionId);
      const sameCommodity = mine.filter((l) => stop.commodity && l.commodity === stop.commodity);
      for (const l of [...sameCommodity, ...mine.filter((x) => !sameCommodity.includes(x))]) {
        const take = Math.min(l.onBoard, left);
        l.onBoard -= take;
        left -= take;
        if (left <= 0) break;
      }
    }

    const dropFor = (missionId: string, commodity?: string) => {
      const m = missions.find((x) => x.id === missionId);
      const want = normalizeCommodity(commodity);
      const drops = (m?.legs || []).filter((leg) => {
        if (leg.type !== "dropoff") return false;
        return !want || normalizeCommodity(leg.commodity) === want;
      });
      if (drops.length) return drops[0].location;
      return dropOf.get(missionId) || m?.dropoff || "Delivery";
    };

    for (const l of legs) {
      if (l.onBoard <= 0) continue;
      const stop = dropFor(l.missionId, l.commodity);
      inputs.push({
        legKey: l.legKey,
        missionId: l.missionId,
        stop,
        deliverOrder: l.deliverOrder,
        boxes: boxBreakdown(l.onBoard, l.containerSize),
        commodity: l.commodity,
      });
      labels.set(l.legKey, `${l.commodity || "Cargo"} · ${l.location} → ${stop}`);
    }
    return { inputs, labels, stopOrder };
  }, [route, missions, selectedShip, completedStops]);

  // Manual layouts are saved per mission run: same ship + same set of missions.
  const runKey = useMemo(
    () => (selectedShip ? `${selectedShip.id}|${missions.map((m) => m.id).sort().join(",")}` : ""),
    [selectedShip, missions]
  );
  const saved = runKey ? migrateSavedLayout(cargoLayouts[runKey]) ?? undefined : undefined;

  const loadAtNose = doorRight;
  const shipLayout = useMemo(
    () => (selectedShip ? getShipLayout(selectedShip.id, grids) : null),
    [selectedShip, grids]
  );
  const packGrids = useMemo(
    () => (shipLayout ? orderGridsForPacking(grids, shipLayout, loadAtNose) : grids),
    [grids, shipLayout, loadAtNose]
  );
  // Local packing always treats high-x as the door; the view maps that to the nose or the tail.
  const layout: Layout = useMemo(
    () => (saved ? reconcile(saved.stacks, inputs, packGrids, saved.removed, true) : autoPack(inputs, packGrids, true)),
    [saved, inputs, packGrids]
  );

  const boxCommodity = (b: Box) => b.commodity ?? inputs.find((i) => i.legKey === b.legKey)?.commodity;

  const cargoColors = useMemo(() => {
    const entries: { missionId: string; commodity?: string }[] = [];
    for (const inp of inputs) entries.push({ missionId: inp.missionId, commodity: inp.commodity });
    for (const s of layout.stacks) for (const b of allBoxes(s)) entries.push({ missionId: b.missionId, commodity: boxCommodity(b) });
    return buildCargoColors(missions.map((m) => m.id), entries);
  }, [missions, inputs, layout]);

  const colorOf = (b: Box) => cargoColor(cargoColors, b.missionId, boxCommodity(b));

  const commit = useCallback(
    (r: Result, removed: Box[] = []) => {
      if (!r.ok) {
        setMsg(r.reason);
        return false;
      }
      setMsg("");
      setCargoLayout(runKey, {
        stacks: r.layout.stacks,
        removed: [...(saved?.removed || []), ...removed.filter((b) => !b.extra).map((b) => b.id)],
        at: Date.now(),
      });
      if (r.stackId !== undefined) setSelected(r.stackId ?? null);
      return true;
    },
    [runKey, saved, setCargoLayout]
  );

  // Panel geometry
  const usable = Math.max(40, width - 4);
  const cell = useMemo(
    () =>
      grids.length === 0 || width <= 0 || !selectedShip
        ? 0
        : gridFit
          ? fitCell(grids, selectedShip.id, usable, maxHeight)
          : ACTUAL_CELL,
    [grids, usable, maxHeight, gridFit, width, selectedShip]
  );
  const view: ShipView | null = useMemo(() => {
    if (!cell || !selectedShip) return null;
    const tight = shipView(grids, selectedShip.id, cell, loadAtNose);
    // Center the ship in the panel without changing how Fit to window picks the cell size.
    return placeViewInBox(tight, usable, Math.max(tight.height, maxHeight));
  }, [grids, selectedShip, cell, loadAtNose, usable, maxHeight]);
  const panelOf = useCallback((gridId: string) => view?.panels.find((p) => p.grid.id === gridId), [view]);

  const selStack = layout.stacks.find((s) => s.id === selected) || null;
  useEffect(() => {
    if (selected && !selStack) setSelected(null);
  }, [selected, selStack]);
  useEffect(() => {
    if (selStack) setPickSize(selStack.boxes[selStack.boxes.length - 1].size);
  }, [selected]);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(""), 4000);
    return () => clearTimeout(t);
  }, [msg]);

  // ---------- drawing ----------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !view || !cell) return;
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    canvas.width = Math.ceil(view.width * dpr);
    canvas.height = Math.ceil(view.height * dpr);
    canvas.style.width = `${view.width}px`;
    canvas.style.height = `${view.height}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, view.width, view.height);
    const totals = gridTotals(layout, grids);

    drawOutline(ctx, view);
    for (const p of view.panels) drawPanel(ctx, p, cell, totals.get(p.grid.id) || 0, loadAtNose);

    for (const s of layout.stacks) {
      const p = panelOf(s.gridId);
      if (!p) continue;
      const dragging = drag?.moved && drag.stackId === s.id;
      drawStack(ctx, p, s, cell, colorOf, loadAtNose, {
        selected: s.id === selected,
        dim: dragging && !drag.topOnly,
        mergeTarget: !!drag?.moved && drag.over === s.id && drag.valid,
      });
      if (drag?.moved && drag.over === s.id && drag.valid && drag.hit && drag.hit.gridId === s.gridId) {
        const dx = drag.hit.x - s.x;
        const dy = drag.hit.y - s.y;
        const f = footprint(s.size, s.rot);
        if (dx >= 0 && dy >= 0 && dx < f.w && dy < f.h) {
          const pr = cellPixels(p, cell, s.x + dx, s.y + dy, 1, 1, loadAtNose);
          ctx.strokeStyle = "#7fe0b0";
          ctx.lineWidth = 2;
          ctx.strokeRect(pr.x + 1, pr.y + 1, pr.w - 2, pr.h - 2);
        }
      }
    }

    // Drag ghost
    if (drag?.moved && drag.target && !drag.over) {
      const src = layout.stacks.find((s) => s.id === drag.stackId);
      const p = panelOf(drag.target.gridId);
      if (src && p) {
        const f = footprint(src.size, drag.rot);
        const pr = cellPixels(p, cell, drag.target.x, drag.target.y, f.w, f.h, loadAtNose);
        ctx.fillStyle = drag.valid ? "rgba(74,157,122,0.35)" : "rgba(196,90,90,0.35)";
        ctx.fillRect(pr.x, pr.y, pr.w, pr.h);
        ctx.strokeStyle = drag.valid ? "#4a9d7a" : "#c45a5a";
        ctx.lineWidth = 2;
        ctx.strokeRect(pr.x + 1, pr.y + 1, pr.w - 2, pr.h - 2);
      }
    }
  }, [view, cell, layout, grids, cargoColors, selected, drag, loadAtNose, panelOf]);

  // ---------- pointer interaction ----------
  const pointerCell = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return view ? hitCell(view, e.clientX - rect.left, e.clientY - rect.top, loadAtNose) : null;
  };

  const evaluate = (d: Drag, hit: { gridId: string; x: number; y: number } | null): Drag => {
    const src = layout.stacks.find((s) => s.id === d.stackId);
    if (!src || !hit) return { ...d, target: null, over: null, valid: false, hit: null };
    const under = stackAt(layout.stacks, hit.gridId, hit.x, hit.y);
    const peelingOne = !!(d.topOnly && hasToppers(src));
    const moving = peelingOne ? [{ size: 1 as BoxSize }] : d.topOnly ? src.boxes.slice(-1) : src.boxes;
    const moveSize = (peelingOne ? 1 : moving[0].size) as BoxSize;
    const dropOnes = peelingOne || (src.size === 1 && moving.every((b) => b.size === 1));
    if (under && under.id !== src.id) {
      if (dropOnes) {
        const cell = { dx: hit.x - under.x, dy: hit.y - under.y };
        return { ...d, hit, target: hit, over: under.id, valid: canPlaceTopper(under, moving.length, cell.dx, cell.dy, grids) };
      }
      return { ...d, hit, target: hit, over: under.id, valid: canStackOn(under, moving, grids) };
    }
    const f = footprint(moveSize, d.rot);
    const offX = Math.min(d.offX, f.w - 1);
    const offY = Math.min(d.offY, f.h - 1);
    const g = grids.find((q) => q.id === hit.gridId)!;
    const target = { gridId: hit.gridId, x: hit.x - offX, y: hit.y - offY };
    const ignore = d.topOnly ? [] : [src.id];
    const tall = peelingOne || d.topOnly ? boxesHeight(moving) : stackHeightCells(src);
    const valid = canPlace(layout.stacks, g, moveSize, target.x, target.y, d.rot, ignore) && tall <= g.height;
    return { ...d, hit, target, over: null, valid };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const hit = pointerCell(e);
    const s = hit ? stackAt(layout.stacks, hit.gridId, hit.x, hit.y) : null;
    setSelected(s ? s.id : null);
    if (!s || e.button !== 0 || !hit) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const fromCell = { dx: hit.x - s.x, dy: hit.y - s.y };
    const onOne = toppersOf(s).some((t) => t.dx === fromCell.dx && t.dy === fromCell.dy && t.boxes.length > 0);
    setDrag({
      stackId: s.id,
      topOnly: e.shiftKey && (hasToppers(s) || s.boxes.length > 1),
      fromCell: e.shiftKey && onOne ? fromCell : undefined,
      rot: s.rot,
      offX: fromCell.dx,
      offY: fromCell.dy,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      target: null,
      over: null,
      valid: false,
      hit,
    });
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const hit = pointerCell(e);
    if (drag) {
      const moved = drag.moved || Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 4;
      if (moved) setDrag(evaluate({ ...drag, moved }, hit));
      return;
    }
    const s = hit ? stackAt(layout.stacks, hit.gridId, hit.x, hit.y) : null;
    if (!hit || !s) return setHover(hit ? "Empty" : "");
    const g = grids.find((q) => q.id === s.gridId)!;
    const extras = allBoxes(s).filter((b) => b.extra).length;
    const ones = toppersOf(s).reduce((n, t) => n + t.boxes.length, 0);
    const at = toppersOf(s).find((t) => t.dx === hit.x - s.x && t.dy === hit.y - s.y);
    const seen: string[] = [];
    const lines: string[] = [];
    for (const b of allBoxes(s)) {
      const k = colorKey(b.missionId, boxCommodity(b));
      if (seen.includes(k)) continue;
      seen.push(k);
      lines.push(labels.get(b.legKey) || `${normalizeCommodity(boxCommodity(b)) || "Cargo"} → ${b.stop}`);
    }
    setHover(
      `${formatComposition(stackComposition(s))} = ${stackScu(s)} SCU · ${stackHeightCells(s)}/${g.height} high` +
        (ones ? ` · ${ones}×1 on top` : "") +
        (at ? ` · this cell: ${at.boxes.length}×1` : "") +
        (extras ? ` · ${extras} extra` : "") +
        `\n${lines.join(" · ")}`
    );
  };

  const finishDrag = (d: Drag) => {
    if (!d.moved) return;
    if (!d.target) return setMsg("Drop it on a grid");
    if (d.over) {
      const dst = layout.stacks.find((s) => s.id === d.over);
      const cell = d.hit && dst ? { dx: d.hit.x - dst.x, dy: d.hit.y - dst.y } : undefined;
      return void commit(mergeStacks(layout, grids, d.stackId, d.over, d.topOnly, cell, d.fromCell));
    }
    if (!d.valid) return setMsg("Doesn't fit there");
    const r = d.topOnly
      ? moveTopBox(layout, grids, d.stackId, d.target.gridId, d.target.x, d.target.y, d.rot, undefined, d.fromCell)
      : moveStack(layout, grids, d.stackId, d.target.gridId, d.target.x, d.target.y, d.rot);
    commit(r);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drag) return;
    const d = evaluate(drag, pointerCell(e));
    setDrag(null);
    finishDrag({ ...d, moved: drag.moved });
  };

  // R rotates (while dragging, or the selected tile); Esc cancels a drag.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.key === "Escape" && drag) setDrag(null);
      if (e.key !== "r" && e.key !== "R") return;
      if (drag) {
        e.preventDefault();
        setDrag((d) => (d ? evaluate({ ...d, rot: !d.rot }, d.hit) : d));
      } else if (selected) {
        e.preventDefault();
        commit(rotateStack(layout, grids, selected));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!selectedShip) return null;

  const onBoardScu = layoutTotal(layout);
  const capacity = selectedShip.scu;
  const warnings = layoutWarnings(layout, inputs);
  const cargoLegend = (() => {
    const missionLabel = (id: string) => {
      const m = missions.find((x) => x.id === id);
      return m ? `${m.pickup} → ${m.dropoff}` : "Mission";
    };
    type Row = { key: string; color: string; missionId: string; missionLabel: string; commodity: string; dests: string[]; scu: number };
    const rows: Row[] = [];
    const index = new Map<string, Row>();
    const add = (b: Box) => {
      const commodity = normalizeCommodity(boxCommodity(b));
      const key = colorKey(b.missionId, commodity);
      let row = index.get(key);
      if (!row) {
        row = { key, color: colorOf(b), missionId: b.missionId, missionLabel: missionLabel(b.missionId), commodity, dests: [], scu: 0 };
        index.set(key, row);
        rows.push(row);
      }
      row.scu += b.size;
      if (b.stop && !row.dests.includes(b.stop)) row.dests.push(b.stop);
    };
    for (const st of layout.stacks) for (const b of allBoxes(st)) add(b);
    const order = missions.map((m) => m.id);
    for (const row of rows) {
      const m = missions.find((x) => x.id === row.missionId);
      const want = row.commodity;
      const fromLegs = (m?.legs || [])
        .filter((leg) => leg.type === "dropoff" && (!want || normalizeCommodity(leg.commodity) === want))
        .map((leg) => leg.location);
      const dests: string[] = [];
      for (const d of [...fromLegs, ...row.dests]) if (d && !dests.includes(d)) dests.push(d);
      row.dests = dests;
    }
    rows.sort((a, b) => {
      const ia = order.indexOf(a.missionId);
      const ib = order.indexOf(b.missionId);
      if (ia !== ib) return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
      return 0;
    });
    return rows;
  })();

  const uniqueCargo = (s: Stack) => {
    const out: { key: string; color: string; title: string }[] = [];
    const seen: string[] = [];
    for (const b of allBoxes(s)) {
      const key = colorKey(b.missionId, boxCommodity(b));
      if (seen.includes(key)) continue;
      seen.push(key);
      const name = normalizeCommodity(boxCommodity(b)) || "Cargo";
      out.push({ key, color: colorOf(b), title: `${name} → ${b.stop}` });
    }
    return out;
  };

  const selGrid = selStack ? grids.find((g) => g.id === selStack.gridId) : null;
  const btn = "px-2 py-0.5 rounded border border-elevated text-accent/70 hover:text-accent hover:border-gold/60 disabled:opacity-30 disabled:hover:text-accent/70";

  return (
    <div className="rounded-lg border border-elevated bg-elevated/40 p-4">
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <h3 className="text-xs font-medium uppercase tracking-wider text-accent/50 truncate">
          Cargo Grid — {selectedShip.name}
        </h3>
        <span className="text-[10px] text-accent/40 whitespace-nowrap tabular-nums">
          {onBoardScu.toLocaleString()} / {capacity.toLocaleString()} SCU
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-[10px]">
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded border border-elevated overflow-hidden" role="group" aria-label="Grid size">
            <button
              type="button"
              onClick={() => setGridFit(true)}
              className={`px-2 py-0.5 ${gridFit ? "bg-gold/80 text-ink" : "text-accent/50 hover:text-accent"}`}
              aria-pressed={gridFit}
            >
              Fit to window
            </button>
            <button
              type="button"
              onClick={() => setGridFit(false)}
              className={`px-2 py-0.5 ${!gridFit ? "bg-gold/80 text-ink" : "text-accent/50 hover:text-accent"}`}
              aria-pressed={!gridFit}
            >
              Actual size
            </button>
          </div>
          <button
            type="button"
            className={btn}
            onClick={() => setGridDoorRight(!doorRight)}
            title="Load at the nose (top) or the tail (bottom). First delivery is packed nearest the door. Ironclad: front ramp at the nose."
          >
            Load at {doorRight ? "nose" : "tail"}
          </button>
          <button
            type="button"
            className={btn}
            disabled={!saved}
            onClick={() => {
              setCargoLayout(runKey, null);
              setSelected(null);
            }}
            title="Forget manual moves, stacks, extras and extractions for this run"
          >
            Reset to auto layout
          </button>
        </div>
        <span className="text-accent/30">nose up · square = 1 SCU cell · drag to move (1s on top come along) · R rotate · Shift-drag a 1 SCU off the top</span>
      </div>

      <div ref={panelRef} className="w-full">
        <div className={gridFit ? "" : "overflow-auto"} style={gridFit ? undefined : { maxHeight }}>
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => setDrag(null)}
            onPointerLeave={() => !drag && setHover("")}
            onContextMenu={(e) => e.preventDefault()}
            title={hover}
            className={`block select-none touch-none ${drag?.moved ? "cursor-grabbing" : "cursor-pointer"}`}
            aria-label={`Cargo grid, ${capacity} SCU, ${onBoardScu} SCU loaded`}
          />
        </div>
      </div>

      {selStack && selGrid && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] rounded border border-gold/30 bg-ink/40 px-2 py-1.5">
          <span className="flex items-center gap-0.5">
            {uniqueCargo(selStack).map((row) => (
              <span key={row.key} className="w-2.5 h-2.5 rounded-sm" style={{ background: row.color }} title={row.title} />
            ))}
          </span>
          <span className="text-accent/80 tabular-nums">
            {formatComposition(stackComposition(selStack))} = {stackScu(selStack)} SCU · {stackHeightCells(selStack)}/{selGrid.height} high · {selGrid.label}
          </span>
          <span className="text-accent/40 truncate max-w-[14rem]">
            {stackStops(selStack).map((st) => labels.get(allBoxes(selStack).find((b) => b.stop === st)!.legKey) || st).join(" · ")}
          </span>
          <span className="flex-1" />
          <span className="inline-flex rounded border border-elevated overflow-hidden" role="group" aria-label="Box size">
            {stackAddableSizes(selStack.size).map((sz) => (
              <button
                key={sz}
                type="button"
                className={`px-1.5 py-0.5 tabular-nums ${pickSize === sz ? "bg-gold/80 text-ink" : "text-accent/60 hover:text-accent"}`}
                aria-pressed={pickSize === sz}
                title={`${sz} SCU box (${boxHeight(sz)} cell${boxHeight(sz) === 1 ? "" : "s"} high)`}
                onClick={() => setPickSize(sz)}
              >
                {sz}
              </button>
            ))}
          </span>
          <button type="button" className={btn} title={`Count an extra ${pickSize} SCU box (spare / extra pickup)`} disabled={!canAddSize(selStack, pickSize, grids)} onClick={() => commit(addExtraBox(layout, grids, selStack.id, pickSize))}>
            + box
          </button>
          <button type="button" className={btn} title={`Remove the topmost ${pickSize} SCU box`} disabled={!allBoxes(selStack).some((b) => b.size === pickSize)} onClick={() => { const r = extractBoxOfSize(layout, selStack.id, pickSize); commit(r, r.removed); }}>
            − box
          </button>
          <button type="button" className={btn} title="Split the top box off into its own tile (1 SCU on top first)" disabled={!hasToppers(selStack) && selStack.boxes.length < 2} onClick={() => commit(takeTopBox(layout, packGrids, selStack.id, true))}>
            Take top box
          </button>
          <button type="button" className={btn} title="Rotate 90° (R)" onClick={() => commit(rotateStack(layout, grids, selStack.id))}>
            Rotate
          </button>
          <span className="inline-flex items-center gap-1">
            <input
              type="number"
              min={1}
              max={allBoxes(selStack).length}
              value={Math.min(extractN, allBoxes(selStack).length)}
              onChange={(e) => setExtractN(Math.max(1, Number(e.target.value) || 1))}
              className="w-10 bg-ink border border-elevated rounded px-1 py-0.5 text-accent/80 tabular-nums"
              aria-label="Boxes to extract"
            />
            <button type="button" className={btn} title="Take boxes off this tile (delivered / unloaded; 1s on top first)" onClick={() => { const r = extractBoxes(layout, selStack.id, Math.min(extractN, allBoxes(selStack).length)); commit(r, r.removed); }}>
              Extract
            </button>
          </span>
        </div>
      )}

      {msg && <p className="mt-2 text-[10px] text-red-400">{msg}</p>}
      {warnings.map((w) => (
        <p key={w} className="mt-1 text-[10px] text-amber-400/90">⚠ {w}</p>
      ))}
      {approximate && (
        <p className="mt-1 text-[10px] text-accent/40">No grid data for this ship yet: one approximate hold, 4 cells high.</p>
      )}
      {cargoLegend.length > 0 && (
        <div className="mt-3 flex flex-col gap-1 text-[10px]">
          {cargoLegend.map((row) => (
            <span key={row.key} className="flex items-center gap-1.5 min-w-0">
              <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: row.color }} />
              <span className="text-accent/70 truncate">
                {row.missionLabel}
                {row.commodity ? ` · ${row.commodity}` : ""}
                {row.dests.length ? ` → ${row.dests.join(", ")}` : ""}
              </span>
              <span className="text-accent/40 tabular-nums shrink-0">{row.scu} SCU</span>
            </span>
          ))}
        </div>
      )}

      {route && onBoardScu === 0 && <p className="text-[10px] text-accent/40 mt-2">Check off pickups to load the grid.</p>}
    </div>
  );
}

// ---------- canvas helpers ----------


function cellPixels(p: PanelPos, c: number, lx: number, ly: number, w: number, h: number, loadAtNose: boolean) {
  const r = localRectToView(p.placement, p.grid, lx, ly, w, h, loadAtNose);
  return {
    x: p.x + (r.vx - p.placement.sx) * c,
    y: p.y + (r.vy - p.placement.sy) * c,
    w: r.vw * c,
    h: r.vh * c,
  };
}

function drawOutline(ctx: CanvasRenderingContext2D, view: ShipView) {
  const pts = view.outline;
  if (pts.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.fillStyle = "rgba(212,168,75,0.04)";
  ctx.fill();
  ctx.strokeStyle = "rgba(212,168,75,0.28)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // Ramp notch at the nose (top of the outline)
  const tip = pts.reduce((a, b) => (b.y < a.y ? b : a), pts[0]);
  ctx.fillStyle = "rgba(212,168,75,0.45)";
  ctx.fillRect(tip.x - 10, tip.y - 2, 20, 3);
  ctx.font = "9px ui-sans-serif, system-ui, sans-serif";
  ctx.fillStyle = "rgba(230,224,210,0.45)";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.fillText("NOSE", tip.x, tip.y - 5);
  const tailY = Math.max(...pts.map((p) => p.y));
  const midX = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  ctx.textBaseline = "top";
  ctx.fillText("TAIL", midX, tailY + 4);
  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
}

function drawPanel(ctx: CanvasRenderingContext2D, p: PanelPos, c: number, used: number, loadAtNose: boolean) {
  const w = p.dw * c;
  const h = p.dh * c;
  ctx.fillStyle = EMPTY;
  ctx.fillRect(p.x, p.y, w, h);
  if (c >= 6) {
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < p.dw; i++) {
      ctx.moveTo(p.x + i * c + 0.5, p.y);
      ctx.lineTo(p.x + i * c + 0.5, p.y + h);
    }
    for (let j = 1; j < p.dh; j++) {
      ctx.moveTo(p.x, p.y + j * c + 0.5);
      ctx.lineTo(p.x + w, p.y + j * c + 0.5);
    }
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(212,168,75,0.18)";
  ctx.lineWidth = 1;
  ctx.strokeRect(p.x + 0.5, p.y + 0.5, w - 1, h - 1);
  // Door edge of this grid (toward the nose or the tail)
  ctx.fillStyle = hexA(GOLD, 0.55);
  if (loadAtNose) ctx.fillRect(p.x + w * 0.15, p.y - 2, w * 0.7, 2);
  else ctx.fillRect(p.x + w * 0.15, p.y + h, w * 0.7, 2);
  if (c >= 8) {
    ctx.font = "9px ui-sans-serif, system-ui, sans-serif";
    ctx.textBaseline = "alphabetic";
    const variants = [`${used}/${p.grid.scu}`, `${used}`];
    const text = variants.find((v) => ctx.measureText(v).width <= w - 2) || "";
    if (text) {
      ctx.fillStyle = used > 0 ? "rgba(230,224,210,0.55)" : "rgba(230,224,210,0.28)";
      ctx.fillText(text, p.x + 2, p.y + 10);
    }
  }
}

function drawStack(
  ctx: CanvasRenderingContext2D,
  p: PanelPos,
  s: Stack,
  c: number,
  colorOf: (b: Box) => string,
  loadAtNose: boolean,
  o: { selected: boolean; dim?: boolean; mergeTarget: boolean }
) {
  const f = footprint(s.size, s.rot);
  const inset = c >= 8 ? 1.5 : 0.5;
  const r = cellPixels(p, c, s.x, s.y, f.w, f.h, loadAtNose);
  const x = r.x + inset;
  const y = r.y + inset;
  const w = r.w - inset * 2;
  const h = r.h - inset * 2;
  const used = stackHeightCells(s);
  const frac = Math.min(1, used / p.grid.height);

  ctx.globalAlpha = o.dim ? 0.35 : 1;
  const colorKeys = new Set(allBoxes(s).map((b) => colorOf(b)));
  if (colorKeys.size <= 1) {
    ctx.fillStyle = (s.boxes[0] && colorOf(s.boxes[0])) || COLORS[0];
    ctx.fillRect(x, y, w, h);
  } else {
    let yCursor = y + h;
    const baseH = s.boxes.reduce((n, b) => n + boxHeight(b.size), 0) || used;
    for (const b of s.boxes) {
      const bh = (boxHeight(b.size) / baseH) * h;
      yCursor -= bh;
      ctx.fillStyle = colorOf(b) || COLORS[0];
      ctx.fillRect(x, yCursor, w, bh + 0.5);
    }
  }
  ctx.fillStyle = `rgba(0,0,0,${0.5 * frac})`;
  ctx.fillRect(x, y, w, h);
  if (c >= 6) {
    const bw = Math.max(2, Math.min(4, c * 0.18));
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(x + 1, y + 1, bw, h - 2);
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    const bh = (h - 2) * frac;
    ctx.fillRect(x + 1, y + 1 + (h - 2 - bh), bw, bh);
  }
  if (allBoxes(s).some((b) => b.extra)) {
    ctx.setLineDash([3, 2]);
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.setLineDash([]);
  }
  if (o.selected || o.mergeTarget) {
    ctx.strokeStyle = o.mergeTarget ? "#7fe0b0" : GOLD;
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
  }
  const font = (px: number) => `600 ${px}px ui-sans-serif, system-ui, sans-serif`;
  const text = (t: string, cx: number, cy: number) => {
    ctx.fillStyle = "rgba(0,0,0,0.5)";
    ctx.fillText(t, cx + 0.5, cy + 1);
    ctx.fillStyle = "#fff";
    ctx.fillText(t, cx, cy);
  };
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const cx = x + w / 2 + (c >= 6 ? 1.5 : 0);
  const room = w - (c >= 6 ? 6 : 2);
  const total = String(stackScu(s));
  const variants = stackLabelVariants(s).filter((v) => v !== total);
  let done = false;
  for (let fs = Math.floor(Math.min(h * 0.5, c * 0.9, 16)); fs >= 6 && !done; fs--) {
    ctx.font = font(fs);
    const label = variants.find((v) => ctx.measureText(v).width <= room);
    if (label) {
      text(label, cx, y + h / 2);
      done = true;
    }
  }
  if (!done && s.boxes.length > 1) {
    const groups = stackComposition(s);
    const lines =
      groups.length === 1
        ? [`${groups[0].size}`, `×${groups[0].count}`]
        : [formatComposition(groups.slice(0, -1)).replace(/ /g, ""), `+${formatComposition([groups[groups.length - 1]]).replace(/ /g, "")}`];
    for (let fs = Math.floor(Math.min(h * 0.4, c * 0.8, 14)); fs >= 6 && !done; fs--) {
      ctx.font = font(fs);
      if (Math.max(ctx.measureText(lines[0]).width, ctx.measureText(lines[1]).width) <= room && fs * 2 <= h - 2) {
        text(lines[0], cx, y + h / 2 - fs * 0.5);
        ctx.font = font(Math.max(6, fs - 1));
        text(lines[1], cx, y + h / 2 + fs * 0.55);
        done = true;
      }
    }
  }
  if (!done) {
    for (let fs = Math.floor(Math.min(h * 0.55, c * 0.95, 18)); fs >= 6; fs--) {
      ctx.font = font(fs);
      const t = s.boxes.length === 1 ? `${s.boxes[0].size}` : total;
      if (ctx.measureText(t).width <= room) {
        text(t, cx, y + h / 2);
        break;
      }
    }
  }
  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";

  for (const t of toppersOf(s)) {
    if (!t.boxes.length) continue;
    const pr = cellPixels(p, c, s.x + t.dx, s.y + t.dy, 1, 1, loadAtNose);
    const pad = Math.max(1.5, c * 0.12);
    const side = Math.max(6, Math.min(pr.w, pr.h) - pad * 2);
    const ox = pr.x + (pr.w - side) / 2;
    const oy = pr.y + (pr.h - side) / 2;
    const top = t.boxes[t.boxes.length - 1];
    ctx.globalAlpha = o.dim ? 0.35 : 1;
    ctx.fillStyle = colorOf(top) || COLORS[0];
    ctx.fillRect(ox, oy, side, side);
    ctx.fillStyle = `rgba(0,0,0,${0.2 + 0.15 * Math.min(3, t.boxes.length - 1)})`;
    ctx.fillRect(ox, oy, side, side);
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = 1;
    ctx.strokeRect(ox + 0.5, oy + 0.5, side - 1, side - 1);
    const mark = t.boxes.length > 1 ? `1×${t.boxes.length}` : "1";
    let fs = Math.floor(Math.min(side * 0.7, 12));
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    while (fs >= 5) {
      ctx.font = `700 ${fs}px ui-sans-serif, system-ui, sans-serif`;
      if (ctx.measureText(mark).width <= side - 2) break;
      fs -= 1;
    }
    if (fs >= 5) {
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.fillText(mark, ox + side / 2 + 0.5, oy + side / 2 + 1);
      ctx.fillStyle = "#fff";
      ctx.fillText(mark, ox + side / 2, oy + side / 2);
    }
    ctx.textAlign = "start";
    ctx.textBaseline = "alphabetic";
  }
  ctx.globalAlpha = 1;
}
