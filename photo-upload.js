export const MAX_FILE_SIZE = 250 * 1024 * 1024;
export const CHUNK_SIZE = 4 * 1024 * 1024;
export const UPLOAD_CHUNK_SIZE = 1024 * 1024;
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
export function archiveUrl(url, base = globalThis.location?.href || "https://agreeable-forest-041f30210.8.azurestaticapps.net/") {
  const parsed = new URL(url, base);
  if (parsed.origin !== new URL(base).origin || !/^\/api\/archive\/(?:upload|preview)\/[0-9a-f-]{36}$/.test(parsed.pathname)) {
    throw new Error("Ugyldig arkivadresse.");
  }
  return parsed;
}
export async function uploadBlocks(file, uploadUrl, contentType, onProgress, fetcher = fetch) {
  const base = archiveUrl(uploadUrl);
  async function put(url, body) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetcher(url, { method: "POST", credentials: "same-origin",
          headers: { "Content-Type": "application/octet-stream", "X-Archive-Request": "1" }, body });
        if (response.ok) return;
        const message = (await response.json().catch(() => ({}))).error || `Opplasting avvist (${response.status}).`;
        if (response.status < 500 && response.status !== 408) throw Object.assign(new Error(message), { permanent: true });
      } catch (error) {
        if (error.permanent || attempt === 2) throw error;
      }
      if (attempt === 2) throw new Error("Opplasting mislyktes. Originalen er ikke bekreftet lagret.");
      await new Promise((resolve) => setTimeout(resolve, 750 * (attempt + 1)));
    }
  }
  for (let start = 0; start < file.size; start += UPLOAD_CHUNK_SIZE) {
    const url = new URL(base);
    url.searchParams.set("offset", String(start));
    await put(url, file.slice(start, start + UPLOAD_CHUNK_SIZE));
    onProgress(Math.min(start + UPLOAD_CHUNK_SIZE, file.size), file.size);
  }
}
