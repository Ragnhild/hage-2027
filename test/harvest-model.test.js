import test from "node:test";
import assert from "node:assert/strict";
import { filterHarvests, harvestTotals } from "../harvest-model.js";

const record = { name: "Potet", place: "Hjemme", date: "2027-08-01", createdAt: "2027-08-01T12:00:00Z",
  weight: 1.25, weightUnit: "kg", count: null };

test("harvest totals combine grams and kilos without inventing missing weights or mixing crops and gardens", () => {
  const totals = harvestTotals([
    record, { ...record, name: "potet", weight: 750, weightUnit: "g" },
    { ...record, place: "Drivhus", weight: 3 },
    { ...record, name: "Squash", weight: null, count: 3 },
    { ...record, name: "Squash", weight: 0.8, count: null },
    { ...record, name: "Agurk", weight: null, count: 2 }
  ]);
  const potatoes = totals.find(item => item.name === "Potet" && item.place === "Hjemme");
  assert.equal(potatoes.grams, 2000);
  assert.equal(potatoes.count, null);
  const squash = totals.find(item => item.name === "Squash");
  assert.equal(squash.grams, 800);
  assert.equal(squash.count, 3);
  assert.equal(squash.entries, 2);
  assert.equal(squash.weighed, 1);
  assert.equal(squash.counted, 1);
  assert.equal(totals.find(item => item.name === "Agurk").grams, null);
  assert.equal(totals.find(item => item.place === "Drivhus").grams, 3000);
  assert.deepEqual(harvestTotals([]), []);
});

test("harvest filters use actual harvest date and garden without changing the original records", () => {
  const records = [{ ...record, date: "2026-08-01" }, record,
    { ...record, place: "Drivhus", date: "2027-08-02" },
    { ...record, date: "2027-08-03", createdAt: "2027-08-04T12:00:00Z" }];
  const filtered = filterHarvests(records, { place: "Hjemme", year: "2027" });
  assert.deepEqual(filtered.map(item => item.date), ["2027-08-03", "2027-08-01"]);
  assert.equal(records[0].date, "2026-08-01");
  assert.equal(filterHarvests(records).length, 4);
  assert.deepEqual(filterHarvests(records, { place: "Ukjent" }), []);
});
