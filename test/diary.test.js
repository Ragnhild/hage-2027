import test from "node:test";
import assert from "node:assert/strict";
import { STORAGE_KEY, readDiary, saveDiary, exportDiary, importDiary, validateEntries } from "../diary.js";

const note = { id: "one", date: "2027-01-03", place: "Hjemme", kind: "Observasjon", text: "Tok bilde av vekstlysene." };
const memory = () => {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
};

test("empty diary and saved notes survive a reload without inventing entries", () => {
  const storage = memory();
  assert.deepEqual(readDiary(storage), []);
  saveDiary(storage, [note]);
  assert.deepEqual(readDiary(storage), [note]);
});

test("export/import merges backups, keeps existing notes and deduplicates", () => {
  const other = { ...note, id: "two", place: "Hytta", kind: "Idé" };
  assert.deepEqual(importDiary(exportDiary([note, other]), [note]), [note, other]);
  assert.deepEqual(importDiary(exportDiary([]), [note]), [note]);
});

test("invalid imports and conflicting IDs are rejected", () => {
  assert.throws(() => importDiary('{"version":2,"entries":[]}', [note]));
  assert.throws(() => importDiary(exportDiary([{ ...note, text: "Endret" }]), [note]), /samme ID/);
  assert.throws(() => importDiary("{", [note]));
  assert.throws(() => validateEntries([note, note]));
  for (const change of [{ date: "2027-02-30" }, { place: "" }, { place: " " }, { place: null },
    { place: "x".repeat(121) }, { place: "Et\nsted" }, { kind: "Prognose" }, { text: " " }, { text: "a".repeat(4001) }]) {
    assert.throws(() => validateEntries([{ ...note, ...change }]));
  }
});

test("custom gardens survive diary storage, export and import alongside existing places", () => {
  const storage = memory();
  const custom = { ...note, id: "third-garden", place: "  Hage C · Drivhus  " };
  const saved = saveDiary(storage, [note, custom]);
  assert.equal(readDiary(storage)[1].place, "Hage C · Drivhus");
  assert.deepEqual(importDiary(exportDiary(saved), [note]), saved);
});

test("storage errors propagate and corrupt stored data is not overwritten", () => {
  const storage = memory();
  storage.setItem(STORAGE_KEY, "broken");
  assert.throws(() => readDiary(storage));
  assert.equal(storage.getItem(STORAGE_KEY), "broken");
  assert.throws(() => saveDiary({ setItem() { throw new Error("Quota"); } }, [note]), /Quota/);
});

test("notes preserve literal markup for safe text rendering and trim whitespace", () => {
  const literal = { ...note, text: " <img src=x onerror=alert(1)> " };
  assert.equal(importDiary(exportDiary([literal]), [])[0].text, literal.text.trim());
});
