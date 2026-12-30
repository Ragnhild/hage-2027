import { fileType, thumbnail, uploadBlocks, archiveUrl } from "./photo-upload.js";
import { downloadOriginal } from "./archive-download.js";
import { createTimeline } from "./timeline.js";
import { todayISO } from "./timeline-model.js";
import { createWeather } from "./weather.js";
import { filterHarvests, harvestTotals } from "./harvest-model.js";

const $ = (selector) => document.querySelector(selector);
const node = (tag, text, className) => {
  const value = document.createElement(tag);
  if (text !== undefined) value.textContent = text;
  if (className) value.className = className;
  return value;
};
const notify = (text) => { $("#archive-status").textContent = text; };
const isAzure = location.hostname === "agreeable-forest-041f30210.8.azurestaticapps.net";
let photos = [];
const records = { task: [], inventory: [], prompt: [], harvest: [] };
const drafts = { task: null, inventory: null, prompt: null, harvest: null };
let signedInUser = "";
const harvestNumber = value => new Intl.NumberFormat("nb-NO", { maximumSignificantDigits: 12 }).format(value);
const phases = ["Frø og utstyr", "Hva vil vi dyrke?", "Såing og forberedelser", "Utplanting og stell", "Høsting og bilder", "Hageboka"];
const timeline = createTimeline((task) => editRecord("task", task));
createWeather();
let busy = false;

