import { mediaUrl } from "./api";

/** Keeps the original file name when the URL already has one. */
export function fileNameFromUrl(url: string, fallback: string): string {
  try {
    const path = new URL(url, window.location.href).pathname;
    const base = decodeURIComponent(path.split("/").pop() || "");
    return base || fallback;
  } catch {
    return fallback;
  }
}

/**
 * Saves a photo or video to the device.
 * The file lives on the API origin, so a plain <a download> is ignored by
 * some browsers. Fetching it into a blob makes the download start directly.
 * If the fetch fails, the media opens in a new tab so it can still be saved.
 */
export async function downloadMediaFile(
  url: string,
  fallbackName = "nexachat-media"
): Promise<boolean> {
  const full = mediaUrl(url);
  if (!full) return false;

  try {
    const response = await fetch(full);
    if (!response.ok) throw new Error("download failed");

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = objectUrl;
    link.download = fileNameFromUrl(full, fallbackName);
    document.body.appendChild(link);
    link.click();
    link.remove();

    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
    return true;
  } catch {
    window.open(full, "_blank", "noopener");
    return false;
  }
}
