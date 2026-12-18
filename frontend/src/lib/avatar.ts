/**
 * Turns a picked profile photo into a small square JPEG data URL.
 * Storing it in the profile record keeps the DP safe across server restarts.
 *
 * The backend caps profilePic at 800,000 characters and the JSON body at
 * 1 MB, so the output is compressed until it fits safely below both limits.
 */
const MAX_CHARS = 700_000;

export async function avatarDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read image"));
      el.src = objectUrl;
    });

    if (!img.naturalWidth || !img.naturalHeight) {
      throw new Error("Could not read image");
    }

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas not supported");

    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const sx = (img.naturalWidth - side) / 2;
    const sy = (img.naturalHeight - side) / 2;

    // Try a few sizes/qualities until the data URL is small enough.
    const attempts: Array<{ size: number; quality: number }> = [
      { size: 512, quality: 0.85 },
      { size: 512, quality: 0.7 },
      { size: 400, quality: 0.7 },
      { size: 320, quality: 0.65 },
      { size: 256, quality: 0.6 },
    ];

    let last = "";

    for (const { size, quality } of attempts) {
      canvas.width = size;
      canvas.height = size;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);

      last = canvas.toDataURL("image/jpeg", quality);
      if (last.length <= MAX_CHARS) return last;
    }

    if (!last) throw new Error("Could not prepare image");
    return last;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
