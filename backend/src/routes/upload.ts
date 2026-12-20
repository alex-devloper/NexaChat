import { Router, Request } from "express";
import multer from "multer";
import fs from "fs/promises";
import os from "os";
import path from "path";
import crypto from "crypto";
import { requireAuth } from "../middleware/auth";
import { uploadLimiter } from "../middleware/rateLimit";
import { saveFile } from "../storage";
import User from "../models/User";
import { featuresFor } from "../lib/plans";

const router = Router();

const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 MB

/**
 * Whitelist: only these MIME types are accepted. Anything else is rejected
 * before it ever reaches storage.
 */
const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "audio/webm",
  "audio/mpeg",
  "audio/mp4",
  "audio/ogg",
  "audio/wav",
  "audio/x-wav",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
]);

function normalizedMime(file: Express.Multer.File): string {
  return (file.mimetype || "").split(";")[0].trim().toLowerCase();
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, _file, cb) =>
      cb(null, `nexa-${Date.now()}-${crypto.randomBytes(8).toString("hex")}`),
  }),
  limits: { fileSize: MAX_FILE_SIZE, files: 1 },
  fileFilter: (_req: Request, file: Express.Multer.File, cb) => {
    const mime = normalizedMime(file);

    if (!ALLOWED_MIME_TYPES.has(mime)) {
      return cb(
        new Error(
          `File type not allowed: ${mime || "unknown"}. Allowed: images, video, audio, PDF.`
        )
      );
    }

    return cb(null, true);
  },
});

/**
 * Best-effort magic-byte check so a client cannot lie about the MIME type.
 * Returns true when the buffer matches the claimed type (or when we have no
 * signature for that type, e.g. plain text).
 */
function magicMatches(buffer: Buffer, mime: string): boolean {
  const b = buffer;
  if (b.length < 4) return false;

  const starts = (bytes: number[]) =>
    bytes.every((byte, i) => b[i] === byte);

  switch (mime) {
    case "image/jpeg":
      return starts([0xff, 0xd8, 0xff]);
    case "image/png":
      return starts([0x89, 0x50, 0x4e, 0x47]);
    case "image/gif":
      return starts([0x47, 0x49, 0x46, 0x38]);
    case "image/webp":
      return (
        b.length >= 12 &&
        b.toString("ascii", 0, 4) === "RIFF" &&
        b.toString("ascii", 8, 12) === "WEBP"
      );
    case "application/pdf":
      return b.toString("ascii", 0, 4) === "%PDF";
    case "video/mp4":
    case "video/quicktime":
    case "audio/mp4":
      return b.length >= 8 && b.toString("ascii", 4, 8) === "ftyp";
    case "video/webm":
    case "audio/webm":
      return starts([0x1a, 0x45, 0xdf, 0xa3]);
    case "audio/ogg":
      return b.toString("ascii", 0, 4) === "OggS";
    case "audio/wav":
      return (
        b.length >= 12 &&
        b.toString("ascii", 0, 4) === "RIFF" &&
        b.toString("ascii", 8, 12) === "WAVE"
      );
    case "audio/mpeg":
      return (
        starts([0xff, 0xfb]) ||
        starts([0xff, 0xf3]) ||
        b.toString("ascii", 0, 3) === "ID3"
      );
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return starts([0x50, 0x4b, 0x03, 0x04]); // zip
    case "application/msword":
      return starts([0xd0, 0xcf, 0x11, 0xe0]); // OLE2
    case "text/plain":
      return true;
    default:
      return true;
  }
}

function absoluteUrl(req: Request, url: string): string {
  if (/^https?:\/\//i.test(url)) return url;

  const base =
    (process.env.PUBLIC_BASE_URL || "").replace(/\/+$/, "") ||
    `${req.protocol}://${req.get("host")}`;

  return `${base}${url.startsWith("/") ? "" : "/"}${url}`;
}

/** POST /api/upload — private; requires Bearer token. */
router.post(
  "/",
  requireAuth,
  uploadLimiter,
  (req, res) => {
    upload.single("file")(req, res, async (err: unknown) => {
      if (err) {
        const message =
          err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE"
            ? "File is too large (max 25 MB)"
            : (err as Error).message || "Upload failed";

        return res.status(400).json({ message });
      }

      const file = req.file;
      if (!file) {
        return res.status(400).json({ message: "No file provided" });
      }

      const mime = normalizedMime(file);

      // Plan limit: free 5 MB, Pro and Business 25 MB.
      const uploader = await User.findById(req.userId)
        .select("plan planExpiresAt")
        .lean();
      const { maxUploadMb } = featuresFor(uploader);
      if (file.size > maxUploadMb * 1024 * 1024) {
        await fs.unlink(file.path).catch(() => {});
        return res.status(413).json({
          message:
            maxUploadMb < MAX_FILE_SIZE / (1024 * 1024)
              ? `File is too large. Free limit is ${maxUploadMb} MB. Upgrade to Pro for 25 MB.`
              : `File is too large (max ${maxUploadMb} MB)`,
        });
      }

      try {
        const buffer = await fs.readFile(file.path);

        if (!magicMatches(buffer, mime)) {
          await fs.unlink(file.path).catch(() => {});
          return res
            .status(400)
            .json({ message: "File content does not match its type" });
        }

        const { url, fileName } = await saveFile({
          buffer,
          originalName: file.originalname || "upload",
          mimeType: mime,
        });

        await fs.unlink(file.path).catch(() => {});

        return res.status(201).json({
          file: {
            url: absoluteUrl(req, url),
            name: fileName,
            type: mime,
            size: file.size,
          },
        });
      } catch (uploadErr) {
        await fs.unlink(file.path).catch(() => {});
        console.error("upload error:", uploadErr);
        return res.status(500).json({
          message: "Could not store file",
        });
      }
    });
  }
);

export default router;
