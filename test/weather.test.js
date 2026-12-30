import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { readFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { updateWeather } from "../scripts/weather-update.mjs";
import { snapshotFiles, publishWeatherSnapshot } from "../scripts/weather-snapshot.mjs";
import { weatherView } from "../weather-data.js";
const require = createRequire(import.meta.url);
const { stations, observationRows, frostRequest } = require("../api/lib/weather-model");
const { WeatherStore } = require("../api/lib/weather-store");
const { createWeatherHandler } = require("../api/lib/weather-handler");
const retrievedAt = "2027-01-04T10:00:00.000Z";
const observation = (elementId, value, extra = {}) => ({
  elementId, value, unit: elementId.startsWith("sum") ? "mm" : "degC",
  timeOffset: elementId.startsWith("sum") ? "PT6H" : "PT18H", timeResolution: "P1D",
  qualityCode: 0, ...(elementId.startsWith("sum") ? {} : {
    level: { levelType: "height_above_ground", unit: "m", value: 2 },
  }), ...extra,
});
const entry = observations => ({ sourceId: "SN82110:0", referenceTime: "2027-01-03T00:00:00.000Z", observations });
const rows = data => observationRows(data, "2027-01-01", "2027-01-03", retrievedAt, "https://frost.met.no/observations/v0.jsonld");
class MemoryTable {
  entries = new Map();
  version = 0;
  conflict = false;
  key(partition, id) { return `${partition}/${id}`; }
  async getEntity(partition, id) {
    const row = this.entries.get(this.key(partition, id));
    if (!row) throw Object.assign(new Error("Not found"), { statusCode: 404 });
    return structuredClone(row);
  }
  async createEntity(row) {
    const key = this.key(row.partitionKey, row.rowKey);
    if (this.entries.has(key)) throw Object.assign(new Error("Conflict"), { statusCode: 409 });
    this.entries.set(key, { ...structuredClone(row), etag: String(++this.version) });
  }
  async updateEntity(row, mode, { etag }) {
    const key = this.key(row.partitionKey, row.rowKey);
    if (this.conflict) {
      this.conflict = false;
      this.entries.get(key).etag = String(++this.version);
      throw Object.assign(new Error("Concurrent update"), { statusCode: 412 });
    }
    if (this.entries.get(key)?.etag !== etag) throw Object.assign(new Error("Conflict"), { statusCode: 412 });
    this.entries.set(key, { ...structuredClone(row), etag: String(++this.version) });
  }
  async upsertEntity(row) {
    this.entries.set(this.key(row.partitionKey, row.rowKey), { ...structuredClone(row), etag: String(++this.version) });
  }
}

test("weather selects measured standard periods, preserves zero rain, and rejects alternate offsets and heights", () => {
  const min = observation("min(air_temperature P1D)", -3);
  const rain = observation("sum(precipitation_amount P1D)", 0);
  const selected = rows([entry([
    { ...min, value: -9, qualityCode: 2 }, min,
    { ...min, timeOffset: "PT0H", value: -20 },
    { ...min, level: { ...min.level, value: 0 } },
    rain, { ...rain, timeOffset: "PT18H", value: 99 },
  ]), { ...entry([min]), sourceId: "SN99999:0" },
  { ...entry([min]), referenceTime: "2027-01-04T00:00:00Z" }]);
  assert.equal(selected.length, 2);
  const low = selected.find(row => row.metric === "min");
  const wet = selected.find(row => row.metric === "rain");
  assert.equal(low.value, -3);
  assert.equal(wet.value, 0);
  assert.equal(low.periodStart, "2027-01-02T18:00:00.000Z");
  assert.equal(low.periodEnd, "2027-01-03T18:00:00.000Z");
  assert.equal(wet.periodEnd, "2027-01-03T06:00:00.000Z");
  assert.deepEqual(JSON.parse(low.rawJson).observation, min);
  assert.equal(selected.some(row => row.metric === "max"), false);
});

test("weather stores uncertainty and model/error flags without presenting bad data as measured values", () => {
  const selected = rows([entry([
    observation("min(air_temperature P1D)", -1, { qualityCode: 2 }),
    observation("max(air_temperature P1D)", 4, { qualityCode: 6 }),
    observation("sum(precipitation_amount P1D)", -2),
  ])]);
  assert.equal(selected.find(row => row.metric === "min").usable, true);
  assert.equal(selected.find(row => row.metric === "max").usable, false);
  assert.equal(selected.find(row => row.metric === "rain").usable, false);
});

test("weather retries transient MET failures but not invalid credentials, and never puts credentials in URLs", async () => {
  const calls = [];
  const sleeps = [];
  const data = await frostRequest("https://frost.met.no/sources/v0.jsonld?ids=SN82110", " test-client-id\n",
    async (url, options) => {
      calls.push({ url, options });
      return calls.length < 3 ? new Response("", { status: 503 }) : Response.json({ data: [] });
    }, async ms => sleeps.push(ms));
  assert.deepEqual(data, []);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].options.headers.Authorization, `Basic ${Buffer.from("test-client-id:").toString("base64")}`);
  assert(calls.every(call => !call.url.includes("test-client-id")));
  assert.deepEqual(sleeps, [1000, 2000]);
  let deniedCalls = 0;
  await assert.rejects(frostRequest("https://frost.met.no/sources/v0.jsonld", "test-client-id",
    async () => { deniedCalls++; return new Response("", { status: 401 }); }), /HTTP 401/);
  assert.equal(deniedCalls, 1);
});

