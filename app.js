import { crops, season } from "./content.js";
import { places, readDiary, saveDiary, exportDiary, importDiary } from "./diary.js";

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

for (const item of season) {
  const card = element("article", "season-card");
  card.append(element("p", "eyebrow", item.period), element("h3", "", item.title), element("p", "", item.text));
  document.querySelector("#season-list").append(card);
}
for (const crop of crops) {
  const card = element("article", "crop-card");
  card.append(element("span", "pill", crop.status), element("h3", "", crop.name),
    element("p", "eyebrow", crop.place), element("p", "", crop.detail));
  document.querySelector("#crop-list").append(card);
}

const form = document.querySelector("#diary-form");
const message = document.querySelector("#message");
const entriesNode = document.querySelector("#entries");
const notify = (text) => { message.textContent = text; };
const today = new Date();
document.querySelector("#date").value = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
let entries = [];
let readable = true;
try {
  entries = readDiary(window.localStorage);
} catch {
  readable = false;
  notify("Dagboken kunne ikke leses. Eksisterende data overskrives ikke. Sjekk at nettleseren tillater lokal lagring.");
}

function persist(next) {
  if (!readable) {
    notify("Lagring er stoppet for å beskytte eksisterende data. Prøv å åpne siden i nettleseren du brukte sist.");
    return false;
  }
  try {
    entries = saveDiary(window.localStorage, next);
    render();
    return true;
  } catch (error) {
    notify(`Notatene ble ikke endret eller lagret. ${error.message}`);
    return false;
  }
}

function render() {
  const suggestions = [...new Set([...places, ...entries.map((entry) => entry.place)])].sort((a, b) => a.localeCompare(b, "nb"));
  document.querySelector("#diary-places").replaceChildren(...suggestions.map((place) => {
    const option = element("option");
    option.value = place;
    return option;
  }));
  entriesNode.replaceChildren();
  if (!entries.length) {
    entriesNode.append(element("p", "empty", readable
      ? "Dagboken er tom. Det første notatet trenger bare å være én setning."
      : "Lagrede notater er utilgjengelige. Ingen data er endret."));
  }
  const sorted = [...entries].sort((a, b) => b.date.localeCompare(a.date));
  for (const entry of sorted) {
    const article = element("article", "entry");
    const date = new Intl.DateTimeFormat("nb-NO", { dateStyle: "medium" }).format(new Date(`${entry.date}T12:00:00`));
    article.append(element("p", "entry-meta", `${date} · ${entry.place} · ${entry.kind}`), element("p", "entry-text", entry.text));
    const remove = element("button", "delete", "Slett notat");
    remove.type = "button";
    remove.setAttribute("aria-label", `Slett notat fra ${date}`);
    remove.addEventListener("click", () => {
      if (window.confirm("Slette dette notatet? Eksporter først hvis du vil beholde en kopi.") &&
          persist(entries.filter((item) => item.id !== entry.id))) notify("Notatet er slettet fra denne nettleseren.");
    });
    article.append(remove);
    entriesNode.append(article);
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const data = new FormData(form);
  const text = data.get("text").trim();
  if (!text) { notify("Skriv litt tekst før du lagrer."); return; }
  const entry = { id: crypto.randomUUID(), date: data.get("date"), place: data.get("place"), kind: data.get("kind"), text };
  if (persist([...entries, entry])) {
    form.elements.text.value = "";
    notify("Notatet er lagret i denne nettleseren. Eksporter for å ta sikkerhetskopi.");
  }
});

document.querySelector("#export").addEventListener("click", () => {
  if (!readable) { notify("Dagboken kunne ikke leses og kan derfor ikke eksporteres her."); return; }
  const url = URL.createObjectURL(new Blob([exportDiary(entries)], { type: "application/json" }));
  const link = element("a");
  link.href = url;
  link.download = `hage-2027-dagbok-${document.querySelector("#date").value || "backup"}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  notify("Eksporten er klargjort for nedlasting. Behold filen i ditt private arkiv.");
});

document.querySelector("#import").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 5_000_000) throw new Error("Filen er for stor. Maksimal størrelse er 5 MB.");
    const before = entries.length;
    const merged = importDiary(await file.text(), entries);
    if (persist(merged)) notify(`${merged.length - before} nye notater importert. Eksisterende notater er beholdt.`);
  } catch (error) {
    notify(`Importen ble ikke lagret. ${error.message}`);
  } finally {
    event.target.value = "";
  }
});
render();
