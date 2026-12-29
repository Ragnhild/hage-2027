const { BlobServiceClient, StorageSharedKeyCredential, generateBlobSASQueryParameters,
  BlobSASPermissions, SASProtocol } = require("@azure/storage-blob");
const { TableClient } = require("@azure/data-tables");

class AzureStore {
  constructor() {
    const connection = process.env.ARCHIVE_STORAGE_CONNECTION_STRING;
    if (!connection) throw new Error("Archive storage is not configured.");
    const parts = Object.fromEntries(connection.split(";").filter(Boolean).map((part) => {
      const split = part.indexOf("=");
      return [part.slice(0, split), part.slice(split + 1)];
    }));
    this.account = parts.AccountName;
    this.credential = new StorageSharedKeyCredential(parts.AccountName, parts.AccountKey);
    this.container = BlobServiceClient.fromConnectionString(connection).getContainerClient("archive");
    this.table = TableClient.fromConnectionString(connection, "photos");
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
  sas(path, permissions, minutes, extra = {}) {
    const now = Date.now();
    const sas = generateBlobSASQueryParameters({
      containerName: "archive", blobName: path, permissions: BlobSASPermissions.parse(permissions),
      startsOn: new Date(now - 5 * 60 * 1000), expiresOn: new Date(now + minutes * 60 * 1000),
      protocol: SASProtocol.Https, ...extra
    }, this.credential);
    return `${this.container.getBlobClient(path).url}?${sas}`;
  }
  async writeUrl(path) { return this.sas(path, "cw", 30); }
  async readUrl(path, filename, preview) {
    return this.sas(path, "r", preview ? 15 : 5, {
      cacheControl: "private, no-store",
      contentDisposition: preview ? "inline" : `attachment; filename="photo"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      contentType: preview ? "image/jpeg" : "application/octet-stream"
    });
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
      await this.container.getBlockBlobClient(target).syncUploadFromURL(this.sas(source, "r", 5), {
        conditions: { ifNoneMatch: "*" }, sourceConditions: { ifMatch: etag },
        blobHTTPHeaders: { blobContentType: type, blobCacheControl: "private, no-store" }
      });
    } catch (error) {
      // Retrying completion after a network failure must not overwrite an archived original.
      if (error.statusCode !== 409 && error.statusCode !== 412) throw error;
      const [from, to] = await Promise.all([this.properties(source), this.properties(target)]);
      if (from.etag !== etag || from.size !== to.size || from.contentType !== to.contentType) throw error;
    }
  }
}
module.exports = { AzureStore };
