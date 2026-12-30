const GiB = 1024 ** 3;
const CHUNK_SIZE = 4 * 1024 * 1024;
const UPLOAD_CHUNK_SIZE = 1024 * 1024;
const DEFAULT_LIMITS = {
  day: { requests: 10000, uploadBytes: 8 * GiB, uploadFiles: 400, readBytes: 8 * GiB, downloadFiles: 400, recordWrites: 400 },
  month: { requests: 100000, uploadBytes: 30 * GiB, uploadFiles: 5000, readBytes: 80 * GiB, downloadFiles: 5000, recordWrites: 5000 },
  total: { uploadBytes: 100 * GiB, uploadFiles: 20000, taskRecords: 1000, inventoryRecords: 1000, promptRecords: 5000, harvestRecords: 20000 }
};
const limited = (message, retryAfter = 60) => { throw Object.assign(new Error(message), { status: 429, retryAfter }); };

function usageRows(now, partitionKey = "limits") {
  const iso = now.toISOString();
  return [
    { partitionKey, rowKey: `day-${iso.slice(0, 10)}` },
    { partitionKey, rowKey: `month-${iso.slice(0, 7)}` },
    { partitionKey, rowKey: "total" }
  ];
}
function planUsage(rows, cost, limits = DEFAULT_LIMITS) {
  for (const value of Object.values(cost)) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid usage reservation.");
  }
  return rows.map((row, index) => {
    const scope = ["day", "month", "total"][index];
    const next = { ...row };
    for (const [field, maximum] of Object.entries(limits[scope])) {
      const previous = row[field] ?? 0;
      if (!Number.isSafeInteger(previous) || previous < 0) throw new Error("Invalid stored usage.");
      next[field] = previous + (cost[field] || 0);
      if (next[field] > maximum) {
        const resource = field === "requests" ? "API-bruk" : ["readBytes", "downloadFiles"].includes(field) ? "bildelesing"
          : field === "recordWrites" ? "registreringer" : "opplastinger";
        limited(scope === "total"
          ? `Grensen for ${["uploadBytes", "uploadFiles"].includes(field) ? "samlet bildearkiv" : "antall registreringer"} er nådd. Kontakt administrator.`
          : `Grensen for ${scope === "day" ? "dagens" : "månedens"} ${resource} er nådd. Prøv igjen senere.`, 86400);
      }
    }
    return next;
  });
}
function requestGate(store, clock) {
  const users = new Map();
  let allocation = { minute: -1, tokens: 0, reserving: null };
  let deniedUntil = 0;
  return async user => {
    const now = clock();
    const minute = Math.floor(now.getTime() / 60000);
    const bucket = users.get(user);
    const count = bucket?.minute === minute ? bucket.count + 1 : 1;
    users.set(user, { minute, count });
    if (count > 240 || now.getTime() < deniedUntil) limited("For mange forespørsler. Vent litt før du prøver igjen.");
    if (allocation.minute !== minute) allocation = { minute, tokens: 0, reserving: null };
    const batch = allocation;
    while (!batch.tokens) {
      if (!batch.reserving) batch.reserving = store.consume({ requests: 8 }, now).then(() => { batch.tokens += 8; })
        .catch(error => {
          if (error.status === 429) deniedUntil = Math.max(deniedUntil, (minute + 1) * 60000);
          throw error;
        }).finally(() => { batch.reserving = null; });
      await batch.reserving;
    }
    batch.tokens--;
  };
}
module.exports = { CHUNK_SIZE, UPLOAD_CHUNK_SIZE, DEFAULT_LIMITS, usageRows, planUsage, requestGate };
