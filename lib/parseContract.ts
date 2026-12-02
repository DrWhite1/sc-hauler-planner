// Parser for Star Citizen contract screenshots (OCR text).
// Pure functions, no React or tesseract imports, so it can be tested with plain node.

export type Leg = {
  type: "pickup" | "dropoff";
  location: string;
  scu: number;
  commodity?: string;
  scuEstimated?: boolean; // amount not stated by the contract (one delivery, several pickups)
  autoFixed?: boolean; // set by the optional Nyx Gateway (Pyro) OCR workaround
};

// Locations that are not in lib/locations.ts but show up in contracts.
// Keys are lowercase fragments, values are the name stored in the mission.
export const LOCATION_ALIASES: Record<string, string> = {
  tressler: "Port Tressler",
  ressler: "Port Tressler",
  goldenrod: "Sakura Sun Goldenrod Workcenter",
  "sakura sun": "Sakura Sun Goldenrod Workcenter",
  everus: "Everus Harbor",
  seraphim: "Seraphim Station",
  baijini: "Baijini Point",
  brio: "Brio's Breaker Yard",
  sacren: "Sacren's Plot",
  "modern icarus": "MIC-L5 Modern Icarus",
  "modern ic": "MIC-L5 Modern Icarus",
  "nb int": "NB Int. Spaceport",
  spaceport: "NB Int. Spaceport",
  rayari: "Rayari Kaitag Research Outpost",
  kaitag: "Rayari Kaitag Research Outpost",
  kaltag: "Rayari Kaitag Research Outpost",
  "hdms-ryder": "HDMS-Ryder",
  ryder: "HDMS-Ryder",
  arccorp: "ArcCorp Mining Area",
  "sunset mesa": "Sunset Mesa",
  "greycat stanton iv": "Greycat Stanton IV Production Complex-A",
  "production complex-a": "Greycat Stanton IV Production Complex-A",
  hdms: "HDMS-Oparei",
  oparei: "HDMS-Oparei",
};

