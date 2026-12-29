import test from "node:test";
import assert from "node:assert/strict";
import { forecastTasks, todayISO, viewRange, intervalColumns, daysBetween } from "../timeline-model.js";

const task = (id, start, end, extra = {}) => ({ id, name: id, place: "Hage A", phase: 1,
  plannedStart: start, plannedEnd: end, durationDays: daysBetween(start, end) + 1,
  completed: false, dependsOn: [], ...extra });
const chain = (finish) => [
  task("a", "2027-01-01", "2027-01-10", { completed: true, actualStart: "2027-01-01", actualEnd: finish }),
  task("b", "2027-01-11", "2027-01-13", { dependsOn: ["a"], place: "Hage B" }),
  task("c", "2027-01-14", "2027-01-16", { dependsOn: ["b"] }),
  task("independent", "2027-01-20", "2027-01-21"),
];

test("early and late actual completion shift only dependent forecasts and keep original plans", () => {
  for (const [finish, expectedB, expectedC] of [
    ["2027-01-05", "2027-01-06", "2027-01-09"],
    ["2027-01-15", "2027-01-16", "2027-01-19"]
  ]) {
    const input = chain(finish);
    const before = structuredClone(input);
    const result = forecastTasks(input, finish);
    assert.equal(result[1].forecast.start, expectedB);
    assert.equal(result[2].forecast.start, expectedC);
    assert.equal(result[3].forecast.start, "2027-01-20");
    assert.equal(result[1].baseline.start, "2027-01-11");
    assert.equal(result[0].actual.end, finish);
    assert.deepEqual(input, before);
  }
});

test("multiple prerequisites preserve the planned gap and wait for the latest forecast", () => {
  const result = forecastTasks([
    task("a", "2027-03-01", "2027-03-03", { completed: true, actualEnd: "2027-03-01" }),
    task("b", "2027-03-01", "2027-03-05", { completed: true, actualEnd: "2027-03-04" }),
    task("c", "2027-03-08", "2027-03-10", { dependsOn: ["a", "b"] })
  ], "2027-03-04");
  assert.equal(result[2].forecast.start, "2027-03-07");
  assert.equal(result[2].forecast.end, "2027-03-09");
});

test("locked dates and unchecked weather conditions prevent automatic early planting", () => {
  const input = chain("2027-01-05");
  input[1].conditionsRequired = true;
  const guarded = forecastTasks(input, "2027-01-05")[1];
  assert.equal(guarded.forecast.start, "2027-01-11");
  assert.match(guarded.warnings.join(" "), /vær/);
  input[1].conditionsReady = true;
  input[1].earliestStart = "2027-01-09";
  assert.equal(forecastTasks(input, "2027-01-05")[1].forecast.start, "2027-01-09");
  input[0].actualEnd = "2027-01-15";
  input[1].dateLocked = true;
  const locked = forecastTasks(input, "2027-01-15")[1];
  assert.equal(locked.forecast.start, "2027-01-11");
  assert.match(locked.warnings.join(" "), /kolliderer/);
});

test("overdue estimates advance, but started and completed actual dates remain historical", () => {
  const result = forecastTasks([
    task("not-started", "2027-01-01", "2027-01-03"),
    task("started", "2027-01-01", "2027-01-03", { actualStart: "2027-01-02" }),
    task("done", "2027-01-01", "2027-01-03", { completed: true, actualEnd: "2027-01-03" })
  ], "2027-01-10");
  assert.equal(result[0].forecast.start, "2027-01-10");
  assert.equal(result[1].forecast.start, "2027-01-02");
  assert.equal(result[1].forecast.end, "2027-01-10");
  assert.equal(result[2].actual.end, "2027-01-03");
  assert.equal(result[2].forecast.end, "2027-01-03");
});

test("legacy undated tasks remain undated, and unresolved dependencies do not invent dates", () => {
  const result = forecastTasks([
    { id: "legacy", completed: true, dueDate: "", dependsOn: [] },
    task("waiting", "2027-05-01", "2027-05-02", { dependsOn: ["legacy"] }),
    { id: "conditions", conditionsRequired: true, dependsOn: ["waiting"], durationDays: 1 }
  ], "2027-01-01");
  assert.equal(result[0].actual, null);
  assert.equal(result[0].forecast, null);
  assert.equal(result[1].forecast, null);
  assert.equal(result[2].forecast, null);
  assert.match(result[1].warnings[0], /mangler dato/);
  const legacy = forecastTasks([{ id: "dated", dueDate: "2027-03-15", dependsOn: [] }], "2027-01-01")[0];
  assert.equal(legacy.forecast.start, "2027-03-15");
});

test("month/week windows handle February, year edges, and intervals crossing the year", () => {
  assert.deepEqual(viewRange(1), { start: "2027-02-01", end: "2027-02-28" });
  assert.deepEqual(viewRange(11, "2027-12-29"), { start: "2027-12-29", end: "2027-12-31" });
  const cells = Array.from({ length: 12 }, (_, month) => viewRange(month));
  assert.deepEqual(intervalColumns({ start: "2026-12-30", end: "2027-02-05" }, cells),
    { first: 1, span: 2, clipped: true });
  assert.equal(intervalColumns({ start: "2028-01-01", end: "2028-01-05" }, cells), null);
  assert.equal(todayISO(new Date("2026-12-31T23:30:00Z")), "2027-01-01");
});
