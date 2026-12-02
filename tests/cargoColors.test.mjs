import assert from "node:assert/strict";
import { MISSION_COLORS, shadeHex, buildCargoColors, cargoColor, colorKey, normalizeCommodity } from "../lib/cargoColors.ts";

assert.equal(normalizeCommodity(undefined), "");
assert.equal(normalizeCommodity("  Agricium "), "Agricium");
assert.equal(colorKey("m1", "Agricium"), colorKey("m1", "Agricium"));
assert.notEqual(colorKey("m1", "Agricium"), colorKey("m2", "Agricium"));
assert.notEqual(colorKey("m1", "Agricium"), colorKey("m1", "Laranite"));

const base = MISSION_COLORS[0];
assert.equal(shadeHex(base, 0), base);
const darker = shadeHex(base, 1);
const darkest = shadeHex(base, 2);
assert.notEqual(darker, base);
assert.notEqual(darkest, darker);
const lum = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return r + g + b;
};
assert.ok(lum(darker) < lum(base), "first grade is darker");
assert.ok(lum(darkest) < lum(darker), "second grade is darker still");
// Floor keeps labels readable (not near black)
assert.ok(lum(shadeHex(base, 8)) >= 40 * 3);

const ids = ["alpha", "beta"];
const single = buildCargoColors(ids, [
  { missionId: "alpha" },
  { missionId: "alpha" },
  { missionId: "beta" },
]);
assert.equal(cargoColor(single, "alpha"), cargoColor(single, "alpha", undefined));
assert.equal(cargoColor(single, "alpha"), cargoColor(single, "alpha", ""));
assert.equal(cargoColor(single, "alpha"), MISSION_COLORS[0]);
assert.equal(cargoColor(single, "beta"), MISSION_COLORS[1]);
assert.notEqual(cargoColor(single, "alpha"), cargoColor(single, "beta"));

// Same commodity across several drop-offs stays the base colour
const sameGood = buildCargoColors(["m1"], [
  { missionId: "m1", commodity: "Agricium" },
  { missionId: "m1", commodity: "Agricium" },
]);
assert.equal(cargoColor(sameGood, "m1", "Agricium"), MISSION_COLORS[0]);
assert.equal([...sameGood.keys()].length, 1);

const multi = buildCargoColors(["m1", "m2"], [
  { missionId: "m1", commodity: "Titanium" },
  { missionId: "m1", commodity: "Laranite" },
  { missionId: "m2", commodity: "Agricium" },
]);
assert.equal(cargoColor(multi, "m1", "Titanium"), MISSION_COLORS[0]);
assert.equal(cargoColor(multi, "m1", "Laranite"), shadeHex(MISSION_COLORS[0], 1));
assert.equal(cargoColor(multi, "m2", "Agricium"), MISSION_COLORS[1]);
assert.notEqual(cargoColor(multi, "m1", "Titanium"), cargoColor(multi, "m2", "Agricium"));

// Colour assignment is stable in mission-list order, not first-seen entry order
const reordered = buildCargoColors(["m2", "m1"], [
  { missionId: "m1", commodity: "Agricium" },
  { missionId: "m2", commodity: "Titanium" },
]);
assert.equal(cargoColor(reordered, "m2", "Titanium"), MISSION_COLORS[0]);
assert.equal(cargoColor(reordered, "m1", "Agricium"), MISSION_COLORS[1]);

// Missing commodity on a mission is a single type
const missing = buildCargoColors(["m1"], [{ missionId: "m1" }, { missionId: "m1", commodity: undefined }]);
assert.equal([...missing.keys()].length, 1);

console.log("cargoColors tests passed");