export function cleanOcr(text: string): string {
  return text
    .replace(/[\u2018\u2019\u02BC`]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\bd[eo][l1I]{1,2}[iIl1]ver/gi, "Deliver")
    .replace(/\bco[l1I]{2}[eo]ct/gi, "Collect")
    .replace(/[|©¢«»■◇◆♦<>~]/g, " ")
    .replace(/[ \t]+/g, " ");
}

// "ARC-LZ" / "MIC LS" / "arc-l2" -> "arc-l2" (OCR often swaps 5/S, 2/Z, 1/I/l).
function normalizeLCodes(lower: string): string {
  const map: Record<string, string> = { s: "5", z: "2", i: "1", l: "1", "|": "1", b: "8" };
  return lower.replace(/\b(arc|cru|hur|mic)\s*[-\u2013\u2014]?\s*l\s*([1-5szil|b])(?![a-z0-9])/g, (_m, p, d) => {
    const digit = /[1-5]/.test(d) ? d : map[d] ?? d;
    return `${p}-l${digit}`;
  });
}

// Remove left-list contract titles that leak into a window (RANK, CARGO HAUL, 56k ...).
function stripListNoise(s: string): string {
  const cut = s.search(
    /\b(?:junior|member|senior|rank|cargo haul|direct (?:medium|small|extra|large)|extra small|covalex|independent contractors|handheld)\b|\s\d{2,3}k\b/i
  );
  return (cut === -1 ? s : s.slice(0, cut)).trim();
}

export type LocationMatch = { name: string; raw: string; listed?: boolean };

// Drop apostrophes so "Rats Nest" / "Rat’s Nest" match "Rat's Nest".
function foldMarks(s: string): string {
  return s.replace(/[\u2018\u2019\u02BC`'′]/g, "");
}

function buildKeys(known: string[]): [string, string][] {
  const keys: [string, string][] = [];
  for (const [k, v] of Object.entries(LOCATION_ALIASES)) keys.push([foldMarks(k), v]);
  for (const n of known) {
    const lower = foldMarks(n.toLowerCase());
    if (lower.length >= 4) keys.push([lower, n]);
    const m = lower.match(/^([a-z]{3}-l[1-5])\s+(.+)$/);
    if (m) {
      keys.push([m[1], n]); // "arc-l2"
      if (m[2].length >= 4) keys.push([m[2], n]); // "lively pathway"
    }
  }
  return keys;
}

// Window of text right after "to" / "from": stops at the next objective keyword or sentence end,
// so wrapped/interleaved text from other columns is not swallowed.
function windowAfter(full: string, from: number, len = 80): string {
  let w = full.slice(from, from + len);
  const next = w.search(/\b(?:deliver|collect)\b/i);
  if (next !== -1) w = w.slice(0, next);
  return w;
}

// The window may hold line breaks (see parseContractText). The place belongs on the line of its
// "from"/"to": the briefing column is read between objective lines, so a later line is often prose
// such as "...taken over to a freight elevator at Ruin Station above Pyro VI." that names the
// contract's destination. So: a known place on the first line wins; a first line that is the start
// of a known name ("Starlight Service" wrapped before "Station") is that name; a well-formed unknown
// name on the first line is kept as read. Only when the first line is empty does the search go on
// to the following text.
export function matchLocation(windowText: string, known: string[] = []): LocationMatch {
  const nl = windowText.search(/\n/);
  if (nl === -1) return matchLocationFlat(windowText, known);
  const first = windowText.slice(0, nl);
  if (!/[a-z]{3}/i.test(stripListNoise(first))) return matchLocationFlat(windowText.replace(/\n/g, " "), known);
  const onLine = matchLocationFlat(first, known);
  if (onLine.name && onLine.listed !== false) return onLine;
  const head = foldMarks(stripListNoise(first).toLowerCase().replace(/[.,;:]+$/, "").trim());
  if (head.length >= 6) {
    const wrapped = known.filter((k) => foldMarks(k.toLowerCase()).startsWith(head + " "));
    if (wrapped.length === 1) return { name: wrapped[0], raw: stripListNoise(first).trim() };
  }
  return onLine;
}

function matchLocationFlat(windowText: string, known: string[] = []): LocationMatch {
  const cleaned = stripListNoise(windowText);
  const lower = foldMarks(normalizeLCodes(cleaned.toLowerCase()));
  const raw = cleaned.replace(/-\s+(?=[0-9A-Za-z])/g, "-").split(/\.(?:\s|$)|\s+on\s+/i)[0].trim().replace(/\.$/, "").slice(0, 50);
  // "ArcCorp Mining Area 141": the number is part of the name.
  const arc = /arc\s*corp\s+mining\s+are[a-z]\s+([0-9OoIl]{2,3})/i.exec(cleaned);
  if (arc) {
    const digits = arc[1].replace(/[Oo]/g, "0").replace(/[Il]/g, "1");
    return { name: `ArcCorp Mining Area ${digits}`, raw };
  }
  let best: { idx: number; len: number; name: string } | null = null;
  for (const [key, name] of buildKeys(known)) {
    const idx = lower.indexOf(key);
    if (idx === -1) continue;
    if (!best || idx < best.idx || (idx === best.idx && key.length > best.len)) {
      best = { idx, len: key.length, name };
    }
  }
  if (!best) {
    // One or two wrong letters in an alias ("Sunaet Mesa"): match the closest alias.
    for (const [key, name] of Object.entries(LOCATION_ALIASES)) {
      if (key.length < 8) continue;
      const cand = lower.slice(0, key.length + 1);
      for (let w = key.length - 1; w <= key.length + 1; w++) {
        if (w > 0 && lev(cand.slice(0, w), key) <= 1) best = { idx: 0, len: key.length, name };
      }
    }
  }
  if (best) return { name: best.name, raw };
  // Not in the location list: accept a well-formed name ("Sunset Mesa") so new places work.
  // Garbled reads differ between OCR passes, so the consensus check rejects them.
  return { name: looksLikeLocation(raw) ? raw : "", raw, listed: false };
}

function looksLikeLocation(raw: string): boolean {
  if (raw.endsWith("-")) return false; // wrapped name whose last part was not read
  if (!/^[A-Z][A-Za-z0-9'\-]+( [A-Za-z0-9'\-]+){0,5}$/.test(raw)) return false;
  return raw.split(" ").every((t) => t.length >= 2 || /^[AIVX]$/.test(t));
}

const cleanCommodity = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

function lev(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

const BOX_SIZES = [1, 2, 4, 8, 16, 24, 32];

// Largest container the contract allows. Contract briefings phrase it as e.g.
// "a ship that can handle 4 SCU cargo containers", "can hold 2 SCU cargo containers",
// or "Max container size: 16 SCU". Returns undefined when the text does not say.
export function parseMaxContainerSize(full: string): number | undefined {
  const patterns = [
    /(?:handle|hold|carry|fit|take|accept|accommodate|support)s?\s+(?:up\s+to\s+)?(\d{1,2})\s*SCU\s+(?:cargo\s+)?(?:containers?|boxes|crates)/i,
    /(?:max(?:imum)?|largest)\.?\s+(?:cargo\s+)?(?:container|box|crate)(?:\s+size)?\s*(?:of|is|:)?\s*(\d{1,2})\s*SCU/i,
    /(\d{1,2})\s*SCU\s+(?:cargo\s+)?(?:containers?|boxes|crates)\s+(?:max(?:imum)?|or\s+smaller|or\s+less)/i,
    // "(8 SCU or smaller)", "containers of 8 SCU or smaller", "8 SCU or less"
    /(\d{1,2})\s*SCU\s*(?:\)|,)?\s*or\s+(?:smaller|less)\b/i,
    // The briefing wraps "(8 SCU or" / "smaller)" over two lines, and the objectives column is
    // read in between, so real OCR text puts other words inside the brackets:
    // "(8 SCU or Collect Carbon from Gaslight. smaller)" (PaddleOCR), "(8 SCU or . Pp smaller)".
    /\(\s*(\d{1,2})\s*SCU\s+or\b[^()]{0,80}?\b(?:smaller|less)\s*\)/i,
  ];
  for (const re of patterns) {
    const m = full.match(re);
    if (m) {
      const v = parseInt(m[1], 10);
      if (BOX_SIZES.includes(v)) return v;
    }
  }
  return undefined;
}

// Max container size across several OCR reads of one screenshot: the value most reads agree on.
// A tie between different values is an unreliable read, so it stays unknown (the planner then
// falls back to the ship's max container size and marks it as assumed).
export function voteMaxContainerSize(reads: { maxContainerSize?: number }[]): number | undefined {
  const votes = new Map<number, number>();
  for (const r of reads) if (r.maxContainerSize) votes.set(r.maxContainerSize, (votes.get(r.maxContainerSize) ?? 0) + 1);
  const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
  if (!ranked.length || (ranked[1] && ranked[1][1] === ranked[0][1])) return undefined;
  return ranked[0][0];
}

export type Delivery = { commodity: string; location: string; scu: number; locationRaw?: string; autoFixed?: boolean };
export type Collection = {
  commodity: string;
  location: string;
  scu: number;
  locationRaw?: string;
  // true when several pickups feed one delivery: the contract only states the delivered total,
  // so the amount per pickup is an even split of it (same convention as the pre-parser app).
  scuEstimated?: boolean;
  autoFixed?: boolean;
};

// Split a delivered total over n pickups as evenly as possible; the parts always add up.
export function evenSplit(total: number, n: number): number[] {
  if (n <= 0) return [];
  const base = Math.floor(total / n);
  const extra = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}

function finalize(
  base: {
    reward: number;
    corporation: string;
    lines: string[];
    suggestedPickup: string | null;
    expectedDelivers?: number;
    expectedCollects?: number;
    maxContainerSize?: number;
  },
  delivers: Delivery[],
  collects: Collection[],
  suggestedUsed = false
) {
  // Pair each collect with a delivery: exact commodity, then contains, then close spelling.
  const used = new Set<number>();
  const pairedCollect = new Set<number>();
  const passes: ((d: string, c: string) => boolean)[] = [
    (d, c) => d === c,
    (d, c) => d.includes(c) || c.includes(d),
    (d, c) => Math.min(d.length, c.length) >= 5 && lev(d, c) <= 2,
  ];
  const collectFor = new Map<number, number>(); // collect index -> delivery index
  for (const same of passes) {
    collects.forEach((c, ci) => {
      if (pairedCollect.has(ci)) return;
      const di = delivers.findIndex((d, i) => !used.has(i) && same(d.commodity, c.commodity));
      if (di !== -1) {
        used.add(di);
        pairedCollect.add(ci);
        collectFor.set(ci, di);
        c.scu = delivers[di].scu;
      }
    });
  }
  // One delivery can be fed by several pickups ("Deliver 0/129 SCU of Carbon to Ruin Station",
  // then "Collect Carbon from" three places). Extra collects of a commodity whose deliveries are
  // all paired belong to that delivery; they are not orphans.
  for (const same of passes) {
    collects.forEach((c, ci) => {
      if (pairedCollect.has(ci)) return;
      const di = delivers.findIndex((d, i) => used.has(i) && same(d.commodity, c.commodity));
      if (di !== -1) {
        pairedCollect.add(ci);
        collectFor.set(ci, di);
      }
    });
  }
  // The contract states only the delivered total, so split it evenly over its pickups.
  const byDelivery = new Map<number, number[]>();
  for (const [ci, di] of collectFor) byDelivery.set(di, [...(byDelivery.get(di) ?? []), ci]);
  for (const [di, cis] of byDelivery) {
    if (cis.length < 2) continue;
    cis.sort((a, b) => a - b);
    const parts = evenSplit(delivers[di].scu, cis.length);
    cis.forEach((ci, k) => {
      collects[ci].scu = parts[k];
      collects[ci].scuEstimated = true;
    });
  }
  const notes: string[] = [];
  for (const [di, cis] of byDelivery) {
    if (cis.length > 1) {
      notes.push(
        `${delivers[di].commodity}: ${delivers[di].scu} SCU from ${cis.length} pickups, amount per pickup not stated, split evenly`
      );
    }
  }

  // Collecting cargo at the place the same cargo is delivered to is not a hauling contract; it is
  // a misread (typically the destination named in the briefing prose). Drop that place so the
  // contract is reported as not fully read instead of planning a pickup at the drop-off.
  const atDropoff: string[] = [];
  for (const [ci, di] of collectFor) {
    const c = collects[ci];
    if (c.location && c.location === delivers[di].location) {
      atDropoff.push(`${c.commodity} at ${c.location}`);
      c.locationRaw = c.location;
      c.location = "";
    }
  }

  const missingPickups = delivers.filter((_, i) => !used.has(i)).map((d) => d.commodity);
  const orphanCollects = collects.filter((_, i) => !pairedCollect.has(i)).map((c) => c.commodity);
  const unknownLocations: string[] = [];
  for (const d of delivers) if (!d.location) unknownLocations.push(`deliver ${d.commodity}: "${d.locationRaw ?? ""}"`);
  for (const c of collects) if (!c.location) unknownLocations.push(`collect ${c.commodity}: "${c.locationRaw ?? ""}"`);

  // Objective lines that were seen but could not be read (e.g. hidden by a glare or lens flare)
  // must not let a partial contract look complete.
  const hiddenDelivers = Math.max(0, (base.expectedDelivers ?? 0) - delivers.length);
  const hiddenCollects = Math.max(0, (base.expectedCollects ?? 0) - collects.length);

  const warnings: string[] = [];
  if (hiddenDelivers) warnings.push(`${hiddenDelivers} delivery line(s) could not be read (covered or blurry?)`);
  if (hiddenCollects) warnings.push(`${hiddenCollects} pickup line(s) could not be read (covered or blurry?)`);
  if (!delivers.length) warnings.push("no delivery objectives read");
  if (!collects.length && delivers.length) warnings.push("no pickup lines read");
  if (missingPickups.length) warnings.push(`no pickup read for: ${missingPickups.join(", ")}`);
  if (orphanCollects.length) warnings.push(`no matching delivery read for pickup: ${orphanCollects.join(", ")}`);
  if (atDropoff.length) warnings.push(`pickup read at its own drop-off (misread): ${atDropoff.join("; ")}`);
  if (unknownLocations.length) warnings.push(`unrecognized location: ${unknownLocations.join("; ")}`);

  const complete =
    delivers.length > 0 &&
    collects.length > 0 &&
    hiddenDelivers === 0 &&
    hiddenCollects === 0 &&
    missingPickups.length === 0 &&
    orphanCollects.length === 0 &&
    unknownLocations.length === 0 &&
    collects.every((c) => c.scu > 0);

  const totalScu = delivers.reduce((s, d) => s + d.scu, 0);
  const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];
  const pickup = uniq(collects.map((c) => c.location)).slice(0, 4).join(" + ");
  const dropoff = uniq(delivers.map((d) => d.location)).slice(0, 4).join(" + ");

  const legs: Leg[] = [];
  for (const c of collects)
    if (c.location)
      legs.push({
        type: "pickup",
        location: c.location,
        scu: c.scu,
        commodity: c.commodity,
        ...(c.scuEstimated ? { scuEstimated: true } : {}),
      });
  for (const d of delivers) if (d.location) legs.push({ type: "dropoff", location: d.location, scu: d.scu, commodity: d.commodity });

  return {
    reward: base.reward,
    corporation: base.corporation,
    totalScu,
    pickup,
    dropoff,
    collects,
    delivers,
    legs,
    missingPickups,
    orphanCollects,
    unknownLocations,
    warnings,
    notes,
    suggestedPickup: base.suggestedPickup,
    expectedDelivers: base.expectedDelivers ?? 0,
    suggestedUsed,
    complete,
    maxContainerSize: base.maxContainerSize as number | undefined,
    lines: base.lines,
  };
}

