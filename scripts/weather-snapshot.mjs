import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { WEATHER_STATIONS } from "../weather-data.js";
const require = createRequire(import.meta.url);
const { WeatherStore } = require("../api/lib/weather-store");
const { createWeatherHandler } = require("../api/lib/weather-handler");
const { stations } = require("../api/lib/weather-model");

export function snapshotFiles(payloads) {
  const raw = payloads[0];
  if (!raw || !WEATHER_STATIONS.includes(raw.station?.id) || payloads.some(body => body.version !== 1 || body.station?.id !== raw.station.id ||
      !Array.isArray(body.samples))) throw new Error("Invalid weather snapshot.");
  const samples = new Map();
  for (const body of payloads) for (const sample of body.samples) samples.set(`${sample.date}-${sample.metric}`, sample);
  const { range, ...common } = raw;
  const full = { ...common, stations: raw.stations.filter(station => WEATHER_STATIONS.includes(station.id)),
    samples: [...samples.values()].sort((a, b) => `${a.date}-${a.metric}`.localeCompare(`${b.date}-${b.metric}`)) };
  const { stationMetadata, ...compact } = full;
  compact.samples = full.samples.map(({ original, latest, sourceUrl, ...sample }) => sample);
  return { compact, full };
}
export async function writeSnapshot(station, files, directory = join("dist", "weather-data")) {
  await mkdir(directory, { recursive: true });
  for (const [suffix, body] of [["", files.compact], ["-originals", files.full]]) {
    await writeFile(join(directory, `${station}${suffix}.json`), JSON.stringify(body));
  }
}
export async function publishWeatherSnapshot(store, directory, now = new Date()) {
  const handler = createWeatherHandler(store, () => now);
  for (const station of stations) {
    const payloads = [];
    for (const query of [{ days: "366" }, { year: "2026" }, { year: "2027" }]) {
      const result = await handler({ method: "GET", query: { ...query, station: station.id, download: "1" } });
      if (result.status !== 200) throw new Error("Weather snapshot could not be generated.");
      payloads.push(result.body);
    }
    await writeSnapshot(station.id, snapshotFiles(payloads), directory);
  }
}
async function main() {
  let table;
  if (process.env.AZURE_STORAGE_ACCESS_TOKEN) {
    const { TableClient } = createRequire(new URL("../api/package.json", import.meta.url))("@azure/data-tables");
    const expiresOnTimestamp = Number(process.env.AZURE_STORAGE_TOKEN_EXPIRES_AT) * 1000;
    if (!Number.isFinite(expiresOnTimestamp) || expiresOnTimestamp <= Date.now()) throw new Error("Azure storage token expired.");
    table = new TableClient("https://hage2027archive.table.core.windows.net", "weather", {
      getToken: async () => ({ token: process.env.AZURE_STORAGE_ACCESS_TOKEN, expiresOnTimestamp })
    });
  }
  await publishWeatherSnapshot(new WeatherStore(table));
  console.log("Published three public weather snapshots; private archive data was not read.");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
