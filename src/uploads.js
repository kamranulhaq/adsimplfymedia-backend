import path from "node:path";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import multer from "multer";
import { GridFSBucket } from "mongodb";
import { db } from "./db.js";

// Raster images only: SVG can carry scripts, so it is not accepted.
const TYPES = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif", "image/avif": ".avif" };
const MAX_BYTES = 5 * 1024 * 1024;

// Images are stored in MongoDB (GridFS bucket "uploads"), so the API keeps nothing on local disk.
const bucket = () => new GridFSBucket(db, { bucketName: "uploads" });
const safeName = (name) => /^[\w.-]+$/.test(name) && !name.startsWith(".");

// Magic-number check so a renamed file can't pose as an image.
function looksLikeImage(buf) {
  const hex = buf.subarray(0, 12).toString("hex");
  return (
    hex.startsWith("ffd8ff") || // jpeg
    hex.startsWith("89504e47") || // png
    hex.startsWith("47494638") || // gif
    (hex.startsWith("52494646") && buf.subarray(8, 12).toString() === "WEBP") ||
    buf.subarray(4, 12).toString().startsWith("ftypavi")
  );
}

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, Boolean(TYPES[file.mimetype])),
});

export async function saveUpload(file) {
  if (!file) return { error: "Choose a JPG, PNG, WebP, GIF or AVIF image (max 5 MB)." };
  if (!looksLikeImage(file.buffer)) return { error: "That file isn't a valid image." };
  const base = path
    .basename(file.originalname, path.extname(file.originalname))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "image";
  const name = `${base}-${crypto.randomBytes(4).toString("hex")}${TYPES[file.mimetype]}`;
  await pipeline(Readable.from([file.buffer]), bucket().openUploadStream(name, { metadata: { contentType: file.mimetype } }));
  return { name, url: `/uploads/${name}`, size: file.size };
}

export async function listUploads() {
  const files = await bucket().find({}, { sort: { uploadDate: -1 } }).toArray();
  return files
    .filter((f) => safeName(f.filename))
    .map((f) => ({ name: f.filename, url: `/uploads/${f.filename}`, size: f.length, createdAt: f.uploadDate.toISOString() }));
}

/** Looks up an image for serving; null if the name is unsafe or unknown. */
export async function findUpload(name) {
  if (!safeName(name)) return null;
  const [file] = await bucket().find({ filename: name }).limit(1).toArray();
  if (!file) return null;
  return {
    contentType: file.metadata?.contentType || "application/octet-stream",
    size: file.length,
    stream: () => bucket().openDownloadStream(file._id),
  };
}

export async function deleteUpload(name) {
  if (!safeName(name)) return false;
  const files = await bucket().find({ filename: name }).toArray();
  for (const f of files) await bucket().delete(f._id);
  return files.length > 0;
}
