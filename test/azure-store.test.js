import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID, createHash } from "node:crypto";
import { todayISO } from "../timeline-model.js";
import { createDownloadResponse } from "../archive-download.js";
import { cleanupTemporary } from "../scripts/staging-cleanup.mjs";

test("live private Azure bounded uploads, byte-exact streamed copy, quota CAS, cleanup and task lock", {
  skip: !process.env.ARCHIVE_STORAGE_CONNECTION_STRING
}, async () => {
  const require = createRequire(import.meta.url);
  const { AzureStore } = require("../api/lib/store.js");
  const { createHandler } = require("../api/lib/archive.js");
  const { CHUNK_SIZE, UPLOAD_CHUNK_SIZE, usageRows, DEFAULT_LIMITS } = require("../api/lib/archive-limits.js");
  const usagePartition = `verification-${randomUUID()}`;
  const store = new AzureStore({ usagePartition });
  const handler = createHandler(store);
  const records = [];
  const paths = [];
  const stagePaths = [];
  const transfers = [];
  const quotaPartition = `verification-quota-${randomUUID()}`;
  const request = (method, action, id, body) => ({ method, params: { action, id }, query: {}, body, headers: {
    "x-ms-client-principal": Buffer.from(JSON.stringify({ userId: "integration-test", userDetails: "Synthetic verification",
      userRoles: ["family"] })).toString("base64"), "content-type": "application/json", "x-archive-request": "1"
  } });
  try {
    const bytes = Buffer.alloc(CHUNK_SIZE + 3);
    for (let index = 0; index < bytes.length; index++) bytes[index] = index % 251;
    const metadata = { date: "", place: "", caption: "Synthetic test; deleted after verification",
      photographer: "", favorite: false, bookCandidate: false };
    const prepared = await handler(request("POST", "prepare", undefined, { ...metadata, filename: "synthetic.CR2",
      size: bytes.length, contentType: "application/octet-stream", mediaKind: "photo", hasPreview: false }));
    assert.equal(prepared.status, 201, JSON.stringify(prepared.body));
    records.push(["shared", prepared.body.id]);
    const intent = await store.get(prepared.body.id);
    paths.push(intent.original);
    stagePaths.push(intent.staging);
    assert.match(prepared.body.uploadUrl, /^\/api\/archive\/upload\//);
    for (let offset = 0; offset < bytes.length; offset += UPLOAD_CHUNK_SIZE) {
      const upload = request("POST", "upload", prepared.body.id, bytes.subarray(offset, offset + UPLOAD_CHUNK_SIZE));
      upload.query = { kind: "original", offset: String(offset) };
      upload.headers["content-type"] = "application/octet-stream";
      const uploaded = await handler(upload);
      assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
      const retry = await handler(upload);
      assert.equal(retry.status, 200, JSON.stringify(retry.body));
    }
    const done = await handler(request("POST", "complete", prepared.body.id, {}));
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const read = await handler(request("GET", "download", prepared.body.id));
    const transferId = read.body.url.split("/").at(-1);
    transfers.push(transferId);
    const fetcher = async url => {
      const parsed = new URL(url, "https://example.test");
      const [, , , action, id] = parsed.pathname.split("/");
      const req = request("GET", action, id);
      req.query = Object.fromEntries(parsed.searchParams);
      const result = await handler(req);
      return new Response(Buffer.isBuffer(result.body) ? result.body : JSON.stringify(result.body),
        { status: result.status, headers: result.headers });
    };
    const originalResponse = await createDownloadResponse(transferId, fetcher);
    const original = Buffer.from(await originalResponse.arrayBuffer());
    assert.equal(createHash("sha256").update(original).digest("hex"), createHash("sha256").update(bytes).digest("hex"));
    assert.equal(await store.staging.getBlobClient(intent.staging).exists(), false);
    assert.equal((await fetch(store.container.getBlobClient(intent.original).url)).status, 409);
    const selected = await handler(request("PATCH", "photo", done.body.id, { ...metadata, favorite: true,
      bookCandidate: true, etag: done.body.etag }));
    assert.equal(selected.status, 200, JSON.stringify(selected.body));
    assert.equal((await handler(request("PATCH", "photo", done.body.id, { ...metadata, etag: done.body.etag }))).status, 409);
    assert.equal((await new AzureStore().get(done.body.id)).bookCandidate, true);
    assert.ok((await store.list("")).items.some((item) => item.rowKey === done.body.id));
    const task = await handler(request("POST", "task", undefined, { name: `Synthetic ${randomUUID()}`, place: "Annet",
      notes: "", photoIds: [done.body.id], dueDate: "", period: "", completed: false, phase: 1, dependsOn: [],
      plannedStart: "2027-01-01", plannedEnd: "2027-01-03", durationDays: 3, conditionsRequired: true }));
    assert.equal(task.status, 201, JSON.stringify(task.body));
    records.push(["task", task.body.id]);
    const completed = await handler(request("PATCH", "task", task.body.id, { ...task.body, completed: true }));
    assert.equal(completed.status, 200, JSON.stringify(completed.body));
    const persisted = await new AzureStore().get(task.body.id, "task");
    assert.equal(persisted.completed, true);
    assert.equal(persisted.baselineStart, "2027-01-01");
    assert.equal(persisted.baselineEnd, "2027-01-03");
    assert.equal(persisted.actualEnd, todayISO());
    assert.equal(persisted.conditionsRequired, true);
    const prompt = await handler(request("POST", "prompt", undefined, { name: "Synthetic prompt", prompt: " exact\nprompt " }));
    assert.equal(prompt.status, 201, JSON.stringify(prompt.body));
    records.push(["prompt", prompt.body.id]);
    assert.equal((await new AzureStore().get(prompt.body.id, "prompt")).prompt, " exact\nprompt ");
    const harvest = await handler(request("POST", "harvest", undefined, { name: `Synthetic harvest ${randomUUID()}`,
      place: "Annet", date: todayISO(), harvestedBy: "Synthetic verification", notes: "", photoIds: [done.body.id],
      weight: null, weightUnit: "kg", count: 3 }));
    assert.equal(harvest.status, 201, JSON.stringify(harvest.body));
    records.push(["harvest", harvest.body.id]);
    assert.equal(harvest.body.weight, null);
    assert.equal((await new AzureStore().get(harvest.body.id, "harvest")).count, 3);
    const weighed = await handler(request("PATCH", "harvest", harvest.body.id,
      { ...harvest.body, weight: 0.75, count: null }));
    assert.equal(weighed.status, 200, JSON.stringify(weighed.body));
    assert.equal(weighed.body.count, null);
    assert.equal((await new AzureStore().get(harvest.body.id, "harvest")).weight, 0.75);
    const now = new Date();
    const quota = new AzureStore({ usagePartition: quotaPartition });
    const day = usageRows(now, quotaPartition)[0];
    await quota.table.createEntity({ ...day, uploadBytes: DEFAULT_LIMITS.day.uploadBytes - 1 });
    const attempts = await Promise.allSettled([quota.consume({ uploadBytes: 1, uploadFiles: 1 }, now),
      new AzureStore({ usagePartition: quotaPartition }).consume({ uploadBytes: 1, uploadFiles: 1 }, now)]);
    assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(attempts.find(result => result.status === "rejected").reason.status, 429);
    assert.equal((await quota.table.getEntity(day.partitionKey, day.rowKey)).uploadBytes, DEFAULT_LIMITS.day.uploadBytes);
    const prefix = `verification-${randomUUID()}/`;
    const kinds = [["block", Buffer.from("test")], ["append", Buffer.from("test")], ["page", Buffer.alloc(512)]];
    for (const [kind, data] of kinds) {
      const path = `${prefix}${kind}`;
      stagePaths.push(path);
      if (kind === "block") await store.staging.getBlockBlobClient(path).upload(data, data.length);
      if (kind === "append") {
        const blob = store.staging.getAppendBlobClient(path);
        await blob.create();
        await blob.appendBlock(data, data.length);
      }
      if (kind === "page") await store.staging.getPageBlobClient(path).create(data.length);
    }
    const cleanup = await cleanupTemporary({
      containerName: "staging",
      listBlobsFlat: () => store.staging.listBlobsFlat({ prefix }),
      deleteBlob: (name, options) => store.staging.deleteBlob(name, options)
    }, { tableName: "archiveTransfers", async *listEntities() {} }, {
      now: new Date(now.getTime() + 48 * 3600000)
    });
    assert.equal(cleanup.blobsDeleted, 3);
    assert.equal((await store.properties(intent.original)).size, bytes.length);
  } finally {
    for (const [partition, id] of records) await store.table.deleteEntity(partition, id);
    for (const path of paths) await store.container.getBlobClient(path).deleteIfExists();
    for (const path of stagePaths) await store.staging.getBlobClient(path).deleteIfExists();
    for (const id of transfers) await store.transfers.deleteEntity("download", id);
    for (const partition of [usagePartition, quotaPartition]) {
      for await (const row of store.table.listEntities({ queryOptions: { filter: `PartitionKey eq '${partition}'` } })) {
        await store.table.deleteEntity(row.partitionKey, row.rowKey);
      }
    }
  }
});
