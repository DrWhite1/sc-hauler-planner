// Nyx Gateway (Pyro) OCR workaround (K, 2 Dec): in current 4.x the game often
// omits that place, showing a generic "location" token or listing another stop twice.
// These samples are synthetic, modelled on K's description and the Checkmate-twice
// mission used in tests/missionEdit.test.mjs; no real OCR dump of the bug was kept.
import assert from "node:assert/strict";
import { parseContractText } from "../lib/parseContract.ts";
import { applyNyxGatewayFix, isPlaceholderLocation, NYX_GATEWAY_PYRO } from "../lib/nyxGatewayFix.ts";
import { LOCATIONS, systemOf, hasExternalPort, findLocation } from "../lib/locations.ts";
import { setLegLocation } from "../lib/missionEdit.ts";
import { distanceGm } from "../lib/travel.ts";

const known = LOCATIONS.map((l) => l.name);
const parse = (t) => parseContractText(t, known, { systemOf });
const fix = (t, enabled) => applyNyxGatewayFix(parse(t), enabled);

let n = 0;
const test = (name, fn) => {
  fn();
  n++;
  console.log("ok -", name);
};

const pyro = (secondCollect) => `Reward ¤ 745,250
Contracted By Red Wind Linehaul
Deliver 0/230 SCU of Carbon to Ruin Station above Pyro VI.
Collect Carbon from Checkmate.
Collect Carbon from ${secondCollect}
Collect Carbon from Patch City.`;

test("placeholder tokens are recognised, real names are not", () => {
  assert.equal(isPlaceholderLocation("location"), true);
  assert.equal(isPlaceholderLocation("[location]"), true);
  assert.equal(isPlaceholderLocation("(location)"), true);
  assert.equal(isPlaceholderLocation("Location"), true);
  assert.equal(isPlaceholderLocation(""), true);
  assert.equal(isPlaceholderLocation("the location"), true);
  assert.equal(isPlaceholderLocation("Checkmate"), false);
  assert.equal(isPlaceholderLocation("Nyx Gateway (Pyro)"), false);
  assert.equal(isPlaceholderLocation("Lorville"), false);
});

test("checkbox off: a generic 'location' token is left unchanged", () => {
  const r = fix(pyro("location."), false);
  const pickups = r.collects.map((c) => c.location);
  assert.ok(pickups.includes("location") || pickups.includes("Location") || pickups.some((p) => isPlaceholderLocation(p) || p === "location"));
  assert.ok(!pickups.includes(NYX_GATEWAY_PYRO));
  assert.ok(!r.legs.some((l) => l.autoFixed));
});

test("checkbox off: a duplicated Checkmate pickup is left unchanged", () => {
  const r = fix(pyro("Checkmate."), false);
  assert.deepEqual(r.collects.map((c) => c.location), ["Checkmate", "Checkmate", "Patch City"]);
  assert.ok(!r.legs.some((l) => l.autoFixed));
});

test("checkbox on: 'location' in a Pyro contract becomes Nyx Gateway (Pyro) and is marked auto-fixed", () => {
  const r = fix(pyro("location."), true);
  assert.deepEqual(r.collects.map((c) => c.location), ["Checkmate", NYX_GATEWAY_PYRO, "Patch City"]);
  assert.equal(r.delivers[0].location, "Ruin Station");
  const fixed = r.legs.filter((l) => l.autoFixed);
  assert.equal(fixed.length, 1);
  assert.equal(fixed[0].location, NYX_GATEWAY_PYRO);
  assert.equal(fixed[0].type, "pickup");
  assert.equal(r.complete, true);
});

test("checkbox on: '[location]' and a blank-looking token are filled the same way", () => {
  for (const token of ["[location].", "Location.", "(location)."]) {
    const r = fix(pyro(token), true);
    assert.deepEqual(r.collects.map((c) => c.location), ["Checkmate", NYX_GATEWAY_PYRO, "Patch City"], token);
    assert.ok(r.legs.some((l) => l.autoFixed && l.location === NYX_GATEWAY_PYRO), token);
  }
});

test("checkbox on: the last duplicated Pyro pickup becomes Nyx Gateway (Pyro)", () => {
  const r = fix(pyro("Checkmate."), true);
  assert.deepEqual(r.collects.map((c) => c.location), ["Checkmate", NYX_GATEWAY_PYRO, "Patch City"]);
  assert.equal(r.pickup, "Checkmate + Nyx Gateway (Pyro) + Patch City");
  assert.equal(r.legs.filter((l) => l.autoFixed).length, 1);
  assert.equal(r.legs[1].autoFixed, true);
  assert.equal(r.legs[0].autoFixed, undefined);
});

test("checkbox on: Stanton contracts with a duplicate pickup are not changed", () => {
  const t = `Reward ¤ 57,750
Contracted By Covalex Independent Contractors
Deliver 0/93 SCU of Aluminum to Seraphim Station.
Collect Aluminum from Everus Harbor.
Collect Aluminum from Everus Harbor.`;
  const off = fix(t, false);
  const on = fix(t, true);
  assert.deepEqual(on.collects.map((c) => c.location), off.collects.map((c) => c.location));
  assert.ok(!on.legs.some((l) => l.autoFixed));
  assert.ok(!on.collects.map((c) => c.location).includes(NYX_GATEWAY_PYRO));
});

test("checkbox on: a pickup blanked because it was the drop-off is not filled in", () => {
  // Same pattern as tests/collectDropoff.test.mjs: briefing prose names Ruin Station after "from".
  const t = `Reward ¤ 532,500
Contracted By Red Wind Linehaul
Deliver 0/205 SCU of Potassium to Ruin Station above Pyro VI.
Collect Potassium from Megumi Refueling.
Collect Potassium from Ruin Station.`;
  const r = fix(t, true);
  assert.deepEqual(r.collects.map((c) => c.location), ["Megumi Refueling", ""]);
  assert.ok(!r.collects.some((c) => c.location === NYX_GATEWAY_PYRO));
  assert.equal(r.complete, false);
});

test("a manual edit clears the auto-fixed badge", () => {
  const r = fix(pyro("Checkmate."), true);
  const mission = { pickup: r.pickup, dropoff: r.dropoff, legs: r.legs };
  const idx = mission.legs.findIndex((l) => l.autoFixed);
  assert.ok(idx >= 0);
  const edited = setLegLocation(mission, idx, "Starlight Service Station");
  assert.equal(edited.legs[idx].location, "Starlight Service Station");
  assert.equal(edited.legs[idx].autoFixed, undefined);
  assert.equal(mission.legs[idx].autoFixed, true, "original not mutated");
});

test("Pyro Gateway (Nyx) is in the location list, with no cargo deck, and has distances", () => {
  assert.equal(findLocation("Pyro Gateway (Nyx)")?.system, "Nyx");
  assert.equal(hasExternalPort("Pyro Gateway (Nyx)"), false);
  assert.notEqual(distanceGm("Pyro Gateway (Nyx)", "Levski"), undefined);
  assert.notEqual(distanceGm("Nyx Gateway (Pyro)", "Ruin Station"), undefined);
});

console.log(`ALL ${n} NYX GATEWAY FIX TESTS PASSED`);
