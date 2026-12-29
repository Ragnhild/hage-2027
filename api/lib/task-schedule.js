const DAY = 86400000;
const fail = (message) => { throw Object.assign(new Error(message), { status: 400 }); };
function date(value) {
  if (value === "") return "";
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) ||
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) fail("Ugyldig dato i tidslinjen.");
  return value;
}
function addDays(value, days) {
  return new Date(Date.parse(`${value}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}
function todayISO(now) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en", { timeZone: "Europe/Oslo",
    year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function scheduleFields(body, previous = {}, now = new Date()) {
  const fields = {};
  for (const key of ["plannedStart", "plannedEnd", "earliestStart", "actualStart", "actualEnd"]) {
    fields[key] = date(body[key] === undefined ? previous[key] || "" : body[key]);
  }
  for (const key of ["dateLocked", "conditionsRequired", "conditionsReady"]) {
    fields[key] = body[key] === undefined ? previous[key] || false : body[key];
    if (typeof fields[key] !== "boolean") fail("Ugyldig tidslinjevalg.");
  }
  const suppliedDuration = body.durationDays === undefined ? previous.durationDays : body.durationDays;
  fields.durationDays = suppliedDuration === null || suppliedDuration === undefined
    ? fields.plannedStart && fields.plannedEnd
      ? Math.round((Date.parse(fields.plannedEnd) - Date.parse(fields.plannedStart)) / DAY) + 1 : 1
    : suppliedDuration;
  if (!Number.isInteger(fields.durationDays) || fields.durationDays < 1 || fields.durationDays > 366) {
    fail("Varighet må være mellom 1 og 366 dager.");
  }
  if (fields.plannedStart && fields.plannedEnd && fields.plannedEnd < fields.plannedStart) fail("Planlagt slutt må være etter eller lik start.");
  if (fields.dateLocked && !fields.plannedStart && !fields.plannedEnd && !body.dueDate) fail("En fastlåst oppgave må ha et planlagt tidsrom.");
  const today = todayISO(now);
  if (!body.completed && body.actualEnd) fail("Merk oppgaven ferdig når du registrerer en faktisk ferdigdato.");
  if (body.completed && !previous.completed && !fields.actualEnd) fields.actualEnd = today;
  if (!body.completed) fields.actualEnd = "";
  if (fields.actualStart > today || fields.actualEnd > today) fail("Faktiske datoer kan ikke ligge i fremtiden.");
  if (fields.actualStart && fields.actualEnd && fields.actualEnd < fields.actualStart) fail("Faktisk slutt må være etter eller lik oppstart.");
  const start = fields.plannedStart || (fields.plannedEnd ? addDays(fields.plannedEnd, 1 - fields.durationDays)
    : body.dueDate ? addDays(body.dueDate, 1 - fields.durationDays) : "");
  const end = fields.plannedEnd || (start ? addDays(start, fields.durationDays - 1) : "");
  const previousDuration = previous.durationDays || 1;
  const previousStart = previous.plannedStart || (previous.plannedEnd ? addDays(previous.plannedEnd, 1 - previousDuration)
    : previous.dueDate ? addDays(previous.dueDate, 1 - previousDuration) : "");
  const previousEnd = previous.plannedEnd || (previousStart ? addDays(previousStart, previousDuration - 1) : "");
  fields.baselineStart = previous.baselineStart || previousStart || start;
  fields.baselineEnd = previous.baselineEnd || previousEnd || end;
  return fields;
}
module.exports = { scheduleFields };
