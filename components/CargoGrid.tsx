"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useHaulerStore } from "@/lib/store";
import { planRoute } from "@/lib/optimizer";
import { buildPackingOrder } from "@/lib/packing";
import { boxBreakdown } from "@/lib/containers";
import {
  addExtraBox,
  autoPack,
  boxHeight,
  boxesHeight,
  canAddSize,
  canPlace,
  canStackOn,
  extractBoxOfSize,
  extractBoxes,
  footprint,
  formatComposition,
  gridTotals,
  layoutTotal,
  layoutWarnings,
  mergeStacks,
  migrateSavedLayout,
  moveStack,
  moveTopBox,
  reconcile,
  rotateStack,
  shipGrids,
  sizesOfFootprint,
  stackAt,
  stackComposition,
  stackHeightCells,
  stackLabelVariants,
  stackScu,
  stackStops,
  stopTotals,
  takeTopBox,
  type Box,
  type BoxSize,
  type Grid,
  type Layout,
  type PackInput,
  type Result,
  type Stack,
} from "@/lib/cargoLayout";
import { fitCell, flowPanels, hitCell, LABEL_H, type PanelPos } from "@/lib/gridView";

const COLORS = ["#4a9d7a", "#d4a84b", "#5b8fc7", "#c47a7a", "#8b7ab8", "#6ab09a"];
const EMPTY = "#12161c";
const LINE = "#1c222b";
const GOLD = "#d4a84b";
const ACTUAL_CELL = 14;

// Width of the panel (re-measured on resize) and a height budget based on the window.
function usePanelSize() {
  // Callback ref: the panel only exists once a ship is selected, so re-attach when it appears.
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [viewportH, setViewportH] = useState(800);

  useEffect(() => {
    if (!el) return;
    const measure = () => setWidth(Math.floor(el.clientWidth));
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    const onWin = () => {
      setViewportH(window.innerHeight);
      measure();
    };
    onWin();
    window.addEventListener("resize", onWin);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", onWin);
    };
  }, [el]);

  const maxHeight = Math.round(Math.min(900, Math.max(180, viewportH * 0.6)));
  return { ref: setEl, width, maxHeight };
}

