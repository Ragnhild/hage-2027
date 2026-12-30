import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
const require = createRequire(new URL("../api/package.json", import.meta.url));
const { BlobServiceClient } = require("@azure/storage-blob");
const { TableClient } = require("@azure/data-tables");
const credential = { getToken: async () => ({ token: process.env.AZURE_STORAGE_ACCESS_TOKEN,
  expiresOnTimestamp: Number(process.env.AZURE_STORAGE_TOKEN_EXPIRES_AT) * 1000 }) };
const blobs = new BlobServiceClient("https://hage2027archive.blob.core.windows.net", credential);
const transfers = new TableClient("https://hage2027archive.table.core.windows.net", "archiveTransfers", credential);
async function denied(operation) {
  try { await operation(); }
  catch (error) { if (error.statusCode === 403) return; throw error; }
  throw new Error("Cleanup identity has broader access than intended.");
}
const id = randomUUID();
const probe = blobs.getContainerClient("staging").getBlockBlobClient(`permission-probe/${id}`);
try {
  await denied(() => blobs.getContainerClient("archive").getBlobClient("internal/task-lock").getProperties());
  await denied(() => probe.upload(Buffer.alloc(0), 0, { conditions: { ifNoneMatch: "*" } }));
  await denied(() => transfers.createEntity({ partitionKey: "permission-probe", rowKey: id }));
  console.log("Verified: no original-archive read, no blob writes, no transfer inserts.");
} finally {
  await probe.deleteIfExists();
  try { await transfers.deleteEntity("permission-probe", id); }
  catch (error) { if (error.statusCode !== 404) throw error; }
}
