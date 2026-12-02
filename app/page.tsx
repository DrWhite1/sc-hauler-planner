"use client";

import { useState, useEffect, useMemo } from "react";
import { ShipSelector } from "@/components/ShipSelector";
import { LocationSelector } from "@/components/LocationSelector";
import { MissionProgress } from "@/components/MissionProgress";
import { MissionForm } from "@/components/MissionForm";
import { MissionOCR } from "@/components/MissionOCR";
import { RouteView } from "@/components/RouteView";
import { RouteMap } from "@/components/RouteMap";
import { PackingView } from "@/components/PackingView";
import { CargoGrid } from "@/components/CargoGrid";
import { VoicePanel } from "@/components/VoicePanel";
import { useHaulerStore, type Mission } from "@/lib/store";
import { planRoute } from "@/lib/optimizer";
import { STANDARD_CONTAINERS } from "@/lib/containers";
import { LocationSelect } from "@/components/LocationSelect";
import { NyxGatewayFixToggle } from "@/components/NyxGatewayFixToggle";
import { setLegLocation, summarizeLegs, stopsWithoutPlace } from "@/lib/missionEdit";

function remainingMinutes(m: Mission): number | null {
  if (!m.availableMinutes || !m.addedAt) return null;
  const elapsed = (Date.now() - m.addedAt) / 60000;
  return Math.max(0, Math.round(m.availableMinutes - elapsed));
}