export type ParsedContract = ReturnType<typeof finalize>;

// Some names exist in more than one system: a contract in Pyro says just "Stanton Gateway",
// which is "Stanton Gateway (Pyro)", not "Stanton Gateway (Nyx)"; "Nyx Gateway" is the Stanton
// one in Stanton but "Nyx Gateway (Pyro)" in Pyro. Resolve such a name from the system of the
// contract's other locations. With no or mixed context the name is left as read.
const SYSTEM_SUFFIX = /\s*\(([^)]+)\)\s*$/;
export function resolveAmbiguousNames(
  names: string[],
  knownLocations: string[],
  systemOf: (name: string) => string | undefined
): string[] {
  const base = (n: string) => n.replace(SYSTEM_SUFFIX, "").trim().toLowerCase();
  const candidatesFor = (name: string) => {
    const b = base(name);
    // Only a bare name is ambiguous; "Stanton Gateway (Nyx)" already says where it is.
    if (!name || SYSTEM_SUFFIX.test(name)) return [];
    const c = knownLocations.filter((k) => base(k) === b);
    return c.length > 1 || (c.length === 1 && c[0] !== name) ? c : [];
  };
  const context = new Set<string>();
  for (const n of names) {
    if (!n || candidatesFor(n).length) continue;
    const sys = systemOf(n);
    if (sys) context.add(sys);
  }
  if (context.size !== 1) return names;
  const [system] = [...context];
  return names.map((n) => {
    const c = candidatesFor(n);
    if (!c.length) return n;
    const inSystem = c.filter((k) => systemOf(k) === system);
    return inSystem.length === 1 ? inSystem[0] : n;
  });
}

