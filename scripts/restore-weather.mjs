import { pathToFileURL } from "node:url";
import { WEATHER_STATIONS } from "../weather-data.js";
import { snapshotFiles, writeSnapshot } from "./weather-snapshot.mjs";
const source = "https://agreeable-forest-041f30210.8.azurestaticapps.net";

async function json(url, fetcher) {
  const response = await fetcher(url, { headers: { "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Weather snapshot unavailable (${response.status}).`);
  const body = await response.text();
  if (Buffer.byteLength(body) > 16 * 1024 * 1024) throw new Error("Weather snapshot is too large.");
  return JSON.parse(body);
}
function validate(station, compact, full) {
  snapshotFiles([compact]);
  snapshotFiles([full]);
  if (compact.station.id !== station || full.station.id !== station) throw new Error("Wrong weather station.");
  return { compact, full };
}
export async function restoreWeather(directory, fetcher = fetch) {
  for (const station of WEATHER_STATIONS) {
    let files;
    try {
      const [compact, full] = await Promise.all(["", "-originals"].map(suffix =>
        json(`${source}/weather-data/${station}${suffix}.json`, fetcher)));
      files = validate(station, compact, full);
    } catch {
      // Only the first migration reads the old public endpoint; subsequent builds retain published snapshots.
      try {
        const payloads = await Promise.all(["days=366", "year=2026", "year=2027"].map(range =>
          json(`${source}/api/weather?station=${station}&${range}&download=1`, fetcher)));
        files = snapshotFiles(payloads);
      } catch {
        const [compact, full] = await Promise.all(["", "-originals"].map(suffix =>
          json(`${source}/weather-data/${station}${suffix}.json`, fetcher)));
        files = validate(station, compact, full);
      }
    }
    await writeSnapshot(station, files, directory);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  restoreWeather().then(() => console.log("Retained public weather snapshots.")).catch(error => {
    console.error(error.message); process.exitCode = 1;
  });
}
