const { createHash } = require("node:crypto");
const { UPLOAD_CHUNK_SIZE: CHUNK_SIZE } = require("./archive-limits");
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const blockId = index => Buffer.from(String(index).padStart(6, "0")).toString("base64");

function pending(row, user, now) {
  if (row.uploader !== user) fail(403, "Bare opplasteren kan fullføre denne opplastingen.");
  if (row.status !== "pending") fail(409, "Opplastingen er allerede ferdig.");
  if (row.uploadProtocol !== 2) fail(410, "Denne gamle opplastingen er utløpt. Oppdater siden og last opp på nytt.");
  if (now - new Date(row.createdAt) > 24 * 60 * 60 * 1000) fail(410, "Opplastingen er utløpt. Last opp på nytt.");
}
async function receiveChunk(store, id, user, kind, offset, bytes, now) {
  if (!["original", "preview"].includes(kind) || !Number.isSafeInteger(offset) || offset < 0 ||
      offset % CHUNK_SIZE || !Buffer.isBuffer(bytes) || !bytes.length || bytes.length > CHUNK_SIZE) {
    fail(400, "Ugyldig opplastingsdel.");
  }
  const initial = await store.get(id);
  pending(initial, user, now);
  if (kind === "preview" && !initial.preview) fail(400, "Denne opplastingen har ingen forhåndsvisning.");
  const total = kind === "original" ? initial.size : initial.previewSize;
  if (offset >= total || bytes.length !== Math.min(CHUNK_SIZE, total - offset)) fail(400, "Opplastingsdelen stemmer ikke med filstørrelsen.");
  const field = kind === "original" ? "originalBlocks" : "previewBlocks";
  const index = offset / CHUNK_SIZE;
  const hash = createHash("sha256").update(bytes).digest("hex");
  const received = JSON.parse(initial[field]);
  if (index < received.length) {
    if (received[index] !== hash) fail(409, "En mottatt opplastingsdel kan ikke erstattes.");
    return { received: Math.min(received.length * CHUNK_SIZE, total), total };
  }
  const path = kind === "original" ? initial.staging : initial.previewStaging;
  return store.withUploadLock(path, async leaseId => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = await store.get(id);
      pending(row, user, now);
      const total = kind === "original" ? row.size : row.previewSize;
      if (offset >= total || bytes.length !== Math.min(CHUNK_SIZE, total - offset)) fail(400, "Opplastingsdelen stemmer ikke med filstørrelsen.");
      const blocks = JSON.parse(row[field]);
      if (index < blocks.length) {
        if (blocks[index] !== hash) fail(409, "En mottatt opplastingsdel kan ikke erstattes.");
        return { received: Math.min(blocks.length * CHUNK_SIZE, total), total };
      }
      if (index !== blocks.length) fail(409, "Last opp delene i riktig rekkefølge.");
      await store.stageBlock(path, blockId(index), bytes, leaseId);
      blocks.push(hash);
      try {
        await store.replace({ ...row, [field]: JSON.stringify(blocks) }, row.etag);
        return { received: offset + bytes.length, total };
      } catch (error) {
        if (error.statusCode !== 412 || attempt === 4) throw error;
      }
    }
  });
}
async function finishUpload(store, id, user, now) {
  const initial = await store.get(id);
  if (initial.status === "ready") return initial;
  pending(initial, user, now);
  const saved = await store.withUploadLock(initial.staging, async leaseId => {
    const row = await store.get(id);
    if (row.status === "ready") return row;
    pending(row, user, now);
    const original = JSON.parse(row.originalBlocks);
    const preview = JSON.parse(row.previewBlocks);
    if (original.length !== Math.ceil(row.size / CHUNK_SIZE) ||
        preview.length !== Math.ceil(row.previewSize / CHUNK_SIZE)) fail(400, "Opplastingen er ufullstendig.");
    await store.commitBlocks(row.staging, original.map((_, index) => blockId(index)), row.contentType, leaseId);
    const props = await store.stagingProperties(row.staging);
    if (props.size !== row.size || props.type !== "BlockBlob" || props.contentType !== row.contentType) fail(400, "Opplastingen avviker fra originalfilen.");
    if (row.preview) {
      await store.withUploadLock(row.previewStaging, async previewLease => {
        await store.commitBlocks(row.previewStaging, preview.map((_, index) => blockId(index)), "image/jpeg", previewLease);
        const props = await store.stagingProperties(row.previewStaging);
        if (props.size !== row.previewSize || props.type !== "BlockBlob" || props.contentType !== "image/jpeg") fail(400, "Ugyldig forhåndsvisning.");
        await store.copy(row.previewStaging, row.preview, props.etag, "image/jpeg");
      });
    }
    await store.copy(row.staging, row.original, props.etag, row.contentType);
    return store.replace({ ...row, status: "ready" }, row.etag);
  });
  await store.clearUpload(saved).catch(() => {});
  return saved;
}
module.exports = { receiveChunk, finishUpload };