export type ParseOptions = {
  // System of a known location ("Stanton", "Pyro", "Nyx"), used to resolve names that exist in
  // several systems. Without it such names are kept as read.
  systemOf?: (name: string) => string | undefined;
};

export function parseContractText(
  rawText: string,
  knownLocations: string[] = [],
  opts: ParseOptions = {}
): ParsedContract {
  const text = cleanOcr(rawText);
  // Same text with each whitespace run as one character, so offsets match between the two:
  // `full` for the patterns, `lined` (keeps line breaks) for the place after "to"/"from".
  const lined = text.replace(/\s+/g, (w) => (w.includes("\n") ? "\n" : " "));
  const full = lined.replace(/\n/g, " ");

  // Reward
  let reward = 0;
  const rewardMatch = full.match(/reward[^\d]*([\d,.]{4,})/i);
  if (rewardMatch) {
    const v = parseInt(rewardMatch[1].replace(/[,.]/g, ""), 10);
    if (v >= 10000) reward = v;
  }
  if (!reward) {
    const nums = full.match(/\d[\d,]{4,}/g) || [];
    for (const n of nums) {
      const v = parseInt(n.replace(/,/g, ""), 10);
      if (v >= 20000 && v < 5000000) reward = Math.max(reward, v);
    }
  }

  // Corporation: "Contracted By <name>" on one line
  let corporation = "";
  for (const line of text.split(/\n/)) {
    const m = line.match(/contracted\s+by\s+(.+)$/i);
    if (m) {
      corporation = m[1].trim();
      break;
    }
  }

  // Suggested pickup from the DETAILS prose ("A freight elevator at X has some cargo...").
  let suggestedPickup: string | null = null;
  const elev = /freight\s+elevator\s+at\s+/i.exec(full);
  if (elev) {
    const loc = matchLocation(windowAfter(full, elev.index + elev[0].length, 60), knownLocations);
    if (loc.name && loc.listed !== false) suggestedPickup = loc.name;
  }

  const delivers: Delivery[] = [];
  const collects: Collection[] = [];

  // Deliver <done>/<total> SCU of <commodity> to <location>  ("0" is often read as "O")
  const deliverRe = /deliver\s*[0-9OoIl]+\s*\/\s*([0-9OoIl]+)\s*SCU\s*of\s*([a-z][a-z' ]{1,40}?)\s+to\s*/gi;
  let m: RegExpExecArray | null;
  while ((m = deliverRe.exec(full)) !== null) {
    const scu = parseInt(m[1].replace(/[Oo]/g, "0").replace(/[Il]/g, "1"), 10);
    const commodity = cleanCommodity(m[2]);
    const loc = matchLocation(windowAfter(lined, m.index + m[0].length), knownLocations);
    if (commodity && scu > 0) delivers.push({ commodity, location: loc.name, scu, locationRaw: loc.raw });
  }

  // Collect <commodity> from|at <location>
  const collectRe = /collect\s+([a-z][a-z' ]{1,40}?)\s+(?:from|at)\s+/gi;
  while ((m = collectRe.exec(full)) !== null) {
    const commodity = cleanCommodity(m[1]);
    const loc = matchLocation(windowAfter(lined, m.index + m[0].length), knownLocations);
    if (commodity) collects.push({ commodity, location: loc.name, scu: 0, locationRaw: loc.raw });
  }

  // The word "Collect" is often garbled; a line "<commodity> from <place>" for a commodity that is
  // being delivered is still a pickup.
  for (const d of delivers) {
    if (collects.some((c) => c.commodity === d.commodity)) continue;
    const esc = d.commodity.replace(/[^a-z' ]/g, "").replace(/ /g, "\\s+");
    const fm = new RegExp(`${esc}\\s+from\\s+`, "i").exec(full);
    if (!fm) continue;
    const loc = matchLocation(windowAfter(lined, fm.index + fm[0].length), knownLocations);
    collects.push({ commodity: d.commodity, location: loc.name, scu: 0, locationRaw: loc.raw });
  }

  if (opts.systemOf) {
    const all = [...delivers, ...collects];
    const resolved = resolveAmbiguousNames(
      all.map((x) => x.location),
      knownLocations,
      opts.systemOf
    );
    all.forEach((x, i) => (x.location = resolved[i]));
    if (suggestedPickup) {
      suggestedPickup =
        resolveAmbiguousNames([...all.map((x) => x.location), suggestedPickup], knownLocations, opts.systemOf).pop() ??
        suggestedPickup;
    }
  }

  // Collect contracts name their destination the same way ("...taken over to a freight elevator at
  // Ruin Station"); a place the cargo is delivered to is never the pickup.
  if (suggestedPickup && delivers.some((d) => d.location === suggestedPickup)) suggestedPickup = null;

  const expectedDelivers = (full.match(/\bdeliver\s*[0-9OoIl]+\s*\/\s*[0-9OoIl]+/gi) ?? []).length;
  const expectedCollects = (text.match(/(?:^|\n)[^A-Za-z0-9\n]*collect\b/gi) ?? []).length;
  return finalize(
    {
      reward,
      corporation,
      lines: text.split(/\n+/),
      suggestedPickup,
      expectedDelivers,
      expectedCollects,
      maxContainerSize: parseMaxContainerSize(full),
    },
    delivers,
    collects
  );
}

// When the small "Collect ..." lines could not be read but the DETAILS text names the pickup,
// let the user accept that location for every delivery that has no pickup. Never automatic.
export function applySuggestedPickups(r: ParsedContract): ParsedContract {
  if (!r.suggestedPickup || r.missingPickups.length === 0) return r;
  const collects: Collection[] = r.collects.map((c) => ({ ...c, scuEstimated: undefined }));
  for (const commodity of r.missingPickups) {
    const d = r.delivers.find((x) => x.commodity === commodity);
    collects.push({ commodity, location: r.suggestedPickup, scu: d ? d.scu : 0 });
  }
  const delivers = r.delivers.map((d) => ({ ...d }));
  return finalize(
    {
      reward: r.reward,
      corporation: r.corporation,
      lines: r.lines,
      suggestedPickup: r.suggestedPickup,
      expectedDelivers: r.delivers.length,
      maxContainerSize: r.maxContainerSize,
    },
    delivers,
    collects,
    true
  );
}

// Higher is better; used to choose between OCR passes.
export function scoreParse(r: ParsedContract): number {
  return (
    (r.complete ? 1000 : 0) +
    r.delivers.length * 3 +
    r.collects.length * 3 -
    r.warnings.length * 2 +
    (r.reward ? 1 : 0)
  );
}

// Two OCR reads of the same screenshot can both look complete and still disagree on a digit
// (e.g. "0/4 SCU" read as "0/74"). Compare reads by quantities and locations, not spelling.
export function signature(r: ParsedContract): string {
  const d = r.delivers.map((x) => `${x.scu}@${x.location}`).sort();
  const c = r.collects.map((x) => `${x.scu}@${x.location}`).sort();
  return `D:${d.join(",")}|C:${c.join(",")}`;
}

export type Consensus = {
  chosen: ParsedContract | null;
  // "agreed": two or more complete reads match. "single": only one complete read, unverified.
  // "conflict": complete reads disagree. "none": no complete read.
  state: "agreed" | "single" | "conflict" | "none";
  detail: string;
};

export function pickConsensus(reads: ParsedContract[]): Consensus {
  // A read that saw more objective lines than it could parse is not trustworthy.
  const seen = Math.max(0, ...reads.map((r) => r.expectedDelivers));
  const complete = reads.filter((r) => r.complete && r.delivers.length >= seen);
  if (complete.length === 0) return { chosen: null, state: "none", detail: "" };
  const groups = new Map<string, ParsedContract[]>();
  for (const r of complete) {
    const k = signature(r);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const best = [...groups.values()].sort((a, b) => b.length - a.length)[0];
  // The briefing sentence with the max container size may only be legible in some passes.
  const withMax = (r: ParsedContract): ParsedContract =>
    r.maxContainerSize ? r : { ...r, maxContainerSize: voteMaxContainerSize(reads) };
  if (best.length >= 2) return { chosen: withMax(best[0]), state: "agreed", detail: "" };
  if (reads.length === 1 && groups.size === 1) return { chosen: withMax(best[0]), state: "single", detail: "" };
  const parts = [...groups.values()].map((g) => g[0].delivers.map((d) => `${d.commodity} ${d.scu}`).join(", "));
  return { chosen: null, state: "conflict", detail: parts.join(" vs ") };
}


// ---------------------------------------------------------------------------------------------
// Voting across OCR passes. Each pass garbles different lines, so no single pass is complete.
// Vote per objective (commodity cluster) on its quantity and locations instead.
// ---------------------------------------------------------------------------------------------
type Vote = Map<string, number>;
const bump = (v: Vote, k: string) => v.set(k, (v.get(k) ?? 0) + 1);

function winner(v: Vote, minVotes: number): { value: string } | { conflict: string } | null {
  const ranked = [...v.entries()].sort((a, b) => b[1] - a[1]);
  if (!ranked.length || ranked[0][1] < minVotes) return null;
  if (ranked[1] && ranked[1][1] === ranked[0][1]) return { conflict: ranked.slice(0, 2).map((r) => r[0]).join(" vs ") };
  return { value: ranked[0][0] };
}

export type Merged = { chosen: ParsedContract | null; detail: string };

export function mergeReads(reads: ParsedContract[]): Merged {
  if (reads.length < 2) return { chosen: null, detail: "" };
  const minVotes = 2;

  // Cluster commodity spellings across passes ("distllled spirits" ~ "distilled spirits").
  const spellings = new Map<string, number>();
  for (const r of reads) for (const x of [...r.delivers, ...r.collects]) bump(spellings, x.commodity);
  const reps: string[] = [];
  for (const [name] of [...spellings.entries()].sort((a, b) => b[1] - a[1])) {
    const near = reps.find((rep) => rep === name || (Math.min(rep.length, name.length) >= 5 && lev(rep, name) <= 2));
    if (!near) reps.push(name);
  }
  const cluster = (c: string) =>
    reps.find((rep) => rep === c || (Math.min(rep.length, c.length) >= 5 && lev(rep, c) <= 2)) ?? c;

  // cLoc counts each pickup place once per read; cCount votes on how many pickups a read saw
  // for the commodity, so a delivery fed from several places keeps all of them.
  type Acc = { dN: number; cN: number; scu: Vote; dLoc: Vote; cLoc: Vote; cCount: Vote; cOrder: string[] };
  const acc = new Map<string, Acc>();
  const get = (k: string) => {
    if (!acc.has(k))
      acc.set(k, { dN: 0, cN: 0, scu: new Map(), dLoc: new Map(), cLoc: new Map(), cCount: new Map(), cOrder: [] });
    return acc.get(k)!;
  };
  for (const r of reads) {
    const seenD = new Set<string>();
    const seenC = new Set<string>();
    for (const d of r.delivers) {
      const k = cluster(d.commodity);
      if (seenD.has(k)) continue;
      seenD.add(k);
      const a = get(k);
      a.dN++;
      bump(a.scu, String(d.scu));
      if (d.location) bump(a.dLoc, d.location);
    }
    const perCommodity = new Map<string, Set<string>>();
    for (const c of r.collects) {
      const k = cluster(c.commodity);
      if (!seenC.has(k)) {
        seenC.add(k);
        get(k).cN++;
      }
      const set = perCommodity.get(k) ?? new Set<string>();
      set.add(c.location || `?${set.size}`);
      perCommodity.set(k, set);
    }
    for (const [k, set] of perCommodity) {
      const a = get(k);
      bump(a.cCount, String(set.size));
      for (const loc of set) {
        if (loc.startsWith("?")) continue;
        bump(a.cLoc, loc);
        if (!a.cOrder.includes(loc)) a.cOrder.push(loc);
      }
    }
  }

  const delivers: Delivery[] = [];
  const collects: Collection[] = [];
  const problems: string[] = [];
  for (const [commodity, a] of acc) {
    if (a.dN < minVotes && a.cN < minVotes) continue; // one-off garbage line
    const scu = winner(a.scu, minVotes);
    const dLoc = winner(a.dLoc, minVotes);
    // Pickup places read at least twice, in reading order; their number must match what the
    // reads agree the contract shows (one place normally, several for a split pickup).
    const cCount = winner(a.cCount, 1);
    const want = cCount && "value" in cCount ? Number(cCount.value) : 1;
    const agreed = a.cOrder.filter((loc) => (a.cLoc.get(loc) ?? 0) >= minVotes);
    const cLoc: { value: string[] } | { conflict: string } | null =
      agreed.length === 0
        ? null
        : agreed.length > want
          ? { conflict: agreed.join(" vs ") }
          : agreed.length < want
            ? null
            : { value: agreed };
    if (!scu) problems.push(`${commodity}: quantity not read twice`);
    else if ("conflict" in scu) problems.push(`${commodity} quantity ${scu.conflict}`);
    if (!dLoc) problems.push(`${commodity}: delivery place not read twice`);
    else if ("conflict" in dLoc) problems.push(`${commodity} delivery place ${dLoc.conflict}`);
    if (!cLoc) problems.push(`${commodity}: pickup not read twice`);
    else if ("conflict" in cLoc) problems.push(`${commodity} pickup ${cLoc.conflict}`);
    if (scu && "value" in scu && dLoc && "value" in dLoc && cLoc && "value" in cLoc) {
      delivers.push({ commodity, location: dLoc.value, scu: Number(scu.value) });
      for (const loc of cLoc.value) collects.push({ commodity, location: loc, scu: 0 });
    }
  }
  const seen = Math.max(0, ...reads.map((r) => r.expectedDelivers));
  if (delivers.length < seen) problems.push(`${seen} objectives visible but only ${delivers.length} read twice`);
  if (problems.length || delivers.length === 0) return { chosen: null, detail: problems.join("; ") };

  const base = reads.find((r) => r.reward && r.corporation) ?? reads.find((r) => r.reward) ?? reads[0];
  const rewardVotes: Vote = new Map();
  for (const r of reads) if (r.reward) bump(rewardVotes, String(r.reward));
  const reward = winner(rewardVotes, 1);
  const merged = finalize(
    {
      reward: reward && "value" in reward ? Number(reward.value) : base.reward,
      corporation: base.corporation,
      lines: base.lines,
      suggestedPickup: base.suggestedPickup,
      maxContainerSize: voteMaxContainerSize(reads),
    },
    delivers,
    collects
  );
  return { chosen: merged, detail: "" };
}

// A read that is complete except for places that could not be read (or were read at their own
// drop-off). The user can add it and pick those places in the mission's Edit panel.
export function onlyPlacesMissing(r: ParsedContract): boolean {
  return (
    !r.complete &&
    r.unknownLocations.length > 0 &&
    r.delivers.length > 0 &&
    r.collects.length > 0 &&
    r.missingPickups.length === 0 &&
    r.orphanCollects.length === 0 &&
    r.collects.every((c) => c.scu > 0) &&
    r.delivers.every((d) => d.scu > 0) &&
    !r.warnings.some((w) => /could not be read/.test(w))
  );
}

// Legs for every objective, with "" as the place where it was not read.
export function legsWithUnplaced(r: ParsedContract): Leg[] {
  return [
    ...r.collects.map((c) => ({
      type: "pickup" as const,
      location: c.location,
      scu: c.scu,
      commodity: c.commodity,
      ...(c.scuEstimated ? { scuEstimated: true } : {}),
      ...(c.autoFixed ? { autoFixed: true } : {}),
    })),
    ...r.delivers.map((d) => ({
      type: "dropoff" as const,
      location: d.location,
      scu: d.scu,
      commodity: d.commodity,
      ...(d.autoFixed ? { autoFixed: true } : {}),
    })),
  ];
}
