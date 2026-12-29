import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const require = createRequire(import.meta.url);
const { WeatherStore } = require("../api/lib/weather-store");
const { stations, metrics, todayISO, addDays, observationRows, frostRequest } = require("../api/lib/weather-model");

export async function updateWeather({ store, clientId, days = 7, now = new Date(), fetcher = fetch, pause }) {
  if (!Number.isInteger(days) || days < 1 || days > 366) throw new Error("Dager må være mellom 1 og 366.");
  const to = addDays(todayISO(now), -1);
  const from = addDays(to, 1 - days);
  const sourceUrl = new URL("https://frost.met.no/sources/v0.jsonld");
  sourceUrl.searchParams.set("ids", stations.map(station => station.id).join(","));
  const stationData = await frostRequest(sourceUrl.href, clientId, fetcher, pause);
  if (stations.some(station => !stationData.some(item => item.id === station.id))) {
    throw new Error("MET returnerte ikke metadata for alle målestasjonene.");
  }
  let saved = 0;
  let observations = 0;
  for (let start = from; start <= to; start = addDays(start, 31)) {
    const end = [addDays(start, 30), to].sort()[0];
    const url = new URL("https://frost.met.no/observations/v0.jsonld");
    url.searchParams.set("sources", stations.map(station => station.id).join(","));
    url.searchParams.set("elements", Object.keys(metrics).join(","));
    url.searchParams.set("referencetime", `${start}/${addDays(end, 1)}`);
    const data = await frostRequest(url.href, clientId, fetcher, pause);
    const rows = observationRows(data, start, end, now.toISOString(), url.href);
    for (const row of rows) {
      if (await store.save(row)) saved++;
      observations++;
    }
  }
  if (!observations) throw new Error("MET hadde ingen dagsmålinger for perioden. Ingen tomme målinger er lagret.");
  await store.complete(stationData, { completedAt: now.toISOString(), from, to, observations });
  return { from, to, stations: stations.length, observations, saved };
}

async function main() {
  let table;
  if (process.env.AZURE_STORAGE_ACCESS_TOKEN) {
    const { TableClient } = createRequire(new URL("../api/package.json", import.meta.url))("@azure/data-tables");
    const expiresOnTimestamp = Number(process.env.AZURE_STORAGE_TOKEN_EXPIRES_AT) * 1000;
    if (!Number.isFinite(expiresOnTimestamp) || expiresOnTimestamp <= Date.now()) throw new Error("Azure storage token er utløpt.");
    table = new TableClient("https://hage2027archive.table.core.windows.net", "weather", {
      getToken: async () => ({ token: process.env.AZURE_STORAGE_ACCESS_TOKEN, expiresOnTimestamp }),
    });
  }
  const result = await updateWeather({ store: new WeatherStore(table), clientId: process.env.FROST_CLIENT_ID,
    days: Number(process.argv[2] || 7) });
  console.log(JSON.stringify(result));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
