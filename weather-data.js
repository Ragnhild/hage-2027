export const WEATHER_STATIONS = ["SN82110", "SN82840", "SN82130"];
export function weatherView(snapshot, query, now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en", { timeZone: "Europe/Oslo",
    year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map(({ type, value }) => [type, value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const add = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  const yesterday = add(today, -1);
  const year = query.get("year");
  const days = Number(query.get("days") || 30);
  if (snapshot.version !== 1 || !WEATHER_STATIONS.includes(snapshot.station?.id) || !Array.isArray(snapshot.samples) ||
      !Number.isInteger(days) || days < 1 || days > 366 || (year !== null && year !== "2027")) throw new Error("Ugyldig værlogg.");
  const from = year ? `${year}-01-01` : add(yesterday, 1 - days);
  const future = from > yesterday;
  const to = !year ? yesterday : future ? `${year}-12-31` : [yesterday, `${year}-12-31`].sort()[0];
  return { ...snapshot, range: { from, to, future, days: future ? 0 : Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1 },
    samples: future ? [] : snapshot.samples.filter(sample => sample.date >= from && sample.date <= to) };
}
