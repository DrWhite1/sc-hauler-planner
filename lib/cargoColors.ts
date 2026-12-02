// Stable per-mission hues, with darker shades for extra commodities on the same mission.

export const MISSION_COLORS = [
  "#4a9d7a",
  "#d4a84b",
  "#5b8fc7",
  "#c47a7a",
  "#8b7ab8",
  "#6ab09a",
  "#c4894a",
  "#6a9ecf",
  "#a67a9a",
  "#5aa88a",
];

export function normalizeCommodity(commodity?: string | null): string {
  return (commodity ?? "").trim();
}

export function colorKey(missionId: string, commodity?: string | null): string {
  return `${missionId}\0${normalizeCommodity(commodity)}`;
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

// step 0 = base hue; each further commodity is a darker grade. Floor keeps white labels readable.
export function shadeHex(hex: string, step: number): string {
  if (step <= 0) return `#${hex.replace("#", "").toLowerCase()}`;
  const [r, g, b] = hexToRgb(hex);
  const factor = Math.pow(0.72, step);
  const floor = 40;
  return rgbToHex(
    Math.max(floor, Math.round(r * factor)),
    Math.max(floor, Math.round(g * factor)),
    Math.max(floor, Math.round(b * factor))
  );
}

export type ColorEntry = { missionId: string; commodity?: string | null };

// Mission order is the caller's list (the missions panel order). Commodities are first-seen order.
export function buildCargoColors(missionIds: string[], entries: ColorEntry[]): Map<string, string> {
  const ids: string[] = [];
  for (const id of missionIds) if (!ids.includes(id)) ids.push(id);
  const types = new Map<string, string[]>();
  for (const e of entries) {
    if (!ids.includes(e.missionId)) ids.push(e.missionId);
    const c = normalizeCommodity(e.commodity);
    const list = types.get(e.missionId) || [];
    if (!list.includes(c)) list.push(c);
    types.set(e.missionId, list);
  }
  const map = new Map<string, string>();
  ids.forEach((id, i) => {
    const base = MISSION_COLORS[i % MISSION_COLORS.length];
    const list = types.get(id) || [""];
    list.forEach((c, j) => map.set(colorKey(id, c), shadeHex(base, j)));
  });
  return map;
}

export function cargoColor(colors: Map<string, string>, missionId: string, commodity?: string | null): string {
  return colors.get(colorKey(missionId, commodity)) || MISSION_COLORS[0];
}
