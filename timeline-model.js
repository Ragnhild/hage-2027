const DAY = 86400000;
export const YEAR = 2027;
export const monthNames = ["Januar", "Februar", "Mars", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Desember"];
export const milestones = [
  { name: "Frø og utstyr", start: "2027-01-01", end: "2027-01-31" },
  { name: "Hva vil vi dyrke?", start: "2027-02-01", end: "2027-03-31" },
  { name: "Såing og forberedelser", start: "2027-02-01", end: "2027-05-31" },
  { name: "Utplanting og stell", start: "2027-05-01", end: "2027-06-30" },
  { name: "Høsting og bilder", start: "2027-07-01", end: "2027-10-31" },
  { name: "Hageboka", start: "2027-11-01", end: "2027-12-31" },
];
export const expectations = [
  "Gå gjennom frø og utstyr, ta bilde av vekstlysene og mål bedene. Finn ut hvor vi får vann fra, og hva vi vil dyrke.",
  "Hvis vi velger chili, paprika, purre eller langsomme blomster, må vi sjekke såtid, lys og temperatur. Det er ikke bestemt at vi skal dyrke dem.",
  "Tomat kan være aktuelt å så inne hvis vi velger det. Såtidene må passe lyset og når plantene kan flyttes ut. Potte om ved behov.",
  "Se om det er tid for lysgroing av potetene, og vurder kålvekster hvis vi vil dyrke dem. Juster såplanen etter våren her.",
  "Gjør bed og åker klare når jorda passer. Begynn herding etter forholdene. Squash sås inne kort tid før utplanting; følg sortens anbefaling.",
  "Så gulrot direkte og sett poteter når jorda er laglig og varm nok. Plant ut etter lokal frostfare, og sjekk vann og plass i drivhuset.",
  "Følg med på vann, ugress og skadedyr. Hypp potetene ved behov. Ta bilder og noter innhøsting hvis noe er modent.",
  "Fortsett med stell og innhøsting etter modning. Ta bilder, noter avlingene og skriv ned oppskrifter vi vil ta vare på.",
  "Se hva som er klart til å høstes eller sankes, og hvordan det skal lagres. Ta vare på bilder, oppskrifter og målinger.",
  "Avslutt innhøstingen når det er tid for det, og gjør hagen klar for vinteren. Noter hva som gikk bra og hva vi vil endre.",
  "Se gjennom årets avlinger og notater. Velg bilder til hageboka, skriv på kapitlene og arbeid med illustrasjoner når det passer.",
  "Les gjennom bokutkastet og noter ideer til neste sesong. Ta vare på originalbilder og notater. Vi har ingen fast utgivelsesdato.",
];

export function todayISO(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Oslo", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
export function validDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}
export function addDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}
export function daysBetween(start, end) {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY);
}
export function plannedRange(task) {
  const duration = Number.isInteger(task.durationDays) && task.durationDays > 0 ? task.durationDays : 1;
  const start = validDate(task.plannedStart) ? task.plannedStart : "";
  const end = validDate(task.plannedEnd) ? task.plannedEnd : "";
  if (start || end) return { start: start || addDays(end, 1 - duration), end: end || addDays(start, duration - 1) };
  return validDate(task.dueDate) ? { start: addDays(task.dueDate, 1 - duration), end: task.dueDate } : null;
}
export function forecastTasks(tasks, today = todayISO()) {
  if (!validDate(today)) throw new Error("Ugyldig prognosedato.");
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const results = new Map();
  const active = new Set();
  function calculate(id) {
    if (results.has(id)) return results.get(id);
    const task = byId.get(id);
    if (!task || active.has(id)) return null;
    active.add(id);
    const planned = plannedRange(task);
    const baseline = validDate(task.baselineStart) && validDate(task.baselineEnd)
      ? { start: task.baselineStart, end: task.baselineEnd } : planned;
    const duration = Number.isInteger(task.durationDays) && task.durationDays > 0 ? task.durationDays
      : planned ? daysBetween(planned.start, planned.end) + 1 : 1;
    const warnings = [];
    const dependencies = (task.dependsOn || []).map((dep) => calculate(dep));
    const unresolved = dependencies.some((dep) => !dep?.forecast);
    const actualStart = validDate(task.actualStart) ? task.actualStart : "";
    const actualEnd = validDate(task.actualEnd) ? task.actualEnd : "";
    const actual = actualEnd ? { start: actualStart || actualEnd, end: actualEnd, finishOnly: !actualStart }
      : actualStart ? { start: actualStart, end: actualStart, startOnly: true } : null;
    let forecast = null;
    if (task.completed) {
      forecast = actualEnd ? { start: actualStart || actualEnd, end: actualEnd } : planned;
      if (!actualEnd) warnings.push("Ferdig, men faktisk ferdigdato er ikke registrert.");
    } else if (task.dateLocked && planned) {
      forecast = { ...planned };
      if (planned.end < today) warnings.push("Fastlåst tidsrom er passert; oppdater status eller planen.");
      if (dependencies.some((dep) => dep?.forecast?.end >= planned.start)) warnings.push("Fastlåst dato kolliderer med en forutsetning.");
      if (task.earliestStart && planned.start < task.earliestStart) warnings.push("Fastlåst dato er før tidligste tillatte start.");
    } else {
      let start = planned?.start || "";
      if (dependencies.length && !unresolved) {
        const latestEnd = dependencies.map((dep) => dep.forecast.end).sort().at(-1);
        const plannedEnds = dependencies.map((dep) => dep.planned?.end).filter(Boolean).sort();
        const gap = planned && plannedEnds.length
          ? Math.max(0, daysBetween(addDays(plannedEnds.at(-1), 1), planned.start)) : 0;
        start = addDays(latestEnd, gap + 1);
      }
      if (unresolved) warnings.push("En forutsetning mangler dato. Prognosen venter på tidfesting.");
      if (start && !unresolved && !(task.conditionsRequired && !task.conditionsReady && !planned)) {
        if (task.conditionsRequired && !task.conditionsReady && planned) start = [start, planned.start].sort().at(-1);
        if (validDate(task.earliestStart)) start = [start, task.earliestStart].sort().at(-1);
        if (actualStart) {
          forecast = { start: actualStart, end: [addDays(actualStart, duration - 1), today, start].sort().at(-1) };
        } else {
          start = [start, today].sort().at(-1);
          forecast = { start, end: addDays(start, duration - 1) };
        }
      } else if (actualStart) {
        forecast = { start: actualStart, end: [addDays(actualStart, duration - 1), today].sort().at(-1) };
      }
    }
    if (!task.completed && task.conditionsRequired && !task.conditionsReady) {
      warnings.push("Venter på bekreftede vær- eller jordforhold; flyttes ikke tidligere enn planen.");
    }
    const shiftedDays = forecast && planned ? daysBetween(planned.start, forecast.start) : 0;
    const result = { task, planned, baseline, forecast, actual, shiftedDays, warnings };
    results.set(id, result);
    active.delete(id);
    return result;
  }
  return tasks.map((task) => calculate(task.id));
}
export function viewRange(month = null, weekStart = "") {
  const start = weekStart || (month === null ? `${YEAR}-01-01` : `${YEAR}-${String(month + 1).padStart(2, "0")}-01`);
  const end = weekStart ? [addDays(weekStart, 6), `${YEAR}-12-31`].sort()[0]
    : month === null ? `${YEAR}-12-31` : new Date(Date.UTC(YEAR, month + 1, 0)).toISOString().slice(0, 10);
  return { start, end };
}
export function intervalColumns(range, cells) {
  if (!range || range.end < cells[0].start || range.start > cells.at(-1).end) return null;
  const first = cells.findIndex((cell) => cell.end >= range.start);
  const last = cells.findLastIndex((cell) => cell.start <= range.end);
  return { first: first + 1, span: last - first + 1, clipped: range.start < cells[0].start || range.end > cells.at(-1).end };
}
