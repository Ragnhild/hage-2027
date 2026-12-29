export function filterHarvests(records, { place = "", year = "" } = {}) {
  return records.filter(record => (!place || record.place === place) && (!year || record.date.startsWith(`${year}-`)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

export function harvestTotals(records) {
  const groups = new Map();
  for (const record of records) {
    const key = JSON.stringify([record.name.toLocaleLowerCase("nb"), record.place.toLocaleLowerCase("nb")]);
    const group = groups.get(key) || { name: record.name, place: record.place, entries: 0,
      grams: null, count: null, weighed: 0, counted: 0 };
    group.entries++;
    if (typeof record.weight === "number" && Number.isFinite(record.weight) && record.weight > 0) {
      group.grams = (group.grams ?? 0) + record.weight * (record.weightUnit === "kg" ? 1000 : 1);
      group.weighed++;
    }
    if (Number.isSafeInteger(record.count) && record.count > 0) {
      group.count = (group.count ?? 0) + record.count;
      group.counted++;
    }
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, "nb") || a.place.localeCompare(b.place, "nb"));
}
