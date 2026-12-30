import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

export async function cleanupTemporary(container, transfers, { now = new Date(), limit = 2000 } = {}) {
  if (container.containerName !== "staging" || transfers.tableName !== "archiveTransfers" ||
      !Number.isInteger(limit) || limit < 1 || limit > 2000) throw new Error("Cleanup is restricted to temporary storage.");
  const cutoff = new Date(now.getTime() - 24 * 3600000);
  let scanned = 0;
  let blobsDeleted = 0;
  let transfersDeleted = 0;
  for await (const blob of container.listBlobsFlat()) {
    if (scanned++ >= limit) break;
    const created = new Date(blob.properties.createdOn || blob.properties.lastModified);
    if (!Number.isFinite(created.getTime()) || created >= cutoff) continue;
    try {
      await container.deleteBlob(blob.name, { deleteSnapshots: "include" });
      blobsDeleted++;
    } catch (error) { if (![404, 409, 412].includes(error.statusCode)) throw error; }
  }
  const filter = `PartitionKey eq 'download' and expiresAt lt '${cutoff.toISOString()}'`;
  scanned = 0;
  for await (const row of transfers.listEntities({ queryOptions: {
    filter, select: ["PartitionKey", "RowKey", "expiresAt"]
  } })) {
    if (scanned++ >= limit) break;
    if (row.partitionKey !== "download" || !Number.isFinite(Date.parse(row.expiresAt)) ||
        new Date(row.expiresAt) >= cutoff) continue;
    try {
      await transfers.deleteEntity(row.partitionKey, row.rowKey, { etag: row.etag });
      transfersDeleted++;
    } catch (error) { if (![404, 412].includes(error.statusCode)) throw error; }
  }
  return { blobsDeleted, transfersDeleted };
}
async function main() {
  const require = createRequire(new URL("../api/package.json", import.meta.url));
  const { BlobServiceClient } = require("@azure/storage-blob");
  const { TableClient } = require("@azure/data-tables");
  const expiresOnTimestamp = Number(process.env.AZURE_STORAGE_TOKEN_EXPIRES_AT) * 1000;
  if (!process.env.AZURE_STORAGE_ACCESS_TOKEN || !Number.isFinite(expiresOnTimestamp) || expiresOnTimestamp <= Date.now()) {
    throw new Error("Cleanup requires a valid narrowly scoped Azure identity.");
  }
  const credential = { getToken: async () => ({ token: process.env.AZURE_STORAGE_ACCESS_TOKEN, expiresOnTimestamp }) };
  const container = new BlobServiceClient("https://hage2027archive.blob.core.windows.net", credential).getContainerClient("staging");
  const transfers = new TableClient("https://hage2027archive.table.core.windows.net", "archiveTransfers", credential);
  console.log(JSON.stringify(await cleanupTemporary(container, transfers)));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
