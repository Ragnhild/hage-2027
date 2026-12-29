export const STORAGE_KEY = "hage-2027-diary-v1";
export const places = ["Hjemme", "Hytta", "Natur og kjøkken"];
export const kinds = ["Observasjon", "Beslutning", "Idé"];

export function validateEntries(value) {
  if (!Array.isArray(value) || value.length > 1000) {
    throw new Error("Dagboken må inneholde høyst 1000 notater.");
  }
  const ids = new Set();
  return value.map((entry) => {
    if (!entry || typeof entry.id !== "string" || !entry.id || entry.id.length > 100 ||
        ids.has(entry.id) || typeof entry.date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(entry.date) ||
        typeof entry.place !== "string" || !entry.place.trim() || entry.place.length > 120 ||
        /[\u0000-\u001f\u007f]/.test(entry.place) || !kinds.includes(entry.kind) ||
        typeof entry.text !== "string" || !entry.text.trim() || entry.text.length > 4000) {
      throw new Error("Filen inneholder et ugyldig notat. Ingen notater er endret.");
    }
    const date = new Date(`${entry.date}T12:00:00Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== entry.date) {
      throw new Error("Et notat har en ugyldig dato. Ingen notater er endret.");
    }
    ids.add(entry.id);
    return { id: entry.id, date: entry.date, place: entry.place.trim(), kind: entry.kind, text: entry.text.trim() };
  });
}

export function readDiary(storage) {
  const raw = storage.getItem(STORAGE_KEY);
  return raw === null ? [] : validateEntries(JSON.parse(raw));
}

export function saveDiary(storage, entries) {
  const valid = validateEntries(entries);
  storage.setItem(STORAGE_KEY, JSON.stringify(valid));
  return valid;
}

export function exportDiary(entries) {
  return JSON.stringify({ format: "hage-2027", version: 1, entries: validateEntries(entries) }, null, 2);
}

export function importDiary(raw, current) {
  const data = JSON.parse(raw);
  if (data?.format !== "hage-2027" || data.version !== 1) {
    throw new Error("Velg en dagbokeksport fra Hage 2027 (versjon 1).");
  }
  const existing = validateEntries(current);
  const incoming = validateEntries(data.entries);
  const byId = new Map(existing.map((entry) => [entry.id, entry]));
  for (const entry of incoming) {
    if (byId.has(entry.id) && JSON.stringify(byId.get(entry.id)) !== JSON.stringify(entry)) {
      throw new Error("Et notat med samme ID har annet innhold. Ingen notater er endret.");
    }
    byId.set(entry.id, entry);
  }
  return validateEntries([...byId.values()]);
}
