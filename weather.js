import { WEATHER_STATIONS, weatherView } from "./weather-data.js";

const $ = selector => document.querySelector(selector);
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
};
const number = value => new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 2 }).format(value);
const date = value => new Intl.DateTimeFormat("nb-NO", { dateStyle: "medium", timeZone: "Europe/Oslo" })
  .format(new Date(`${value}T12:00:00Z`));
const instant = value => new Intl.DateTimeFormat("nb-NO", { dateStyle: "short", timeStyle: "short",
  timeZone: "Europe/Oslo" }).format(new Date(value));
const quality = code => code === 0 ? "Kontrollert" : code === 1 ? "Korrigert eller interpolert"
  : code === 6 ? "Modellverdi, ikke brukt" : code === 7 ? "Feil verdi, ikke brukt" : "Foreløpig eller usikker måling";
const period = sample => `${instant(sample.periodStart)}–${instant(sample.periodEnd)} · ${quality(sample.qualityCode)}`;

export function createWeather() {
  let requestVersion = 0;
  let data = null;
  const status = text => { $("#weather-status").textContent = text; };
  function query(download = false) {
    const params = new URLSearchParams();
    if ($("#weather-station").value) params.set("station", $("#weather-station").value);
    const selection = $("#weather-period").value;
    params.set(selection === "2027" ? "year" : "days", selection);
    if (download) params.set("download", "1");
    return params;
  }
  async function read(download = false) {
    const params = query(download);
    const station = params.get("station") || WEATHER_STATIONS[0];
    if (!WEATHER_STATIONS.includes(station)) throw new Error("Velg en gyldig målestasjon.");
    const response = await fetch(`./weather-data/${station}${download ? "-originals" : ""}.json`);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "Værloggen kunne ikke leses.");
    return weatherView(body, params);
  }
  function render() {
    const { station, range, samples } = data;
    const selected = station.id;
    $("#weather-station").replaceChildren(...data.stations.map(item => {
      const option = node("option", `${item.name} · ${item.municipality}`);
      option.value = item.id;
      return option;
    }));
    $("#weather-station").value = selected;
    $("#weather-source").textContent = `${station.name}, ${station.municipality} · ${station.altitude} moh. Dette er målinger fra stasjonen, ikke fra hagene våre.`;
    if (!station.metrics.includes("min") && !samples.some(item => item.metric === "min")) {
      $("#weather-source").textContent += " Her har vi nedbørdata; velg Valnesfjord eller Nordvika for temperatur.";
    } else if (!station.metrics.includes("rain") && !samples.some(item => item.metric === "rain")) {
      $("#weather-source").textContent += " Her har vi temperaturdata; velg Valnesfjord eller Strøksnes for nedbør.";
    }
    const byDate = new Map();
    for (const sample of samples) {
      const group = byDate.get(sample.date) || {};
      group[sample.metric] = sample;
      byDate.set(sample.date, group);
    }
    const latestDate = [...byDate.keys()].sort().at(-1);
    const latest = byDate.get(latestDate) || {};
    $("#weather-latest-date").textContent = latestDate ? `Siste måledøgn: ${date(latestDate)}`
      : range.future ? "Ingen målinger fra 2027 ennå." : "Ingen målinger lagret for denne perioden.";
    $("#weather-cards").replaceChildren();
    for (const [key, label, unit] of [["min", "Laveste temperatur", "°C"], ["max", "Høyeste temperatur", "°C"], ["rain", "Nedbør", "mm"]]) {
      const sample = latest[key];
      const card = node("div", undefined, "weather-card");
      card.append(node("strong", label), node("p", sample?.value !== null && sample?.value !== undefined
        ? `${number(sample.value)} ${unit}` : "Ikke tilgjengelig", "weather-value"),
      node("small", sample ? period(sample) : "Ingen måling for dette døgnet."));
      $("#weather-cards").append(card);
    }
    const usable = key => samples.filter(item => item.metric === key && item.value !== null);
    const rain = usable("rain");
    const lows = usable("min");
    const highs = usable("max");
    $("#weather-summary").textContent = [
      rain.length ? `Nedbør: ${number(rain.reduce((sum, item) => sum + item.value, 0))} mm fra ${rain.length} av ${range.days} måledøgn.` : "",
      lows.length ? `Lavest: ${number(Math.min(...lows.map(item => item.value)))} °C (${lows.length} måledøgn).` : "",
      highs.length ? `Høyest: ${number(Math.max(...highs.map(item => item.value)))} °C (${highs.length} måledøgn).` : "",
    ].filter(Boolean).join(" ");
    const body = $("#weather-history");
    body.replaceChildren();
    if (!range.future) {
      for (let value = range.to; value >= range.from; value = new Date(Date.parse(`${value}T00:00:00Z`) - 86400000).toISOString().slice(0, 10)) {
        const row = node("tr");
        const heading = node("th", date(value));
        heading.scope = "row";
        row.append(heading);
        for (const key of ["min", "max", "rain"]) {
          const sample = byDate.get(value)?.[key];
          const cell = node("td", sample?.value !== null && sample?.value !== undefined ? number(sample.value) : "–");
          cell.title = sample ? period(sample) : "Ingen måling lagret.";
          if (sample && sample.qualityCode !== 0) {
            cell.append(node("small", quality(sample.qualityCode), "weather-quality"));
          }
          row.append(cell);
        }
        body.append(row);
      }
    }
    status(data.lastCompletedAt ? `Sist hentet fra MET: ${instant(data.lastCompletedAt)}.`
      : "Ingen fullført henting er registrert ennå. Oppdater visningen om litt.");
    if (data.lastCompletedAt && Date.now() - Date.parse(data.lastCompletedAt) > 48 * 3600000) {
      status(`Siste henting var ${instant(data.lastCompletedAt)}. Værjobben har ikke oppdatert på over to døgn.`);
    }
    $("#weather-download").disabled = false;
  }
  async function refresh() {
    const version = ++requestVersion;
    $("#weather-refresh").disabled = true;
    $("#weather-download").disabled = true;
    try {
      const next = await read();
      if (version !== requestVersion) return;
      data = next;
      render();
    } catch (error) {
      if (version === requestVersion) status(error.message);
    } finally {
      if (version === requestVersion) $("#weather-refresh").disabled = false;
    }
  }
  $("#weather-station").addEventListener("change", refresh);
  $("#weather-period").addEventListener("change", refresh);
  $("#weather-refresh").addEventListener("click", refresh);
  $("#weather-download").addEventListener("click", async () => {
    $("#weather-download").disabled = true;
    try {
      const exported = await read(true);
      const url = URL.createObjectURL(new Blob([JSON.stringify(exported, null, 2)], { type: "application/json" }));
      const link = node("a");
      link.href = url;
      link.download = `hage-vaer-${exported.station.id}-${exported.range.from}-${exported.range.to}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status("Nedlastingen er klar. Filen inneholder målinger, kilder og både første og siste lagrede verdi fra MET.");
    } catch (error) { status(error.message); }
    finally { $("#weather-download").disabled = false; }
  });
  refresh();
}
