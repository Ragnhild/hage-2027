export const MAX_FILE_SIZE = 250 * 1024 * 1024;
export const FILE_TYPES = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
  heic: "image/heic", heif: "image/heif", cr2: "application/octet-stream",
  cr3: "application/octet-stream", nef: "application/octet-stream", arw: "application/octet-stream",
  dng: "application/octet-stream", raf: "application/octet-stream", orf: "application/octet-stream",
  rw2: "application/octet-stream"
};
export function fileType(file) {
  const type = FILE_TYPES[file.name.split(".").at(-1).toLowerCase()];
  if (!type || file.size < 1 || file.size > MAX_FILE_SIZE) throw new Error("Velg en støttet original, maks. 250 MiB per fil.");
  return type;
}
export async function thumbnail(file) {
  const type = fileType(file);
  if (!["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"].includes(type)) return null;
  let image;
  try {
    image = await createImageBitmap(file, { resizeWidth: 640, resizeQuality: "high" });
    const ratio = Math.min(1, 640 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * ratio));
    canvas.height = Math.max(1, Math.round(image.height * ratio));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.78));
    return blob?.size <= 1024 * 1024 ? blob : null;
  } catch { return null; }
  finally { image?.close(); }
}
export function blobUrl(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.hostname !== "hage2027archive.blob.core.windows.net" ||
      !parsed.pathname.startsWith("/archive/")) throw new Error("Ugyldig lagringsadresse.");
  return parsed;
}
export async function uploadBlocks(file, signedUrl, contentType, onProgress, fetcher = fetch) {
  const base = blobUrl(signedUrl);
  const blocks = [];
  const size = 8 * 1024 * 1024;
  async function put(url, body, headers) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetcher(url, { method: "PUT", headers, body });
        if (response.ok) return;
        if (response.status < 500 && response.status !== 408 && response.status !== 429) throw Object.assign(new Error(`Opplasting avvist (${response.status}). Last opp på nytt hvis tillatelsen er utløpt.`), { permanent: true });
      } catch (error) {
        if (error.permanent || attempt === 2) throw error;
      }
      if (attempt === 2) throw new Error("Opplasting mislyktes. Originalen er ikke bekreftet lagret.");
      await new Promise((resolve) => setTimeout(resolve, 750 * (attempt + 1)));
    }
  }
  for (let start = 0; start < file.size; start += size) {
    const id = btoa(String(blocks.length).padStart(6, "0"));
    const url = new URL(base);
    url.searchParams.set("comp", "block");
    url.searchParams.set("blockid", id);
    await put(url, file.slice(start, start + size), { "x-ms-version": "2023-11-03" });
    blocks.push(id);
    onProgress(Math.min(start + size, file.size), file.size);
  }
  const url = new URL(base);
  url.searchParams.set("comp", "blocklist");
  await put(url, `<?xml version="1.0" encoding="utf-8"?><BlockList>${blocks.map((id) => `<Latest>${id}</Latest>`).join("")}</BlockList>`,
    { "Content-Type": "application/xml", "x-ms-blob-content-type": contentType,
      "x-ms-blob-cache-control": "private, no-store", "x-ms-version": "2023-11-03" });
}