test("weather corrections preserve the first source snapshot and concurrent updates and reruns are safe", async () => {
  const table = new MemoryTable();
  const store = new WeatherStore(table);
  const [first] = rows([entry([observation("min(air_temperature P1D)", -3)])]);
  assert.equal(await store.save(first), true);
  assert.equal(await store.save(first), false);
  const [corrected] = rows([entry([observation("min(air_temperature P1D)", -2, { qualityCode: 1 })])]);
  table.conflict = true;
  assert.equal(await store.save({ ...corrected, retrievedAt: "2027-01-05T10:00:00Z" }), true);
  const saved = await table.getEntity(first.partitionKey, first.rowKey);
  assert.equal(saved.value, -2);
  assert.equal(saved.originalRawJson, first.rawJson);
  assert.equal(saved.rawJson, corrected.rawJson);
  assert.equal(saved.firstRetrievedAt, first.retrievedAt);
  assert.equal(table.entries.size, 1);
});

test("daily worker backfills measured rows idempotently and does not invent records for missing stations or days", async () => {
  const table = new MemoryTable();
  const store = new WeatherStore(table);
  const fetcher = async url => Response.json({ data: url.includes("/sources/")
    ? stations.map(station => ({ id: station.id, name: station.name, masl: station.altitude }))
    : [entry([observation("min(air_temperature P1D)", -3), observation("sum(precipitation_amount P1D)", 0)])] });
  const options = { store, clientId: "test-client-id", now: new Date(retrievedAt), days: 7, fetcher };
  const first = await updateWeather(options);
  const second = await updateWeather(options);
  assert.equal(first.saved, 2);
  assert.equal(second.saved, 0);
  assert.equal(first.from, "2026-12-28");
  assert.equal(first.to, "2027-01-03");
  assert.equal((await store.status()).observations, 2);
  const before = structuredClone(table.entries);
  await assert.rejects(updateWeather({ ...options, fetcher: async url => url.includes("/sources/")
    ? fetcher(url) : new Response("", { status: 404 }) }), /ingen dagsmålinger/i);
  assert.deepEqual(table.entries, before);
});

