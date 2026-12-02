// Workaround for a Star Citizen 4.x contract-UI bug: Nyx Gateway in Pyro is often
// missing or shown as a generic "location" / as a duplicate of another stop.
// Applied after a normal OCR parse, and only when the user turns the setting on.

import { systemOf } from "./locations";
import type { Collection, Delivery, Leg, ParsedContract } from "./parseContract";

export const NYX_GATEWAY_PYRO = "Nyx Gateway (Pyro)";

export function isPlaceholderLocation(name: string): boolean {
  const n = name
    .toLowerCase()
    .replace(/[\u2018\u2019\u02BC`]/g, "'")
    .replace(/[[\](){}<>]/g, " ")
    .replace(/^[•©·x×*+\-–—]+\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
  return n === "" || n === "location" || n === "the location";
}

// True when every known, non-placeholder stop is in Pyro (no Stanton/Nyx mix).
export function isPyroContract(locations: string[]): boolean {
  const systems = new Set<string>();
  for (const n of locations) {
    if (!n || isPlaceholderLocation(n)) continue;
    const s = systemOf(n);
    if (s) systems.add(s);
  }
  return systems.size === 1 && systems.has("Pyro");
}

function placesOf(collects: Collection[], delivers: Delivery[]): string[] {
  return [...collects.map((c) => c.location), ...delivers.map((d) => d.location)];
}

// An empty location is a Nyx Gateway placeholder only when the raw OCR text is also
// empty or a generic token. If the parser already blanked a known place (pickup read
// at its own drop-off from the briefing), leave it alone.
function isFillablePlaceholder(location: string, raw?: string): boolean {
  if (location && !isPlaceholderLocation(location)) return false;
  const rawText = (raw ?? location ?? "").trim();
  if (isPlaceholderLocation(rawText)) return true;
  return false;
}

function rebuild(r: ParsedContract, collects: Collection[], delivers: Delivery[], notes: string[]): ParsedContract {
  const unknownLocations: string[] = [];
  for (const d of delivers) if (!d.location) unknownLocations.push(`deliver ${d.commodity}: "${d.locationRaw ?? ""}"`);
  for (const c of collects) if (!c.location) unknownLocations.push(`collect ${c.commodity}: "${c.locationRaw ?? ""}"`);
  const warnings = [
    ...r.warnings.filter((w) => !w.startsWith("unrecognized location:")),
    ...(unknownLocations.length ? [`unrecognized location: ${unknownLocations.join("; ")}`] : []),
  ];
  const complete =
    delivers.length > 0 &&
    collects.length > 0 &&
    r.missingPickups.length === 0 &&
    r.orphanCollects.length === 0 &&
    unknownLocations.length === 0 &&
    collects.every((c) => c.scu > 0) &&
    !warnings.some((w) => /could not be read/.test(w));
  const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];
  const legs: Leg[] = [
    ...collects
      .filter((c) => c.location)
      .map((c) => ({
        type: "pickup" as const,
        location: c.location,
        scu: c.scu,
        commodity: c.commodity,
        ...(c.scuEstimated ? { scuEstimated: true } : {}),
        ...(c.autoFixed ? { autoFixed: true } : {}),
      })),
    ...delivers
      .filter((d) => d.location)
      .map((d) => ({
        type: "dropoff" as const,
        location: d.location,
        scu: d.scu,
        commodity: d.commodity,
        ...(d.autoFixed ? { autoFixed: true } : {}),
      })),
  ];
  return {
    ...r,
    collects,
    delivers,
    legs,
    pickup: uniq(collects.map((c) => c.location)).slice(0, 4).join(" + "),
    dropoff: uniq(delivers.map((d) => d.location)).slice(0, 4).join(" + "),
    unknownLocations,
    warnings,
    notes,
    complete,
  };
}

export function applyNyxGatewayFix(r: ParsedContract, enabled: boolean): ParsedContract {
  if (!enabled) return r;
  if (!isPyroContract(placesOf(r.collects, r.delivers))) return r;

  const collects = r.collects.map((c) => ({ ...c }));
  const delivers = r.delivers.map((d) => ({ ...d }));
  const notes = [...r.notes];
  let changed = false;

  const fill = (stop: Collection | Delivery, kind: "pickup" | "delivery"): void => {
    if (!isFillablePlaceholder(stop.location, stop.locationRaw)) return;
    const from = stop.location || stop.locationRaw || "(blank)";
    stop.location = NYX_GATEWAY_PYRO;
    stop.autoFixed = true;
    notes.push(`Nyx Gateway fix: ${kind} "${from}" set to ${NYX_GATEWAY_PYRO}`);
    changed = true;
  };
  for (const c of collects) fill(c, "pickup");
  for (const d of delivers) fill(d, "delivery");

  // Exactly one pickup place appearing more than once, and it is not already Nyx Gateway:
  // keep the first (the mission's primary) and set the last duplicate to Nyx Gateway (Pyro).
  const counts = new Map<string, number>();
  for (const c of collects) {
    if (!c.location || c.location === NYX_GATEWAY_PYRO || isPlaceholderLocation(c.location)) continue;
    counts.set(c.location, (counts.get(c.location) ?? 0) + 1);
  }
  const duplicated = [...counts.entries()].filter(([, n]) => n > 1).map(([name]) => name);
  if (duplicated.length === 1) {
    const name = duplicated[0];
    const idxs = collects.map((c, i) => (c.location === name ? i : -1)).filter((i) => i >= 0);
    const last = idxs[idxs.length - 1];
    if (last !== idxs[0]) {
      collects[last] = { ...collects[last], location: NYX_GATEWAY_PYRO, autoFixed: true };
      notes.push(`Nyx Gateway fix: duplicate pickup "${name}" set to ${NYX_GATEWAY_PYRO}`);
      changed = true;
    }
  }

  return changed ? rebuild(r, collects, delivers, notes) : r;
}