type Drag = {
  stackId: string;
  topOnly: boolean; // Shift held: move only the top box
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
    const legs = packing
      .map((p) => ({ ...p, legKey: `${p.missionId}:pickup:${p.location}` }))
      .filter((p) => completedStops.includes(p.legKey))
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

    for (const l of legs) {
      if (l.onBoard <= 0) continue;
      const m = missions.find((x) => x.id === l.missionId);
      const stop = dropOf.get(l.missionId) || m?.dropoff || "Delivery";
      inputs.push({
        legKey: l.legKey,
        missionId: l.missionId,
        stop,
        deliverOrder: l.deliverOrder,
        boxes: boxBreakdown(l.onBoard, l.containerSize),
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

  const layout: Layout = useMemo(
    () => (saved ? reconcile(saved.stacks, inputs, grids, saved.removed, doorRight) : autoPack(inputs, grids, doorRight)),
    [saved, inputs, grids, doorRight]
  );

  const stopColor = useMemo(() => {
    const map = new Map<string, string>();
    const stops = [...stopOrder];
    for (const s of layout.stacks) for (const b of s.boxes) if (!stops.includes(b.stop)) stops.push(b.stop);
    stops.forEach((s, i) => map.set(s, COLORS[i % COLORS.length]));
    return map;
  }, [stopOrder, layout]);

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
    () => (grids.length === 0 || width <= 0 ? 0 : gridFit ? fitCell(grids, usable, maxHeight) : ACTUAL_CELL),
    [grids, usable, maxHeight, gridFit, width]
  );
  const flow = useMemo(() => (cell ? flowPanels(grids, cell, usable) : null), [grids, cell, usable]);
  const panelOf = useCallback((gridId: string) => flow?.panels.find((p) => p.grid.id === gridId), [flow]);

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
    if (!canvas || !flow || !cell) return;
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    canvas.width = Math.ceil(flow.width * dpr);
    canvas.height = Math.ceil(flow.height * dpr);
    canvas.style.width = `${flow.width}px`;
    canvas.style.height = `${flow.height}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, flow.width, flow.height);
    const totals = gridTotals(layout, grids);

    for (const p of flow.panels) drawPanel(ctx, p, cell, totals.get(p.grid.id) || 0, doorRight);

    for (const s of layout.stacks) {
      const p = panelOf(s.gridId);
      if (!p) continue;
      const dragging = drag?.moved && drag.stackId === s.id;
      drawStack(ctx, p, s, cell, stopColor, {
        selected: s.id === selected,
        dim: dragging && !drag.topOnly,
        mergeTarget: !!drag?.moved && drag.over === s.id && drag.valid,
      });
    }

    // Drag ghost
    if (drag?.moved && drag.target && !drag.over) {
      const src = layout.stacks.find((s) => s.id === drag.stackId);
      const p = panelOf(drag.target.gridId);
      if (src && p) {
        const f = footprint(src.size, drag.rot);
        const x = p.x + drag.target.x * cell;
        const y = p.y + drag.target.y * cell;
        ctx.fillStyle = drag.valid ? "rgba(74,157,122,0.35)" : "rgba(196,90,90,0.35)";
        ctx.fillRect(x, y, f.w * cell, f.h * cell);
        ctx.strokeStyle = drag.valid ? "#4a9d7a" : "#c45a5a";
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, f.w * cell - 2, f.h * cell - 2);
      }
    }
  }, [flow, cell, layout, grids, stopColor, selected, drag, doorRight, panelOf]);

  // ---------- pointer interaction ----------
  const pointerCell = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return flow ? hitCell(flow.panels, cell, e.clientX - rect.left, e.clientY - rect.top) : null;
  };

  const evaluate = (d: Drag, hit: { gridId: string; x: number; y: number } | null): Drag => {
    const src = layout.stacks.find((s) => s.id === d.stackId);
    if (!src || !hit) return { ...d, target: null, over: null, valid: false, hit: null };
    const under = stackAt(layout.stacks, hit.gridId, hit.x, hit.y);
    const moving = d.topOnly ? src.boxes.slice(-1) : src.boxes;
    const moveSize = moving[0].size;
    if (under && under.id !== src.id) {
      return { ...d, hit, target: hit, over: under.id, valid: canStackOn(under, moving, grids) };
    }
    const f = footprint(moveSize, d.rot);
    const offX = Math.min(d.offX, f.w - 1);
    const offY = Math.min(d.offY, f.h - 1);
    const g = grids.find((q) => q.id === hit.gridId)!;
    const target = { gridId: hit.gridId, x: hit.x - offX, y: hit.y - offY };
    const ignore = d.topOnly ? [] : [src.id];
    const valid = canPlace(layout.stacks, g, moveSize, target.x, target.y, d.rot, ignore) && boxesHeight(moving) <= g.height;
    return { ...d, hit, target, over: null, valid };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const hit = pointerCell(e);
    const s = hit ? stackAt(layout.stacks, hit.gridId, hit.x, hit.y) : null;
    setSelected(s ? s.id : null);
    if (!s || e.button !== 0 || !hit) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({
      stackId: s.id,
      topOnly: e.shiftKey && s.boxes.length > 1,
      rot: s.rot,
      offX: hit.x - s.x,
      offY: hit.y - s.y,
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
    if (!s) return setHover(hit ? "Empty" : "");
    const g = grids.find((q) => q.id === s.gridId)!;
    const extras = s.boxes.filter((b) => b.extra).length;
    const stops = stackStops(s);
    setHover(
      `${formatComposition(stackComposition(s))} = ${stackScu(s)} SCU · ${stackHeightCells(s)}/${g.height} high` +
        (extras ? ` · ${extras} extra` : "") +
        `\n${stops.map((st) => labels.get(s.boxes.find((b) => b.stop === st)!.legKey) || st).join(" · ")}`
    );
  };

  const finishDrag = (d: Drag) => {
    if (!d.moved) return;
    if (!d.target) return setMsg("Drop it on a grid");
    if (d.over) return void commit(mergeStacks(layout, grids, d.stackId, d.over, d.topOnly));
    if (!d.valid) return setMsg("Doesn't fit there");
    const r = d.topOnly
      ? moveTopBox(layout, grids, d.stackId, d.target.gridId, d.target.x, d.target.y, d.rot)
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
  const perStop = stopTotals(layout);
  const selGrid = selStack ? grids.find((g) => g.id === selStack.gridId) : null;
  const btn = "px-2 py-0.5 rounded border border-elevated text-accent/70 hover:text-accent hover:border-gold/60 disabled:opacity-30 disabled:hover:text-accent/70";

  return (
    <div className="rounded-lg border border-elevated bg-elevated/40 p-4 mt-4">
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
            title="Which edge of each grid the door / ramp is on. First delivery is packed nearest the door. Ironclad: front ramp assumed."
          >
            Door {doorRight ? "→" : "←"}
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
        <span className="text-accent/30">square = 1 SCU cell · drag to move · R rotate · Shift-drag top box</span>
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
            {stackStops(selStack).map((st) => (
              <span key={st} className="w-2.5 h-2.5 rounded-sm" style={{ background: stopColor.get(st) }} title={st} />
            ))}
          </span>
          <span className="text-accent/80 tabular-nums">
            {formatComposition(stackComposition(selStack))} = {stackScu(selStack)} SCU · {stackHeightCells(selStack)}/{selGrid.height} high · {selGrid.label}
          </span>
          <span className="text-accent/40 truncate max-w-[14rem]">
            {stackStops(selStack).map((st) => labels.get(selStack.boxes.find((b) => b.stop === st)!.legKey) || st).join(" · ")}
          </span>
          <span className="flex-1" />
          <span className="inline-flex rounded border border-elevated overflow-hidden" role="group" aria-label="Box size">
            {sizesOfFootprint(selStack.size).map((sz) => (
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
          <button type="button" className={btn} title={`Remove the topmost ${pickSize} SCU box`} disabled={!selStack.boxes.some((b) => b.size === pickSize)} onClick={() => { const r = extractBoxOfSize(layout, selStack.id, pickSize); commit(r, r.removed); }}>
            − box
          </button>
          <button type="button" className={btn} title="Split the top box off into its own tile" disabled={selStack.boxes.length < 2} onClick={() => commit(takeTopBox(layout, grids, selStack.id, doorRight))}>
            Take top box
          </button>
          <button type="button" className={btn} title="Rotate 90° (R)" onClick={() => commit(rotateStack(layout, grids, selStack.id))}>
            Rotate
          </button>
          <span className="inline-flex items-center gap-1">
            <input
              type="number"
              min={1}
              max={selStack.boxes.length}
              value={Math.min(extractN, selStack.boxes.length)}
              onChange={(e) => setExtractN(Math.max(1, Number(e.target.value) || 1))}
              className="w-10 bg-ink border border-elevated rounded px-1 py-0.5 text-accent/80 tabular-nums"
              aria-label="Boxes to extract"
            />
            <button type="button" className={btn} title="Take boxes off this tile (delivered / unloaded)" onClick={() => { const r = extractBoxes(layout, selStack.id, Math.min(extractN, selStack.boxes.length)); commit(r, r.removed); }}>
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

      {perStop.size > 0 && (
        <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[10px]">
          {Array.from(perStop.entries()).map(([stop, scu]) => (
            <span key={stop} className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm" style={{ background: stopColor.get(stop) }} />
              <span className="text-accent/70">→ {stop.slice(0, 24)}</span>
              <span className="text-accent/40 tabular-nums">{scu} SCU</span>
            </span>
          ))}
        </div>
      )}

      {route && onBoardScu === 0 && <p className="text-[10px] text-accent/40 mt-2">Check off pickups to load the grid.</p>}
    </div>
  );
}

// ---------- canvas helpers ----------

function drawPanel(ctx: CanvasRenderingContext2D, p: PanelPos, c: number, used: number, doorRight: boolean) {
  const g = p.grid;
  const w = g.cols * c;
  const h = g.rows * c;
  ctx.fillStyle = EMPTY;
  ctx.fillRect(p.x, p.y, w, h);
  if (c >= 6) {
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < g.cols; i++) {
      ctx.moveTo(p.x + i * c + 0.5, p.y);
      ctx.lineTo(p.x + i * c + 0.5, p.y + h);
    }
    for (let j = 1; j < g.rows; j++) {
      ctx.moveTo(p.x, p.y + j * c + 0.5);
      ctx.lineTo(p.x + w, p.y + j * c + 0.5);
    }
    ctx.stroke();
  }
  // Door marker on the door edge
  ctx.fillStyle = hexA(GOLD, 0.6);
  const dh = Math.min(h, Math.max(8, h * 0.4));
  ctx.fillRect(doorRight ? p.x + w + 1 : p.x - 4, p.y + (h - dh) / 2, 3, dh);
  // Caption: the longest variant that fits
  ctx.font = "10px ui-sans-serif, system-ui, sans-serif";
  ctx.textBaseline = "alphabetic";
  const variants = [
    `${g.label} · ${g.cols}×${g.rows} · ${g.height} high · ${used}/${g.scu} SCU`,
    `${g.label} · ${used}/${g.scu} SCU`,
    `${used}/${g.scu}`,
    `${used}`,
  ];
  const text = variants.find((v) => ctx.measureText(v).width <= w + 6) || "";
  ctx.fillStyle = used > 0 ? "rgba(230,224,210,0.7)" : "rgba(230,224,210,0.35)";
  ctx.fillText(text, p.x, p.y - 4);
  void LABEL_H;
}

function drawStack(
  ctx: CanvasRenderingContext2D,
  p: PanelPos,
  s: Stack,
  c: number,
  colors: Map<string, string>,
  o: { selected: boolean; dim?: boolean; mergeTarget: boolean }
) {
  const f = footprint(s.size, s.rot);
  const inset = c >= 8 ? 1.5 : 0.5;
  const x = p.x + s.x * c + inset;
  const y = p.y + s.y * c + inset;
  const w = f.w * c - inset * 2;
  const h = f.h * c - inset * 2;
  const used = stackHeightCells(s);
  const frac = Math.min(1, used / p.grid.height);

  ctx.globalAlpha = o.dim ? 0.35 : 1;
  const stops = stackStops(s);
  if (stops.length <= 1) {
    ctx.fillStyle = colors.get(s.boxes[0]?.stop) || COLORS[0];
    ctx.fillRect(x, y, w, h);
  } else {
    // Mixed delivery stops: horizontal stripes, bottom to top, sized by box height.
    let yCursor = y + h;
    for (const b of s.boxes) {
      const bh = (boxHeight(b.size) / used) * h;
      yCursor -= bh;
      ctx.fillStyle = colors.get(b.stop) || COLORS[0];
      ctx.fillRect(x, yCursor, w, bh + 0.5);
    }
  }
  // Darker the taller the stack
  ctx.fillStyle = `rgba(0,0,0,${0.5 * frac})`;
  ctx.fillRect(x, y, w, h);
  // Height bar uses the sum of box heights
  if (c >= 6) {
    const bw = Math.max(2, Math.min(4, c * 0.18));
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(x + 1, y + 1, bw, h - 2);
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    const bh = (h - 2) * frac;
    ctx.fillRect(x + 1, y + 1 + (h - 2 - bh), bw, bh);
  }
  if (s.boxes.some((b) => b.extra)) {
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
  // Label: composition ("8×2 + 4") preferred over total-only; compact / two-line on narrow tiles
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
  ctx.globalAlpha = 1;
}
