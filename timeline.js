import { YEAR, monthNames, milestones, expectations, todayISO, addDays, daysBetween,
  forecastTasks, viewRange, intervalColumns } from "./timeline-model.js";

const $ = (selector) => document.querySelector(selector);
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
};
const shortDate = (date) => new Intl.DateTimeFormat("nb-NO", { day: "numeric", month: "short",
  ...(Number(date.slice(0, 4)) !== YEAR ? { year: "numeric" } : {}) })
  .format(new Date(`${date}T12:00:00Z`));
const rangeText = (range) => range ? `${shortDate(range.start)}–${shortDate(range.end)}` : "Ikke tidfestet";

export function createTimeline(editTask) {
  let tasks = [];
  let signedIn = false;
  let month = null;
  let weekStart = "";
  let selectedPlace = "";
  for (const [index, name] of monthNames.entries()) {
    const option = node("option", name);
    option.value = String(index);
    $("#timeline-month").append(option);
  }
  function selectMonth(index) { month = index; weekStart = ""; render(); }
  function action(text, handler, className = "secondary") {
    const button = node("button", text, className);
    button.type = "button";
    button.addEventListener("click", handler);
    return button;
  }
  function bar(row, range, cells, className, label) {
    const position = intervalColumns(range, cells);
    if (!position) return;
    const value = node("div", undefined, `timeline-bar ${className}`);
    value.style.gridColumn = `${position.first} / span ${position.span}`;
    value.title = `${label}: ${rangeText(range)}${position.clipped ? " (fortsetter utenfor visningen)" : ""}`;
    value.setAttribute("aria-label", value.title);
    row.append(value);
  }
  function track(title, ranges, cells, details, onClick) {
    const row = node("div", undefined, "timeline-row");
    const heading = node("div", undefined, "timeline-label");
    heading.append(onClick ? action(title, onClick, "timeline-task-link") : node("strong", title));
    if (details) heading.append(node("small", details));
    const lines = node("div", undefined, "timeline-tracks");
    lines.style.gridTemplateColumns = `repeat(${cells.length}, minmax(0, 1fr))`;
    lines.style.backgroundSize = `${100 / cells.length}% 100%`;
    for (const [range, className, label] of ranges) bar(lines, range, cells, className, label);
    row.append(heading, lines);
    $("#timeline-chart").append(row);
  }
  function render() {
    const today = todayISO();
    const view = viewRange(month, weekStart);
    const isYear = month === null;
    const cells = isYear ? monthNames.map((name, index) => ({ ...viewRange(index), name, index }))
      : Array.from({ length: daysBetween(view.start, view.end) + 1 }, (_, index) => {
        const date = addDays(view.start, index);
        return { start: date, end: date, name: date.slice(8), index };
      });
    $("#timeline-month").value = isYear ? "" : String(month);
    $("#timeline-heading").textContent = isYear ? `Hele ${YEAR}` : weekStart
      ? `${shortDate(view.start)}–${shortDate(view.end)} ${YEAR}` : `${monthNames[month]} ${YEAR}`;
    $("#timeline-zoom-out").disabled = isYear;
    $("#timeline-previous").disabled = isYear || (weekStart ? view.start === `${YEAR}-01-01` : month === 0);
    $("#timeline-next").disabled = isYear || (weekStart ? view.end === `${YEAR}-12-31` : month === 11);
    $("#timeline-description").textContent = isYear
      ? "Klikk på en måned for å zoome inn. Milepælene er foreløpige sesongvinduer, ikke fastsatte dyrkingsdatoer."
      : weekStart ? "Ukevisning. Klikk på en oppgave for å endre tidsrom eller registrere fremdrift."
        : "Klikk på en uke nedenfor for mer detalj. Pilene bytter måned.";
    $("#timeline-weeks").replaceChildren();
    if (!isYear && !weekStart) {
      for (let date = view.start; date <= view.end; date = addDays(date, 7)) {
        const start = date;
        const end = [addDays(start, 6), `${YEAR}-12-31`].sort()[0];
        $("#timeline-weeks").append(action(`${shortDate(start)}–${shortDate(end)}`, () => {
          weekStart = start;
          render();
        }));
      }
    }
    const chart = $("#timeline-chart");
    chart.replaceChildren();
    chart.classList.toggle("timeline-year-view", isYear);
    chart.style.minWidth = isYear ? "0" : weekStart ? "560px" : `${190 + cells.length * 30}px`;
    const header = node("div", undefined, "timeline-row timeline-axis");
    header.append(node("div", "Milepæler og oppgaver", "timeline-label"));
    const axis = node("div", undefined, "timeline-cells");
    axis.style.gridTemplateColumns = `repeat(${cells.length}, minmax(0, 1fr))`;
    for (const cell of cells) {
      if (isYear) {
        const button = action("", () => selectMonth(cell.index), "timeline-month-link");
        button.setAttribute("aria-label", cell.name);
        button.append(node("span", cell.name.slice(0, 3), "timeline-month-long"),
          node("span", String(cell.index + 1), "timeline-month-short"));
        axis.append(button);
      } else axis.append(node("span", cell.name));
    }
    header.append(axis);
    chart.append(header);
    const forecasts = forecastTasks(tasks, today).filter((item) => !selectedPlace || item.task.place === selectedPlace);
    const envelope = (ranges) => ranges.length ? { start: ranges.map((range) => range.start).sort()[0],
      end: ranges.map((range) => range.end).sort().at(-1) } : null;
    for (const [index, item] of milestones.entries()) {
      const members = forecasts.filter((row) => row.task.phase === index + 1);
      const forecast = envelope(members.map((row) => row.forecast).filter(Boolean));
      const actual = envelope(members.map((row) => row.actual).filter(Boolean));
      if ([item, forecast, actual].some((range) => intervalColumns(range, cells))) {
        track(item.name, [[item, "timeline-season", "Foreløpig sesongvindu"],
          [forecast, "timeline-forecast", "Forventet spenn for tidfestede oppgaver"],
          [actual, "timeline-actual", "Registrerte datoer i fasen"]], cells,
        members.length ? `${members.length} oppgaver · ${forecast ? rangeText(forecast) : "venter på tidfesting"}`
          : "Foreløpig sesongvindu", () => selectMonth(Number((forecast?.start?.startsWith(`${YEAR}-`)
            ? forecast.start : item.start).slice(5, 7)) - 1));
      }
    }
    const notVisible = [];
    for (const item of forecasts) {
      const { task, baseline, forecast, actual, shiftedDays, warnings } = item;
      const summary = [task.place, forecast ? `Forventet ${rangeText(forecast)}` : "Mangler tidsrom",
        shiftedDays ? `${Math.abs(shiftedDays)} dager ${shiftedDays > 0 ? "senere" : "tidligere"}` : "",
        ...warnings].filter(Boolean).join(" · ");
      if (![baseline, forecast, actual].some((range) => intervalColumns(range, cells))) {
        notVisible.push(item);
        continue;
      }
      track(task.name, [[baseline, "timeline-baseline", "Opprinnelig plan"],
        [forecast, "timeline-forecast", "Oppdatert forventning"], [actual, "timeline-actual", actual?.startOnly
          ? "Registrert oppstart" : actual?.finishOnly ? "Registrert fullføring" : "Faktisk tidsrom"]],
      cells, summary, () => editTask(task));
    }
    $("#timeline-unscheduled").replaceChildren();
    for (const item of notVisible) {
      const range = item.forecast || item.baseline || item.actual;
      const button = action(`${item.task.name} · ${range ? `Utenfor visningen: ${rangeText(range)}` : "Ikke tidfestet"}`,
        () => editTask(item.task));
      $("#timeline-unscheduled").append(button);
    }
    $("#timeline-access").textContent = signedIn
      ? `${forecasts.length} delte oppgaver i utvalget. Prognosen beregnes fra registrert fremdrift, ikke fra værprognoser.`
      : "Logg inn i familierommet for å se egne oppgaver. Sesongoversikten kan brukes uten innlogging.";
    $("#timeline-expectations").replaceChildren(node("h4", isYear ? "Et helt år, med rom for endringer"
      : `Hva kan vi forvente i ${monthNames[month].toLowerCase()}?`), node("p", isYear
      ? "Kartlegg før dere kjøper, tilpass såing og utplanting til lokale forhold, og dokumenter sesongen mens den skjer. Zoom inn på en måned for konkrete forventninger."
      : expectations[month]), node("p", "Dette er forslag og forventninger — ikke registrerte observasjoner, målinger eller avlinger.", "muted"));
  }
  $("#timeline-year").addEventListener("click", () => { month = null; weekStart = ""; render(); });
  $("#timeline-zoom-out").addEventListener("click", () => {
    if (weekStart) weekStart = "";
    else month = null;
    render();
  });
  $("#timeline-month").addEventListener("change", (event) => selectMonth(event.target.value === "" ? null : Number(event.target.value)));
  $("#timeline-place").addEventListener("change", (event) => { selectedPlace = event.target.value; render(); });
  for (const [selector, direction] of [["#timeline-previous", -1], ["#timeline-next", 1]]) {
    $(selector).addEventListener("click", () => {
      if (weekStart) {
        weekStart = addDays(weekStart, 7 * direction);
        weekStart = [weekStart, `${YEAR}-01-01`].sort().at(-1);
        weekStart = [weekStart, `${YEAR}-12-31`].sort()[0];
        month = Number(weekStart.slice(5, 7)) - 1;
      } else month = Math.min(11, Math.max(0, month + direction));
      render();
    });
  }
  render();
  return {
    update(newTasks, authenticated = false) {
      tasks = newTasks;
      signedIn = authenticated;
      const places = [...new Set(tasks.map((task) => task.place))].sort((a, b) => a.localeCompare(b, "nb"));
      $("#timeline-place").replaceChildren(node("option", "Alle hager"));
      $("#timeline-place").options[0].value = "";
      for (const place of places) {
        const option = node("option", place);
        option.value = place;
        $("#timeline-place").append(option);
      }
      if (!places.includes(selectedPlace)) selectedPlace = "";
      $("#timeline-place").value = selectedPlace;
      render();
    }
  };
}