export default function Home() {
  const { missions, selectedShip, currentLocation, clearMissions, updateMission, removeMission, completedStops } = useHaulerStore();
  const [editing, setEditing] = useState<Mission | null>(null);
  const [, setTick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 30000);
    return () => clearInterval(id);
  }, []);

  const saveEdit = () => {
    if (!editing) return;
    const legs = editing.legs;
    // With legs, the route uses leg SCU: keep the mission total in step with the pickups.
    const scu = legs && legs.length > 0
      ? legs.filter((l) => l.type === "pickup").reduce((sum, l) => sum + l.scu, 0) || editing.scu
      : editing.scu;
    updateMission(editing.id, summarizeLegs({ ...editing, scu }));
    setEditing(null);
  };

  const setLegScu = (index: number, value: string) => {
    if (!editing?.legs) return;
    const n = Math.max(0, Math.floor(Number(value) || 0));
    setEditing({ ...editing, legs: editing.legs.map((l, i) => (i === index ? { ...l, scu: n } : l)) });
  };

  const legTotals = (m: Mission) => {
    const sum = (t: "pickup" | "dropoff") => (m.legs ?? []).filter((l) => l.type === t).reduce((a, l) => a + l.scu, 0);
    return { pickup: sum("pickup"), dropoff: sum("dropoff") };
  };

  const containerTooBig = (m: Mission) =>
    selectedShip && m.maxContainerSize && m.maxContainerSize > selectedShip.maxContainer;

  const progress = useMemo(() => {
    if (!selectedShip || missions.length === 0) return { done: 0, total: 0 };
    const route = planRoute(missions, selectedShip, currentLocation);
    const total = route.stops.length;
    const done = route.stops.filter((s) =>
      completedStops.includes(`${s.missionId}:${s.type}:${s.location}`)
    ).length;
    return { done, total };
  }, [missions, selectedShip, currentLocation, completedStops]);

  const pct = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <main className="container mx-auto px-4 py-6 max-w-7xl">
      <header className="mb-5 grid grid-cols-[1fr_auto_1fr] items-end gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gold">SC Hauler Planner</h1>
          <p className="text-xs text-accent/40 mt-0.5">Stack contracts · optimize routes · maximize aUEC/hour</p>
        </div>
        <div className="justify-self-center self-center">
          <NyxGatewayFixToggle />
        </div>
        <div className="justify-self-end">
          {progress.total > 0 && (
            <div className="w-48">
              <div className="flex justify-between text-[10px] text-accent/40 mb-1">
                <span>Run</span>
                <span>{progress.done}/{progress.total} · {pct}%</span>
              </div>
              <div className="h-1 rounded-full bg-ink overflow-hidden">
                <div className="h-full bg-gradient-to-r from-sage to-gold transition-all duration-300" style={{ width: `${pct}%` }} />
              </div>
            </div>
          )}
        </div>
      </header>

      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-3 space-y-3">
          <ShipSelector />
          <LocationSelector />
          <PackingView />
          <VoicePanel />
          <details className="panel">
            <summary className="px-4 py-2.5 text-xs uppercase tracking-wider text-accent/50 cursor-pointer">
              Add / OCR
            </summary>
            <div className="px-3 pb-3 space-y-3">
              <MissionOCR />
              <MissionForm />
            </div>
          </details>
        </div>

        <div className="lg:col-span-9 space-y-3">
          <div className="panel p-3">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-xs font-medium uppercase tracking-wider text-accent/50">
                Missions ({missions.length})
              </h2>
              {missions.length > 0 && (
                <button onClick={clearMissions} className="text-[10px] text-red-400/70 hover:text-red-300">
                  Clear
                </button>
              )}
            </div>
            {missions.length === 0 ? (
              <p className="text-accent/35 text-xs py-1">Add missions to plan a route.</p>
            ) : (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {missions.map((m) => {
                  const left = remainingMinutes(m);
                  const tooBig = containerTooBig(m);
                  return (
                    <button
                      key={m.id}
                      onClick={() => setEditing(m)}
                      className="flex-shrink-0 w-56 text-left rounded-lg border border-elevated/60 bg-ink/50 hover:bg-ink/80 px-3 py-2 transition"
                    >
                      <div className="text-xs truncate">{m.pickup} → {m.dropoff}</div>
                      <div className="flex justify-between mt-1">
                        <span className="text-gold text-xs font-medium">{m.reward.toLocaleString()}</span>
                        <span className="text-[10px] text-accent/40">
                          {m.scu} SCU · {m.maxContainerSize ? `max ${m.maxContainerSize}` : "max ?"}
                        </span>
                      </div>
                      {(left !== null || tooBig) && (
                        <div className="text-[9px] mt-1 text-accent/40">
                          {left !== null && (left === 0 ? "Expired" : `${left} min`)}
                          {tooBig && " · too big"}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid gap-3 lg:grid-cols-5">
          {editing && (
            <div className="lg:col-span-3 panel p-3 text-sm border-gold/30">
              <h3 className="font-medium mb-2 text-gold text-xs">Edit</h3>
              {/* With stops (legs), the places are chosen per stop below; pickup/dropoff are their summary. */}
              {!(editing.legs && editing.legs.length > 0) && (
                <div className="grid grid-cols-2 gap-2 mb-2">
                  <label className="text-[10px] text-accent/50">
                    Pickup
                    <LocationSelect value={editing.pickup} onChange={(v) => setEditing({ ...editing, pickup: v })} ariaLabel="Pickup place" className="mt-0.5 w-full" />
                  </label>
                  <label className="text-[10px] text-accent/50">
                    Drop-off
                    <LocationSelect value={editing.dropoff} onChange={(v) => setEditing({ ...editing, dropoff: v })} ariaLabel="Drop-off place" className="mt-0.5 w-full" />
                  </label>
                </div>
              )}
              <div className="grid grid-cols-3 gap-2 mb-2">
                <label className="text-[10px] text-accent/50">
                  Reward (aUEC)
                  <input type="number" value={editing.reward} onChange={(e) => setEditing({ ...editing, reward: Number(e.target.value) || 0 })} className="mt-0.5 w-full rounded bg-ink border border-elevated px-2 py-1 text-xs text-accent" />
                </label>
                <label className="text-[10px] text-accent/50">
                  SCU
                  <input
                    type="number"
                    value={editing.scu}
                    onChange={(e) => setEditing({ ...editing, scu: Number(e.target.value) || 0 })}
                    disabled={!!editing.legs && editing.legs.length > 0}
                    title={editing.legs && editing.legs.length > 0 ? "Multi-leg mission: SCU comes from the legs" : undefined}
                    className="mt-0.5 w-full rounded bg-ink border border-elevated px-2 py-1 text-xs text-accent disabled:opacity-50"
                  />
                </label>
                <label className="text-[10px] text-accent/50">
                  Max container
                  <select
                    value={editing.maxContainerSize ?? ""}
                    onChange={(e) => setEditing({ ...editing, maxContainerSize: e.target.value ? Number(e.target.value) : undefined })}
                    className="mt-0.5 w-full rounded bg-ink border border-elevated px-2 py-1 text-xs text-accent"
                  >
                    <option value="">Unknown (ship max)</option>
                    {STANDARD_CONTAINERS.map((s) => (
                      <option key={s} value={s}>{s} SCU</option>
                    ))}
                  </select>
                </label>
              </div>
              {editing.legs && editing.legs.length > 0 && (
                <div className="mb-2 space-y-1">
                  <div className="text-[10px] text-accent/50">Place and SCU per stop (fix a misread)</div>
                  {editing.legs.map((l, i) => (
                    <div key={i} className="flex items-center gap-2 text-xs">
                      <span className={`w-14 ${l.type === "pickup" ? "text-sage" : "text-gold/80"}`}>
                        {l.type === "pickup" ? "Pickup" : "Deliver"}
                      </span>
                      {l.commodity && <span className="w-16 truncate text-accent/50" title={l.commodity}>{l.commodity}</span>}
                      <LocationSelect
                        value={l.location}
                        onChange={(v) => setEditing(setLegLocation(editing, i, v))}
                        ariaLabel={`Place ${l.type === "pickup" ? "pickup" : "delivery"} ${i + 1}`}
                        className="flex-1 min-w-0"
                      />
                      {l.autoFixed && (
                        <span
                          className="shrink-0 rounded px-1 py-0.5 text-[9px] uppercase tracking-wide text-gold/90 bg-gold/10 border border-gold/30"
                          title="Filled in by the Nyx Gateway fix. Change the place if it is wrong."
                        >
                          auto-fixed
                        </span>
                      )}
                      <input
                        type="number"
                        min={0}
                        value={l.scu}
                        onChange={(e) => setLegScu(i, e.target.value)}
                        className="w-16 rounded bg-ink border border-elevated px-2 py-1 text-xs text-right"
                        aria-label={`SCU ${l.type} ${l.location}`}
                      />
                    </div>
                  ))}
                  {stopsWithoutPlace(editing).length > 0 && (
                    <div className="text-[10px] text-red-400">
                      {stopsWithoutPlace(editing).length} stop(s) have no place yet. Choose it from the list; until then the route counts it as an unknown place.
                    </div>
                  )}
                  {legTotals(editing).pickup !== legTotals(editing).dropoff && (
                    <div className="text-[10px] text-red-400">
                      Pickups total {legTotals(editing).pickup} SCU but deliveries total {legTotals(editing).dropoff}. Fix both sides so the route stays valid.
                    </div>
                  )}
                </div>
              )}
              <div className="flex gap-2">
                <button onClick={saveEdit} className="rounded bg-gold text-ink px-2 py-1 text-xs font-medium">Save</button>
                <button onClick={() => setEditing(null)} className="rounded border border-elevated px-2 py-1 text-xs">Cancel</button>
                <button onClick={() => { removeMission(editing.id); setEditing(null); }} className="rounded text-red-400 border border-red-400/30 px-2 py-1 text-xs ml-auto">Delete</button>
              </div>
            </div>
          )}

            <div className={editing ? "lg:col-span-2 min-w-0" : "lg:col-span-2 lg:col-start-4 min-w-0"}>
              <MissionProgress />
            </div>
          </div>

          <div className="grid gap-3 lg:grid-cols-5">
            <div className="lg:col-span-3 space-y-3">
              <RouteView />
              <RouteMap />
            </div>
            <div className="lg:col-span-2 min-w-0">
              <CargoGrid />
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}