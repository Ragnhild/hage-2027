const { BlobServiceClient, StorageSharedKeyCredential, generateBlobSASQueryParameters,
  BlobSASPermissions, SASProtocol } = require("@azure/storage-blob");
const { TableClient } = require("@azure/data-tables");
const { usageRows, planUsage, CHUNK_SIZE, DEFAULT_LIMITS } = require("./archive-limits");
const { randomUUID } = require("node:crypto");

class AzureStore {
  constructor({ usagePartition = "limits" } = {}) {
    const connection = process.env.ARCHIVE_STORAGE_CONNECTION_STRING;
    if (!connection) throw new Error("Archive storage is not configured.");
    const parts = Object.fromEntries(connection.split(";").filter(Boolean).map((part) => {
      const split = part.indexOf("=");
      return [part.slice(0, split), part.slice(split + 1)];
    }));
    this.account = parts.AccountName;
    this.credential = new StorageSharedKeyCredential(parts.AccountName, parts.AccountKey);
    this.container = BlobServiceClient.fromConnectionString(connection).getContainerClient("archive");
    this.staging = BlobServiceClient.fromConnectionString(connection).getContainerClient("staging");
    this.table = TableClient.fromConnectionString(connection, "photos");
    this.transfers = TableClient.fromConnectionString(connection, "archiveTransfers");
    this.usagePartition = usagePartition;
  }
  async create(row) { await this.table.createEntity(row); }
  async get(id, partition = "shared") { return this.table.getEntity(partition, id); }
  async remove(id, partition, etag) { await this.table.deleteEntity(partition, id, { etag }); }
  async replace(row, etag) {
    const clean = { ...row };
    delete clean.etag;
    delete clean.timestamp;
    const result = await this.table.updateEntity(clean, "Replace", { etag });
    return { ...clean, etag: result.etag };
  }
  async list(cursor, partition = "shared") {
    const iterator = this.table.listEntities({
      queryOptions: { filter: partition === "shared" ? "PartitionKey eq 'shared' and status eq 'ready'" : `PartitionKey eq '${partition}'` }
    }).byPage({ maxPageSize: 60, continuationToken: cursor || undefined });
    const { value } = await iterator.next();
    return { items: value || [], cursor: value?.continuationToken || "" };
  }
  async consume(cost, now) {
    const total = Object.keys(DEFAULT_LIMITS.total).some(field => cost[field]);
    const keys = usageRows(now, this.usagePartition).slice(0, total ? 3 : 2);
    for (let attempt = 0; attempt < 6; attempt++) {
      const rows = await Promise.all(keys.map(async key => {
        try { return await this.table.getEntity(key.partitionKey, key.rowKey); }
        catch (error) { if (error.statusCode === 404) return key; throw error; }
      }));
      const next = planUsage(rows, cost);
      const actions = next.map((row, index) => {
        const clean = { ...row };
        delete clean.etag;
        delete clean.timestamp;
        return rows[index].etag ? ["update", clean, "Replace", { etag: rows[index].etag }] : ["create", clean];
      });
      try { await this.table.submitTransaction(actions); return; }
      catch (error) { if (![409, 412].includes(error.statusCode) || attempt === 5) throw error; }
    }
  }
  stagingReadUrl(path) {
    const now = Date.now();
    const sas = generateBlobSASQueryParameters({
      containerName: "staging", blobName: path, permissions: BlobSASPermissions.parse("r"),
      startsOn: new Date(now - 5 * 60 * 1000), expiresOn: new Date(now + 5 * 60 * 1000),
      protocol: SASProtocol.Https
    }, this.credential);
    return `${this.staging.getBlobClient(path).url}?${sas}`;
  }
  async createUpload(row) {
    for (const path of [row.staging, row.previewStaging].filter(Boolean)) {
      await this.staging.getBlockBlobClient(path).upload(Buffer.alloc(0), 0, { conditions: { ifNoneMatch: "*" } });
    }
  }
  async withUploadLock(path, action) {
    const lease = this.staging.getBlobClient(path).getBlobLeaseClient();
    await lease.acquireLease(60);
    try { return await action(lease.leaseId); }
    finally { await lease.releaseLease(); }
  }
  async stageBlock(path, id, bytes, leaseId) {
    await this.staging.getBlockBlobClient(path).stageBlock(id, bytes, bytes.length, { conditions: { leaseId } });
  }
  async commitBlocks(path, ids, contentType, leaseId) {
    await this.staging.getBlockBlobClient(path).commitBlockList(ids, {
      conditions: { leaseId }, blobHTTPHeaders: { blobContentType: contentType, blobCacheControl: "private, no-store" }
    });
  }
  async stagingProperties(path) {
    const props = await this.staging.getBlobClient(path).getProperties();
    return { size: props.contentLength, type: props.blobType, contentType: props.contentType, etag: props.etag };
  }
  async clearUpload(row) {
    for (const path of [row.staging, row.previewStaging].filter(Boolean)) await this.staging.getBlobClient(path).deleteIfExists();
  }
  async readBytes(path, offset, length) {
    return this.container.getBlobClient(path).downloadToBuffer(offset, length);
  }
  async startDownload(row, owner, now) {
    const rowKey = randomUUID();
    await this.transfers.createEntity({ partitionKey: "download", rowKey, fileId: row.rowKey,
      owner, original: row.original, filename: row.filename, size: row.size,
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000).toISOString(), attempts: "[]" });
    return { url: `/archive-file/${rowKey}`, filename: row.filename, size: row.size };
  }
  async transfer(id, owner, now) {
    const row = await this.transfers.getEntity("download", id);
    if (row.owner !== owner) throw Object.assign(new Error("Nedlastingen tilhører en annen bruker."), { status: 403 });
    if (now >= new Date(row.expiresAt)) throw Object.assign(new Error("Nedlastingen er utløpt. Start på nytt."), { status: 410 });
    return row;
  }
  async reserveRead(id, owner, offset, now) {
    for (let retry = 0; retry < 6; retry++) {
      const row = await this.transfer(id, owner, now);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset % CHUNK_SIZE || offset >= row.size) {
        throw Object.assign(new Error("Ugyldig nedlastingsdel."), { status: 400 });
      }
      const attempts = JSON.parse(row.attempts);
      const index = offset / CHUNK_SIZE;
      const previous = attempts[index] || 0;
      if (previous >= 3) throw Object.assign(new Error("For mange gjentakelser av samme nedlastingsdel."), { status: 429 });
      attempts[index] = previous + 1;
      const clean = { ...row, attempts: JSON.stringify(attempts) };
      delete clean.etag;
      delete clean.timestamp;
      try { await this.transfers.updateEntity(clean, "Replace", { etag: row.etag }); }
      catch (error) { if (error.statusCode === 412 && retry < 5) continue; throw error; }
      const length = Math.min(CHUNK_SIZE, row.size - offset);
      if (previous) await this.consume({ readBytes: length }, now);
      return { row, length };
    }
  }
  async properties(path) {
    const props = await this.container.getBlobClient(path).getProperties();
    return { size: props.contentLength, contentType: props.contentType, etag: props.etag };
  }
  async withTaskLock(action) {
    const lease = this.container.getBlobClient("internal/task-lock").getBlobLeaseClient();
    await lease.acquireLease(60);
    try { return await action(); }
    finally { await lease.releaseLease(); }
  }
  async copy(source, target, etag, type) {
    try {
      await this.container.getBlockBlobClient(target).syncUploadFromURL(this.stagingReadUrl(source), {
        conditions: { ifNoneMatch: "*" }, sourceConditions: { ifMatch: etag },
        blobHTTPHeaders: { blobContentType: type, blobCacheControl: "private, no-store" }
      });
    } catch (error) {
      // Retrying completion after a network failure must not overwrite an archived original.
      if (error.statusCode !== 409 && error.statusCode !== 412) throw error;
      const [from, to] = await Promise.all([this.stagingProperties(source), this.properties(target)]);
      if (from.etag !== etag || from.size !== to.size || from.contentType !== to.contentType) throw error;
    }
  }
}
module.exports = { AzureStore };
