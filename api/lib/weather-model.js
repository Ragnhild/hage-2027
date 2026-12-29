const DAY = 86400000;
const stations = [
  { id: "SN82110", name: "Valnesfjord", municipality: "Fauske", altitude: 20, metrics: ["min", "max", "rain"] },
  { id: "SN82840", name: "Strøksnes–Hestvika", municipality: "Sørfold", altitude: 27, metrics: ["rain"] },
  { id: "SN82130", name: "Rv80 Nordvika", municipality: "Fauske", altitude: 5, metrics: ["min", "max"] },
];
const metrics = {
  "min(air_temperature P1D)": { key: "min", offset: "PT18H", unit: "degC", hours: 18 },
  "max(air_temperature P1D)": { key: "max", offset: "PT18H", unit: "degC", hours: 18 },
  "sum(precipitation_amount P1D)": { key: "rain", offset: "PT6H", unit: "mm", hours: 6 },
};
function todayISO(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en", { timeZone: "Europe/Oslo",
    year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function validDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}
function addDays(value, days) {
  return new Date(Date.parse(`${value}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}
function dayCount(from, to) {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
}
function observationRows(data, from, to, retrievedAt, sourceUrl) {
  const selected = new Map();
  for (const entry of data) {
    const station = stations.find(item => item.id === entry.sourceId?.split(":")[0]);
    const date = entry.referenceTime?.slice(0, 10);
    if (!station || !validDate(date) || date < from || date > to ||
        Date.parse(entry.referenceTime) !== Date.parse(`${date}T00:00:00Z`)) continue;
    for (const observation of entry.observations || []) {
      const metric = metrics[observation.elementId];
      if (!metric || observation.timeResolution !== "P1D" || observation.timeOffset !== metric.offset ||
          observation.unit !== metric.unit || !Number.isFinite(observation.value)) continue;
      if (metric.key !== "rain" && observation.level &&
          (observation.level.levelType !== "height_above_ground" || observation.level.unit !== "m" ||
            observation.level.value !== 2)) continue;
      const qualityCode = Number.isInteger(observation.qualityCode) ? observation.qualityCode : -1;
      const usable = [-1, 0, 1, 2, 4, 5].includes(qualityCode) &&
        (metric.key === "rain" ? observation.value >= 0 : observation.value >= -90 && observation.value <= 65);
      const periodEnd = new Date(Date.parse(entry.referenceTime) + metric.hours * 3600000).toISOString();
      const periodStart = new Date(Date.parse(periodEnd) - DAY).toISOString();
      const row = {
        partitionKey: station.id, rowKey: `${date}-${metric.key}`, date, metric: metric.key,
        value: observation.value, usable, unit: metric.unit, qualityCode,
        sourceId: entry.sourceId, referenceTime: entry.referenceTime,
        periodStart, periodEnd, timeOffset: metric.offset, retrievedAt, sourceUrl,
        rawJson: JSON.stringify({ sourceId: entry.sourceId, referenceTime: entry.referenceTime, observation }),
      };
      const key = `${row.partitionKey}/${row.rowKey}`;
      const rank = [0, 1, 2, 4, 5, -1, 6, 7].indexOf(qualityCode);
      const previous = selected.get(key);
      if (!previous || (usable && !previous.usable) ||
          (usable === previous.usable && rank < previous.rank) ||
          (usable === previous.usable && rank === previous.rank && row.rawJson < previous.rawJson)) {
        selected.set(key, { ...row, rank });
      }
    }
  }
  return [...selected.values()].map(({ rank, ...row }) => row);
}
async function frostRequest(url, clientId, fetcher = fetch, pause = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  clientId = typeof clientId === "string" ? clientId.trim() : "";
  if (!clientId || !/^[\w-]{8,200}$/.test(clientId)) throw new Error("FROST_CLIENT_ID mangler eller er ugyldig.");
  for (let attempt = 0; attempt < 3; attempt++) {
    let response;
    try {
      response = await fetcher(url, { headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:`).toString("base64")}`,
        "User-Agent": "Hage2027/1.0 (https://github.com/Ragnhild/hage-2027)",
      }, signal: AbortSignal.timeout(30000) });
    } catch {
      if (attempt === 2) throw new Error("MET kunne ikke nås etter tre forsøk.");
      await pause(1000 * (attempt + 1));
      continue;
    }
    if ([429, 500, 502, 503, 504].includes(response.status) && attempt < 2) {
      await pause(1000 * (attempt + 1));
      continue;
    }
    if (response.status === 404) return [];
    if (!response.ok) throw new Error(`MET svarte HTTP ${response.status}.`);
    const body = await response.json();
    if (!Array.isArray(body.data)) throw new Error("MET returnerte et ukjent dataformat.");
    return body.data;
  }
}
module.exports = { stations, metrics, todayISO, validDate, addDays, dayCount, observationRows, frostRequest };