async function api(path = "", method = "GET", body) {
  const response = await fetch(`/api/archive${path}`, { method,
    headers: { "X-Archive-Request": "1", ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || (response.status === 403
    ? "Du trenger en akseptert familieinvitasjon. Logg inn igjen etter at du har akseptert."
    : "Arkivet kunne ikke nås. Prøv igjen."));
  return data;
}
async function allPages(path) {
  let cursor = "";
  const items = [];
  do {
    const page = await api(`${path}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
    items.push(...page.items);
    cursor = page.cursor;
  } while (cursor);
  return items;
}
function button(text, action, className = "secondary") {
  const value = node("button", text, className);
  value.type = "button";
  value.addEventListener("click", async () => {
    value.disabled = true;
    try { await action(); } catch (error) { notify(error.message); }
    finally { value.disabled = false; }
  });
  return value;
}
function fields(form) { return Object.fromEntries(new FormData(form)); }
function photoFields(form) {
  const data = fields(form);
  return { date: data.date, place: data.place, caption: data.caption,
    photographer: data.photographer, favorite: form.elements.favorite.checked,
    bookCandidate: form.elements.bookCandidate.checked };
}
function label(text, input) {
  const value = node("label", text);
  value.append(input);
  return value;
}
function input(name, value, type = "text", maxLength = 120) {
  const field = node("input");
  Object.assign(field, { name, value: value || "", type, maxLength });
  if (name === "place") field.setAttribute("list", "archive-places");
  return field;
}
function checkbox(name, checked) {
  const field = input(name, "", "checkbox");
  field.checked = checked;
  return field;
}
function photoEditor(photo) {
  const form = node("form", undefined, "photo-edit");
  const caption = node("textarea");
  Object.assign(caption, { name: "caption", value: photo.caption, maxLength: 2000, rows: 3 });
  form.append(label("Dato (valgfri)", input("date", photo.date, "date")),
    label("Sted", input("place", photo.place)), label("Fotograf", input("photographer", photo.photographer)),
    label("Bildetekst", caption), label("Favoritt", checkbox("favorite", photo.favorite)),
    label("Kandidat til hageboka", checkbox("bookCandidate", photo.bookCandidate)));
  const save = node("button", "Lagre bildeopplysninger", "button");
  form.append(save);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      await api(`/photo/${photo.id}`, "PATCH", { ...photoFields(form), etag: photo.etag });
      await refresh();
      notify("Bildeopplysningene er lagret for alle.");
    } catch (error) { notify(error.message); }
    finally { save.disabled = false; }
  });
  return form;
}
function renderPhotos() {
  const gallery = $("#gallery");
  gallery.replaceChildren();
  const onlyBook = $("#book-filter").checked;
  const onlyFavorite = $("#favorite-filter").checked;
  for (const photo of [...photos].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    if ((onlyBook && !photo.bookCandidate) || (onlyFavorite && !photo.favorite)) continue;
    const card = node("article", undefined, "photo-card");
    if (photo.previewUrl) {
      const image = node("img");
      image.src = archiveUrl(photo.previewUrl).href;
      image.alt = photo.caption || photo.filename;
      image.loading = "lazy";
      image.addEventListener("error", () => { image.replaceWith(node("p", "Forhåndsvisningen kunne ikke hentes. Prøv igjen senere.", "empty")); }, { once: true });
      card.append(image);
    } else card.append(node("p", "Original bevart · ingen nettleserforhåndsvisning", "empty"));
    card.append(node("p", photo.mediaKind === "illustration" ? "AI-illustrasjon" : "Foto", "pill"),
      node("h3", photo.filename), node("p", [photo.date, photo.place, photo.photographer].filter(Boolean).join(" · "), "muted"),
      node("p", photo.caption, "entry-text"));
    if (photo.parentId) {
      card.append(node("p", `Redigert versjon av ${photos.find((p) => p.id === photo.parentId)?.filename || photo.parentId}`, "muted"));
    }
    card.append(button("Last ned originalfil", async () => {
      const data = await api(`/download/${photo.id}`);
      await downloadOriginal(data);
    }));
    if (!photo.parentId) card.append(button("Legg til redigert versjon", () => {
      $("#photo-upload").elements.parentId.value = photo.id;
      $("#photo-upload").elements.mediaKind.value = photo.mediaKind;
      $("#version-hint").textContent = `Redigert versjon knyttes til: ${photo.filename}. Originalen endres ikke.`;
      $("#photo-upload").scrollIntoView({ behavior: "smooth", block: "start" });
    }));
    const details = node("details");
    details.append(node("summary", `${photo.favorite ? "★ " : ""}${photo.bookCandidate ? "Bokkandidat · " : ""}Endre opplysninger og utvalg`), photoEditor(photo));
    card.append(details);
    gallery.append(card);
  }
  if (!gallery.children.length) gallery.append(node("p", "Ingen bilder i dette utvalget ennå.", "empty"));
  for (const kind of Object.keys(records)) {
    const select = $(`#${kind}-form`).elements.photoIds;
    const selected = new Set(Array.from(select.selectedOptions, (option) => option.value));
    select.replaceChildren();
    for (const photo of photos) {
      const option = node("option", `${photo.filename}${photo.caption ? ` — ${photo.caption.slice(0, 80)}` : ""}`);
      option.value = photo.id;
      option.selected = selected.has(photo.id);
      select.append(option);
    }
  }
  const output = $("#prompt-form").elements.outputId;
  const previous = output.value;
  output.replaceChildren(node("option", "Ingen illustrasjon ennå"));
  output.options[0].value = "";
  for (const photo of photos.filter((photo) => photo.mediaKind === "illustration")) {
    const option = node("option", photo.filename);
    option.value = photo.id;
    output.append(option);
  }
  output.value = previous;
}
function workspaceFields(form, kind) {
  const data = fields(form);
  const result = { name: data.name, place: data.place, notes: data.notes,
    photoIds: Array.from(form.elements.photoIds.selectedOptions, (option) => option.value) };
  if (kind === "task") return { ...result, dueDate: data.dueDate, period: data.period, completed: form.elements.completed.checked,
    phase: Number(data.phase), dependsOn: Array.from(form.elements.dependsOn.selectedOptions, (option) => option.value),
    plannedStart: data.plannedStart, plannedEnd: data.plannedEnd, durationDays: data.durationDays ? Number(data.durationDays) : null,
    earliestStart: data.earliestStart, actualStart: data.actualStart, actualEnd: data.actualEnd,
    dateLocked: form.elements.dateLocked.checked, conditionsRequired: form.elements.conditionsRequired.checked,
    conditionsReady: form.elements.conditionsReady.checked };
  if (kind === "inventory") return { ...result, category: data.category, quantity: data.quantity, unit: data.unit };
  if (kind === "harvest") return { ...result, date: data.date, harvestedBy: data.harvestedBy,
    weight: data.weight.trim() ? Number(data.weight.replace(",", ".")) : null,
    weightUnit: data.weightUnit, count: data.count ? Number(data.count) : null };
  return { ...result, prompt: data.prompt, model: data.model, style: data.style, version: data.version,
    chapter: data.chapter, referenceNotes: data.referenceNotes, outputId: data.outputId,
    batch: data.batch, promptStatus: data.promptStatus };
}
function editRecord(kind, record) {
  const form = $(`#${kind}-form`);
  if (kind === "task") form.reset();
  drafts[kind] = record;
  for (const [name, value] of Object.entries(record)) {
    const field = form.elements.namedItem(name);
    if (!field || ["photoIds", "dependsOn"].includes(name)) continue;
    if (field.type === "checkbox") field.checked = value;
    else field.value = value ?? "";
  }
  for (const option of form.elements.photoIds.options) option.selected = record.photoIds.includes(option.value);
  if (kind === "task") for (const option of form.elements.dependsOn.options) option.selected = record.dependsOn.includes(option.value);
  $(`#${kind}-editing`).textContent = `Redigerer: ${record.name}`;
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}
function resetRecord(kind) {
  drafts[kind] = null;
  $(`#${kind}-form`).reset();
  if (kind === "harvest") {
    $("#harvest-form").elements.date.value = todayISO();
    $("#harvest-form").elements.harvestedBy.value = signedInUser;
  }
  $(`#${kind}-editing`).textContent = "Ny oppføring";
}
function renderRecords(kind) {
  const list = $(`#${kind}-list`);
  list.replaceChildren();
  const items = kind === "harvest" ? filterHarvests(records.harvest, {
    place: $("#harvest-place-filter").value, year: $("#harvest-year-filter").value
  }) : [...records[kind]].sort((a, b) => kind === "task" ? a.phase - b.phase || a.createdAt.localeCompare(b.createdAt) : b.updatedAt.localeCompare(a.updatedAt));
  if (kind === "harvest") {
    const summary = $("#harvest-summary");
    summary.replaceChildren();
    for (const total of harvestTotals(items)) {
      const amount = [];
      if (total.grams !== null) amount.push(`${harvestNumber(total.grams >= 1000 ? total.grams / 1000 : total.grams)} ${total.grams >= 1000 ? "kg" : "g"}${total.weighed < total.entries ? ` (${total.weighed} av ${total.entries} høstinger veid)` : ""}`);
      if (total.count !== null) amount.push(`${harvestNumber(total.count)} stk.${total.counted < total.entries ? ` (antall registrert i ${total.counted} av ${total.entries} høstinger)` : ""}`);
      summary.append(node("p", `${total.name} · ${total.place}: ${amount.join(" · ")}`));
    }
  }
  for (const record of items) {
    if (kind === "prompt" && (($("#prompt-status-filter").value && record.promptStatus !== $("#prompt-status-filter").value) ||
        ($("#prompt-batch-filter").value.trim() && !record.batch.toLowerCase().includes($("#prompt-batch-filter").value.trim().toLowerCase())))) continue;
    const card = node("article", undefined, "workspace-card");
    card.append(node("h3", record.name), node("p", kind === "task"
      ? [`${record.phase}. ${phases[record.phase - 1]}`, record.place, record.period, record.dueDate].filter(Boolean).join(" · ")
      : kind === "inventory" ? [record.category, `${record.quantity} ${record.unit}`.trim(), record.place].filter(Boolean).join(" · ")
        : kind === "harvest" ? [record.date, record.place, `Høstet av ${record.harvestedBy}`].join(" · ")
        : ["AI-illustrasjon", record.batch || "Ingen bolk", record.promptStatus, record.model, record.version, record.chapter].filter(Boolean).join(" · "), "muted"),
    node("p", record.notes, "entry-text"));
    if (kind === "harvest") {
      const amount = [];
      if (record.weight !== null) amount.push(`${harvestNumber(record.weight)} ${record.weightUnit}`);
      if (record.count !== null) amount.push(`${harvestNumber(record.count)} stk.`);
      card.append(node("p", amount.join(" · ")), button("Slett høsting", async () => {
        if (!window.confirm("Slette denne høstingen? Bildene beholdes i arkivet.")) return;
        await api(`/harvest/${record.id}`, "DELETE", { etag: record.etag });
        if (drafts.harvest?.id === record.id) resetRecord("harvest");
        await refresh();
        notify("Høstingen er slettet. Arkivbildene er beholdt.");
      }));
    }
    if (kind === "task") {
      const blockers = record.dependsOn.map((id) => records.task.find((task) => task.id === id)).filter((task) => task && !task.completed);
      if (blockers.length) card.append(node("p", `Venter på: ${blockers.map((task) => task.name).join(", ")}`, "blocked"));
      const checked = checkbox("completed", record.completed);
      checked.addEventListener("change", async () => {
        checked.disabled = true;
        try {
          await api(`/task/${record.id}`, "PATCH", { ...record, completed: checked.checked,
            actualEnd: checked.checked ? record.actualEnd || todayISO() : "" });
          await refresh();
          notify("Oppgavens status er lagret for alle.");
        } catch (error) { checked.checked = record.completed; notify(error.message); }
        finally { checked.disabled = false; }
      });
      card.append(label("Ferdig", checked));
      if (record.actualStart || record.actualEnd) {
        card.append(node("p", [record.actualStart ? `Faktisk oppstart: ${record.actualStart}` : "",
          record.actualEnd ? `Faktisk fullført: ${record.actualEnd}` : ""].filter(Boolean).join(" · "), "muted"));
      }
      if (!record.completed && !record.actualStart) card.append(button("Startet i dag", async () => {
        await api(`/task/${record.id}`, "PATCH", { ...record, actualStart: todayISO() });
        await refresh();
        notify("Faktisk oppstart er registrert. Tidslinjens forventning er oppdatert.");
      }));
    }
    if (kind === "prompt") {
      const detail = node("details");
      detail.append(node("summary", "Eksakt prompt og referansenotater"), node("p", record.prompt, "entry-text"),
        node("p", [record.style, record.referenceNotes].filter(Boolean).join("\n"), "entry-text"));
      card.append(detail);
      if (record.outputId) card.append(node("p", `AI-utdata: ${photos.find((photo) => photo.id === record.outputId)?.filename || record.outputId}`, "muted"));
      card.append(button("Kopier til ny promptversjon", () => {
        editRecord(kind, { ...record, version: `${record.version || "Versjon"} — ny` });
        drafts.prompt = null;
        $("#prompt-editing").textContent = "Ny versjon — ikke lagret";
      }), button("Slett prompt", async () => {
        if (!window.confirm("Slette denne promptoppføringen? Eksporter først hvis du vil beholde den. Arkivbildene slettes ikke.")) return;
        await api(`/prompt/${record.id}`, "DELETE", { etag: record.etag });
        if (drafts.prompt?.id === record.id) resetRecord("prompt");
        await refresh();
        notify("Promptoppføringen er slettet. Arkivbilder er beholdt.");
      }));
    }
    if (record.photoIds.length) {
      const names = record.photoIds.map((id) => photos.find((photo) => photo.id === id)?.filename || id);
      card.append(node("p", `Bilder: ${names.join(", ")}`, "muted"));
    }
    card.append(node("p", `Sist endret av ${record.updatedBy} · ${new Date(record.updatedAt).toLocaleString("nb-NO")}`, "muted"),
      button("Rediger / knytt til bilder", () => editRecord(kind, record)),
      button("Ta eller last opp bilde til oppføringen", () => {
        editRecord(kind, record);
        $("#photo-upload").elements.attachKind.value = kind;
        $("#attachment-hint").textContent = `Nye bilder velges i skjemaet for «${record.name}». Lagre oppføringen etter opplasting for å knytte dem til.`;
        $("#photo-upload").scrollIntoView({ behavior: "smooth", block: "start" });
      }));
    list.append(card);
  }
  if (!list.children.length) list.append(node("p", kind === "task" ? "Ingen delte oppgaver ennå. Velg et forslag eller lag din egen."
    : kind === "inventory" ? "Beholdningen er tom. Skriv bare ned det dere faktisk har."
      : kind === "harvest" ? "Ingen høstinger i dette utvalget ennå." : "Ingen prompter er lagret. Biblioteket genererer ikke bilder.", "empty"));
  if (kind === "task") {
    const select = $("#task-form").elements.dependsOn;
    const selected = new Set(Array.from(select.selectedOptions, (option) => option.value));
    select.replaceChildren();
    for (const task of records.task) {
      const option = node("option", task.name);
      option.value = task.id;
      option.selected = selected.has(task.id);
      select.append(option);
    }
  }
}
async function refresh() {
  const [newPhotos, tasks, inventory, prompts, harvests] = await Promise.all([allPages(""), allPages("/task"), allPages("/inventory"), allPages("/prompt"), allPages("/harvest")]);
  photos = newPhotos;
  records.task = tasks;
  records.inventory = inventory;
  records.prompt = prompts;
  records.harvest = harvests;
  for (const [id, values, all] of [
    ["harvest-place-filter", [...new Set(harvests.map(record => record.place))].sort((a, b) => a.localeCompare(b, "nb")), "Alle hager"],
    ["harvest-year-filter", [...new Set(["2027", ...harvests.map(record => record.date.slice(0, 4))])].sort().reverse(), "Alle år"]
  ]) {
    const select = $(`#${id}`);
    const previous = select.value;
    select.replaceChildren(...["", ...values].map(value => {
      const option = node("option", value || all);
      option.value = value;
      return option;
    }));
    select.value = values.includes(previous) ? previous : "";
  }
  const places = [...new Set(["Hjemme", "Hytta", "Annet", ...photos.map((photo) => photo.place),
    ...Object.values(records).flatMap((items) => items.map((item) => item.place))].filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "nb"));
  $("#archive-places").replaceChildren(...places.map((place) => {
    const option = node("option");
    option.value = place;
    return option;
  }));
  renderPhotos();
  renderRecords("task");
  renderRecords("inventory");
  renderRecords("prompt");
  renderRecords("harvest");
  timeline.update(records.task, true);
}
function downloadJson(value, filename) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
  const link = node("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function start() {
  if (!isAzure) {
    $("#archive-access").textContent = "Familierommet ligger på en annen adresse. Bruk lenken nedenfor. Dagboka her lagres i nettleseren.";
    return;
  }
  const response = await fetch("/.auth/me", { cache: "no-store" });
  const { clientPrincipal } = await response.json();
  $("#archive-logout").hidden = !clientPrincipal;
  if (!clientPrincipal?.userRoles?.includes("family")) {
    $("#archive-access").textContent = clientPrincipal
      ? "Du er logget inn, men har ikke tilgang ennå. Åpne invitasjonslenken med riktig konto, og logg ut og inn igjen."
      : "Åpne invitasjonslenken først. Logg deretter inn med kontoen du ble invitert med.";
    $("#archive-login").hidden = false;
    return;
  }
  $("#archive-access").textContent = `Innlogget som ${clientPrincipal.userDetails}. Oppgaver og bilder deles med alle i familierommet.`;
  $("#family-workspace").hidden = false;
  signedInUser = clientPrincipal.userDetails || "";
  resetRecord("harvest");
  await refresh();
}

$("#photo-upload").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  const form = event.target;
  const files = [...form.elements.files.files];
  if (!files.length || files.length > 50) { notify("Velg mellom 1 og 50 filer."); return; }
  try { files.forEach(fileType); } catch (error) { notify(error.message); return; }
  busy = true;
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  const addedIds = [];
  const failures = [];
  for (const [index, file] of files.entries()) {
    try {
      notify(`${index + 1}/${files.length}: klargjør ${file.name}`);
      const preview = await thumbnail(file);
      const prepared = await api("/prepare", "POST", { ...photoFields(form), filename: file.name,
        size: file.size, contentType: fileType(file), hasPreview: Boolean(preview), previewSize: preview?.size || 0,
        mediaKind: form.elements.mediaKind.value, parentId: form.elements.parentId.value });
      await uploadBlocks(file, prepared.uploadUrl, fileType(file), (sent, total) => {
        $("#upload-progress").value = Math.round(sent / total * 100);
        notify(`${index + 1}/${files.length}: ${file.name} · ${Math.round(sent / total * 100)} % · venter på bekreftelse`);
      });
      if (preview) await uploadBlocks(preview, prepared.previewUploadUrl, "image/jpeg", () => {});
      await api(`/complete/${prepared.id}`, "POST", {});
      addedIds.push(prepared.id);
    } catch (error) { failures.push(`${file.name}: ${error.message}`); }
  }
  try {
    await refresh();
    const attachKind = form.elements.attachKind.value;
    if (attachKind) {
      const select = $(`#${attachKind}-form`).elements.photoIds;
      for (const option of select.options) if (addedIds.includes(option.value)) option.selected = true;
    }
    notify(`${addedIds.length} originaler bekreftet lagret. ${failures.join(" · ")}${attachKind && addedIds.length ? " Lagre oppføringen for å knytte til de valgte bildene." : ""}`);
    if (!failures.length) form.elements.files.value = "";
  } catch (error) { notify(`${addedIds.length} originaler lagret, men galleriet kunne ikke oppdateres: ${error.message}`); }
  finally { busy = false; submit.disabled = false; $("#upload-progress").value = 0; }
});
$("#clear-version").addEventListener("click", () => {
  $("#photo-upload").elements.parentId.value = "";
  $("#photo-upload").elements.attachKind.value = "";
  $("#version-hint").textContent = "";
  $("#attachment-hint").textContent = "";
});
$("#refresh-archive").addEventListener("click", () => refresh().then(() => notify("Familierommet er oppdatert.")).catch((error) => notify(error.message)));
$("#book-filter").addEventListener("change", renderPhotos);
$("#favorite-filter").addEventListener("change", renderPhotos);
$("#prompt-status-filter").addEventListener("change", () => renderRecords("prompt"));
$("#prompt-batch-filter").addEventListener("input", () => renderRecords("prompt"));
$("#harvest-place-filter").addEventListener("change", () => renderRecords("harvest"));
$("#harvest-year-filter").addEventListener("change", () => renderRecords("harvest"));
$("#export-archive").addEventListener("click", async () => {
  try {
    await refresh();
    const safePhotos = photos.map(({ previewUrl, ...photo }) => photo);
    downloadJson({ version: 1, exportedAt: new Date().toISOString(), photos: safePhotos, tasks: records.task,
      inventory: records.inventory, prompts: records.prompt, harvests: records.harvest }, `hage-2027-familierom-${new Date().toISOString().slice(0, 10)}.json`);
    notify("Oversikten er klar for nedlasting. Den inneholder ikke bildefilene; last ned originalene separat for sikkerhetskopi.");
  } catch (error) { notify(error.message); }
});
for (const kind of Object.keys(records)) {
  const form = $(`#${kind}-form`);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      const draft = drafts[kind];
      await api(`/${kind}${draft ? `/${draft.id}` : ""}`, draft ? "PATCH" : "POST",
        { ...workspaceFields(form, kind), ...(draft ? { etag: draft.etag } : {}) });
      resetRecord(kind);
      await refresh();
      notify("Oppføringen er lagret for alle i familien.");
    } catch (error) { notify(error.message); }
    finally { submit.disabled = false; }
  });
  $(`#${kind}-cancel`).addEventListener("click", () => resetRecord(kind));
}
$("#prompt-template").addEventListener("click", () => {
  resetRecord("prompt");
  const form = $("#prompt-form");
  form.elements.name.value = "Botanisk illustrasjon — mal, ikke generert bilde";
  form.elements.prompt.value = "Create an original botanical illustration of [plant and verified variety], guided by the attached reference photographs. Fine ink lines with delicate watercolor washes; muted moss greens, warm ochre and cream; restrained natural-history-book composition; isolated subject with generous negative space; plain light background. Preserve the leaf, flower and fruit shapes visible in the references. No text, lettering, logos or invented specimens. [Aspect ratio and intended print size].";
  notify("Malen er fylt inn, ikke lagret eller sendt til en AI-tjeneste. Tilpass og lagre en egen versjon.");
});
for (const suggestion of document.querySelectorAll("[data-task-suggestion]")) {
  suggestion.addEventListener("click", () => {
    resetRecord("task");
    $("#task-form").elements.name.value = suggestion.dataset.taskSuggestion;
    $("#task-form").elements.period.value = "Senere";
    notify("Forslaget er fylt inn, men ikke lagret. Velg sted og lagre hvis dere vil ta det med.");
    $("#task-form").scrollIntoView({ behavior: "smooth", block: "start" });
  });
}
start().catch((error) => notify(error.message));
