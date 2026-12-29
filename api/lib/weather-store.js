class WeatherStore {
  constructor(table) {
    if (!table && !process.env.ARCHIVE_STORAGE_CONNECTION_STRING) throw new Error("Weather storage is not configured.");
    this.table = table || require("@azure/data-tables").TableClient
      .fromConnectionString(process.env.ARCHIVE_STORAGE_CONNECTION_STRING, "weather");
  }
  async save(row) {
    for (let attempt = 0; attempt < 3; attempt++) {
      let previous;
      try { previous = await this.table.getEntity(row.partitionKey, row.rowKey); }
      catch (error) { if (error.statusCode !== 404) throw error; }
      if (previous?.rawJson === row.rawJson) return false;
      const next = { ...row, originalRawJson: previous?.originalRawJson || previous?.rawJson || row.rawJson,
        firstRetrievedAt: previous?.firstRetrievedAt || previous?.retrievedAt || row.retrievedAt };
      try {
        if (previous) await this.table.updateEntity(next, "Replace", { etag: previous.etag });
        else await this.table.createEntity(next);
        return true;
      } catch (error) {
        if (![409, 412].includes(error.statusCode) || attempt === 2) throw error;
      }
    }
  }
  async list(station, from, to) {
    const rows = [];
    const filter = `PartitionKey eq '${station}' and RowKey ge '${from}-' and RowKey le '${to}-z'`;
    for await (const row of this.table.listEntities({ queryOptions: { filter } })) rows.push(row);
    return rows.sort((a, b) => a.rowKey.localeCompare(b.rowKey));
  }
  async metadata(id) {
    try { return await this.table.getEntity("station", id); }
    catch (error) { if (error.statusCode === 404) return null; throw error; }
  }
  async status() {
    try { return await this.table.getEntity("job", "latest"); }
    catch (error) { if (error.statusCode === 404) return null; throw error; }
  }
  async complete(stationData, summary) {
    for (const station of stationData) {
      await this.table.upsertEntity({ partitionKey: "station", rowKey: station.id,
        metadataJson: JSON.stringify(station) }, "Replace");
    }
    await this.table.upsertEntity({ partitionKey: "job", rowKey: "latest", ...summary }, "Replace");
  }
}
module.exports = { WeatherStore };