test("internal weather snapshot reader validates queries, exports originals, and HTTP API routes stay private", async () => {
  const [row] = rows([entry([observation("min(air_temperature P1D)", 4, { qualityCode: 7 })])]);
  let reads = 0;
  const store = {
    list: async (station, from, to) => { reads++; assert.equal(station, "SN82110"); return [{
      ...row, originalRawJson: row.rawJson, firstRetrievedAt: retrievedAt,
    }]; },
    metadata: async () => ({ metadataJson: JSON.stringify({ masl: 20 }) }),
    status: async () => ({ completedAt: retrievedAt }),
  };
  const handler = createWeatherHandler(store, () => new Date(retrievedAt));
  assert.equal((await handler({ method: "POST", query: {} })).status, 405);
  for (const query of [{ station: "SN82110' or true" }, { days: "10000" }, { year: "2090" }]) {
    assert.equal((await handler({ method: "GET", query })).status, 400);
  }
  assert.equal(reads, 0);
  const normal = await handler({ method: "GET", query: {} });
  assert.equal(normal.status, 200);
  assert.equal(normal.body.samples[0].value, null);
  assert.equal(normal.body.samples[0].qualityCode, 7);
  assert.equal(normal.body.samples[0].original, undefined);
  const exported = await handler({ method: "GET", query: { download: "1" } });
  assert.deepEqual(exported.body.samples[0].original, JSON.parse(row.rawJson));
  const future = await handler({ method: "GET", query: { year: "2028" } });
  assert.equal(future.body.range.future, true);
  assert.equal(future.body.samples.length, 0);
  const config = JSON.parse(await readFile(new URL("../staticwebapp.config.json", import.meta.url)));
  const route = path => config.routes.find(item => item.route === path ||
    (item.route.endsWith("*") && path.startsWith(item.route.slice(0, -1))));
  assert.deepEqual(route("/api/weather").allowedRoles, ["family"]);
  assert.deepEqual(route("/weather-data/SN82110.json").allowedRoles, ["anonymous"]);
  assert.deepEqual(route("/api/archive/task").allowedRoles, ["family"]);
  const unavailable = createWeatherHandler({ ...store, list: async () => { throw new Error("SECRET CONNECTION"); } });
  const failure = await unavailable({ method: "GET", query: {} });
  assert.equal(failure.status, 503);
  assert(!JSON.stringify(failure.body).includes("SECRET"));
});
test("static weather views preserve station, period, uncertainty and original exports without database calls", () => {
  const sample = { date: "2027-01-03", metric: "min", value: null, qualityCode: 7,
    original: { value: 4 }, latest: { value: 4 }, sourceUrl: "https://frost.met.no/" };
  const body = { version: 1, station: stations[0], stations, samples: [sample], range: {},
    lastCompletedAt: retrievedAt, stationMetadata: { masl: 20 } };
  const files = snapshotFiles([body, { ...body, samples: [sample, { ...sample, date: "2026-12-01" }] }]);
  assert.equal(files.full.samples.length, 2);
  assert.deepEqual(files.full.samples[1].original, { value: 4 });
  assert.equal(files.compact.samples[1].original, undefined);
  const view = weatherView(files.compact, new URLSearchParams("days=14"), new Date(retrievedAt));
  assert.equal(view.range.days, 14);
  assert.equal(view.samples.length, 1);
  assert.equal(view.samples[0].value, null);
  assert.equal(view.station.id, "SN82110");
  const future = weatherView(files.full, new URLSearchParams("year=2027"), new Date("2026-12-30T10:00:00Z"));
  assert.equal(future.range.future, true);
  assert.deepEqual(future.samples, []);
  assert.throws(() => weatherView(files.compact, new URLSearchParams("days=10000")), /Ugyldig/);
  assert.throws(() => snapshotFiles([{ ...body, station: { id: "private-garden" } }]), /Invalid/);
});
test("snapshot publication writes compact and original files for public stations and retains history", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hage-weather-verification-"));
  const [row] = rows([entry([observation("min(air_temperature P1D)", -3)])]);
  const samples = [row, { ...row, date: "2026-12-01" }].map(sample => ({
    ...sample, originalRawJson: sample.rawJson, firstRetrievedAt: sample.retrievedAt,
  }));
  const store = {
    list: async (station, from, to) => station === stations[0].id
      ? samples.filter(sample => sample.date >= from && sample.date <= to) : [],
    metadata: async () => ({ metadataJson: JSON.stringify({ masl: 20 }) }),
    status: async () => ({ completedAt: retrievedAt }),
  };
  try {
    await publishWeatherSnapshot(store, directory, new Date(retrievedAt));
    assert.deepEqual((await readdir(directory)).sort(), stations.flatMap(station =>
      [`${station.id}.json`, `${station.id}-originals.json`]).sort());
    const full = JSON.parse(await readFile(join(directory, `${stations[0].id}-originals.json`)));
    const compact = JSON.parse(await readFile(join(directory, `${stations[0].id}.json`)));
    assert.deepEqual(full.samples.map(sample => sample.date), ["2026-12-01", "2027-01-03"]);
    assert.deepEqual(full.samples[0].original, JSON.parse(row.rawJson));
    assert.equal(compact.samples[0].original, undefined);
    assert.equal(compact.stationMetadata, undefined);
    assert.deepEqual(full.stations.map(station => station.id), stations.map(station => station.id));
    await publishWeatherSnapshot(store, directory, new Date(retrievedAt));
    assert.deepEqual(JSON.parse(await readFile(join(directory, `${stations[0].id}-originals.json`))), full);
  } finally {
    await rm(directory, { recursive: true });
  }
});

test("live weather table preserves original and corrected measurements", {
  skip: !process.env.ARCHIVE_STORAGE_CONNECTION_STRING,
}, async () => {
  const store = new WeatherStore();
  const partitionKey = `verification-${randomUUID()}`;
  const [original] = rows([entry([observation("sum(precipitation_amount P1D)", 1)])]);
  const first = { ...original, partitionKey };
  try {
    assert.equal(await store.save(first), true);
    assert.equal(await store.save(first), false);
    const [changed] = rows([entry([observation("sum(precipitation_amount P1D)", 2)])]);
    await store.save({ ...changed, partitionKey });
    const saved = await store.table.getEntity(partitionKey, first.rowKey);
    assert.equal(saved.value, 2);
    assert.equal(saved.originalRawJson, first.rawJson);
    assert.equal(saved.rawJson, changed.rawJson);
    assert.equal(saved.firstRetrievedAt, first.retrievedAt);
  } finally {
    try { await store.table.deleteEntity(partitionKey, first.rowKey); }
    catch (error) { if (error.statusCode !== 404) throw error; }
  }
});
