const { stations, todayISO, addDays, dayCount } = require("./weather-model");

function createWeatherHandler(store, clock = () => new Date()) {
  return async req => {
    const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
    if (req.method !== "GET") return { status: 405, headers: { ...headers, Allow: "GET" }, body: { error: "Bare lesing er tillatt." } };
    const query = req.query || {};
    const station = stations.find(item => item.id === (query.station || stations[0].id));
    const days = Number(query.days || 30);
    const year = query.year === undefined ? null : Number(query.year);
    if (!station || !Number.isInteger(days) || days < 1 || days > 366 ||
        (year !== null && (!Number.isInteger(year) || year < 2026 || year > Number(todayISO(clock()).slice(0, 4)) + 1)) ||
        (query.download !== undefined && query.download !== "1")) {
      return { status: 400, headers, body: { error: "Velg en gyldig målestasjon og periode." } };
    }
    const yesterday = addDays(todayISO(clock()), -1);
    const from = year === null ? addDays(yesterday, 1 - days) : `${year}-01-01`;
    const future = from > yesterday;
    const to = year === null ? yesterday : future ? `${year}-12-31` : [yesterday, `${year}-12-31`].sort()[0];
    try {
      const [rows, metadata, status] = await Promise.all([
        future ? [] : store.list(station.id, from, to), store.metadata(station.id), store.status(),
      ]);
      const source = metadata ? JSON.parse(metadata.metadataJson) : null;
      const samples = rows.map(row => ({
        date: row.date, metric: row.metric, value: row.usable ? row.value : null,
        unit: row.unit, qualityCode: row.qualityCode, sourceId: row.sourceId,
        referenceTime: row.referenceTime, periodStart: row.periodStart, periodEnd: row.periodEnd,
        retrievedAt: row.retrievedAt, firstRetrievedAt: row.firstRetrievedAt,
        ...(query.download === "1" ? { sourceUrl: row.sourceUrl,
          original: JSON.parse(row.originalRawJson), latest: JSON.parse(row.rawJson) } : {}),
      }));
      return { status: 200, headers, body: {
        version: 1, provider: "Meteorologisk institutt", providerUrl: "https://frost.met.no/",
        stations, station: { ...station, altitude: source?.masl ?? station.altitude },
        range: { from, to, future, days: future ? 0 : dayCount(from, to) }, samples,
        lastCompletedAt: status?.completedAt || null,
        ...(query.download === "1" && source ? { stationMetadata: source } : {}),
      } };
    } catch {
      return { status: 503, headers, body: { error: "Værloggen kunne ikke leses. Prøv igjen senere." } };
    }
  };
}
module.exports = { createWeatherHandler };
