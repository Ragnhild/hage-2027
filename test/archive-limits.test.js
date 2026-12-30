import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { cleanupTemporary } from "../scripts/staging-cleanup.mjs";
const { planUsage, usageRows, DEFAULT_LIMITS, requestGate } = createRequire(import.meta.url)("../api/lib/archive-limits.js");

test("reservations enforce shared daily, monthly and lifetime limits and reject corrupt usage", () => {
  const keys = usageRows(new Date("2027-01-03T12:00:00Z"));
  for (const [index, field] of [[0, "uploadBytes"], [1, "uploadBytes"], [2, "uploadBytes"],
    [0, "readBytes"], [1, "readBytes"], [0, "requests"], [1, "requests"], [2, "taskRecords"],
    [0, "recordWrites"], [2, "uploadFiles"]]) {
    const rows = keys.map(row => ({ ...row }));
    rows[index][field] = DEFAULT_LIMITS[["day", "month", "total"][index]][field];
    assert.throws(() => planUsage(rows, { [field]: 1 }), error => error.status === 429);
  }
  const reserved = planUsage(keys, { uploadBytes: 1024, uploadFiles: 1 });
  assert.equal(reserved[2].uploadBytes, 1024);
  assert.equal(reserved[2].uploadFiles, 1);
  assert.throws(() => planUsage([{ ...keys[0], uploadBytes: -1 }, ...keys.slice(1)], {}), /Invalid/);
  assert.throws(() => planUsage(keys, { uploadBytes: -1 }), /Invalid/);
  const next = usageRows(new Date("2027-02-01T00:00:00Z"));
  assert.notEqual(next[0].rowKey, keys[0].rowKey);
  assert.notEqual(next[1].rowKey, keys[1].rowKey);
  assert.equal(next[2].rowKey, keys[2].rowKey);
});
test("request admission coalesces reservations, throttles before storage and fails closed", async () => {
  let reservations = 0;
  let now = new Date("2027-01-01T12:00:00Z");
  const gate = requestGate({ consume: async () => { reservations++; } }, () => now);
  await Promise.all(Array.from({ length: 24 }, () => gate("one")));
  assert.equal(reservations, 3);
  for (let index = 24; index < 240; index++) await gate("one");
  const before = reservations;
  await assert.rejects(gate("one"), error => error.status === 429);
  assert.equal(reservations, before);
  now = new Date("2027-01-01T12:01:00Z");
  await gate("one");
  assert.equal(reservations, before + 1);
  await assert.rejects(requestGate({ consume: async () => { throw new Error("Storage unavailable"); } }, () => now)("one"), /Storage unavailable/);
});
test("janitor removes expired block, append and page blobs but never fresh files or permanent storage", async () => {
  const deleted = [];
  const old = "2027-01-01T00:00:00Z";
  const fresh = "2027-01-03T11:00:00Z";
  const container = { containerName: "staging", async *listBlobsFlat() {
    for (const [name, createdOn, blobType] of [["block", old, "BlockBlob"], ["append", old, "AppendBlob"],
      ["page", old, "PageBlob"], ["fresh", fresh, "BlockBlob"]]) yield { name, properties: { createdOn, blobType } };
  }, deleteBlob: async name => deleted.push(name) };
  const transfers = { tableName: "archiveTransfers", async *listEntities() {
    yield { partitionKey: "download", rowKey: "old", expiresAt: old, etag: "1" };
    yield { partitionKey: "download", rowKey: "fresh", expiresAt: fresh, etag: "2" };
  }, deleteEntity: async (partition, id) => deleted.push(`${partition}/${id}`) };
  const result = await cleanupTemporary(container, transfers, { now: new Date("2027-01-03T12:00:00Z") });
  assert.deepEqual(deleted, ["block", "append", "page", "download/old"]);
  assert.deepEqual(result, { blobsDeleted: 3, transfersDeleted: 1 });
  await assert.rejects(cleanupTemporary({ ...container, containerName: "archive" }, transfers), /restricted/);
  deleted.length = 0;
  await cleanupTemporary(container, { ...transfers, async *listEntities() {} }, { now: new Date("2027-01-03T12:00:00Z"), limit: 1 });
  assert.deepEqual(deleted, ["block"]);
});
test("in-flight reservations cannot carry request tokens across midnight or a month boundary", async () => {
  let now = new Date("2027-01-31T23:59:59Z");
  const reservations = [];
  const gate = requestGate({ consume: (cost, at) => new Promise(resolve => {
    reservations.push({ cost, at, resolve });
  }) }, () => now);
  const previous = gate("one");
  now = new Date("2027-02-01T00:00:00Z");
  const current = gate("one");
  assert.equal(reservations.length, 2);
  reservations[0].resolve();
  await previous;
  const another = gate("two");
  assert.equal(reservations.length, 2);
  assert.equal(reservations[1].at.toISOString(), "2027-02-01T00:00:00.000Z");
  reservations[1].resolve();
  await Promise.all([current, another]);
  assert.equal(reservations.length, 2);
});
