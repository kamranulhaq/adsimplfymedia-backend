import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import multer from "multer";
import { DATA_DIR } from "./db.js";

export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// Raster images only: SVG can carry scripts, so it is not accepted.
const TYPES = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif", "image/avif": ".avif" };
const MAX_BYTES = 5 * 1024 * 1024;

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

export function saveUpload(file) {
  if (!file) return { error: "Choose a JPG, PNG, WebP, GIF or AVIF image (max 5 MB)." };
  if (!looksLikeImage(file.buffer)) return { error: "That file isn't a valid image." };
  const base = path
    .basename(file.originalname, path.extname(file.originalname))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "image";
  const name = `${base}-${crypto.randomBytes(4).toString("hex")}${TYPES[file.mimetype]}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), file.buffer);
  return { name, url: `/uploads/${name}`, size: file.size };
}

export function listUploads() {
  return fs
    .readdirSync(UPLOAD_DIR)
    .filter((n) => /^[\w.-]+$/.test(n))
    .map((name) => {
      const st = fs.statSync(path.join(UPLOAD_DIR, name));
      return { name, url: `/uploads/${name}`, size: st.size, createdAt: st.mtime.toISOString() };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function deleteUpload(name) {
  if (!/^[\w.-]+$/.test(name) || name.startsWith(".")) return false;
  const p = path.join(UPLOAD_DIR, name);
  if (!fs.existsSync(p)) return false;
  fs.unlinkSync(p);
  return true;
}
