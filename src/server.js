import { pipeline } from "node:stream/promises";
import express from "express";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import { cleanLead, validateLead } from "./validate.js";
import { emailLead, emailEnabled } from "./deliver.js";
import { connectDb, getAllContent, getContent, setContent, addLead, listLeads, deleteLead } from "./db.js";
import { schemas, CONTENT_KEYS, crossCheck } from "./schema.js";
import { authConfigured, checkCredentials, setSessionCookie, clearSessionCookie, currentAdmin, requireAdmin, requireAdminOrigin } from "./auth.js";
import { upload, saveUpload, listUploads, deleteUpload, findUpload } from "./uploads.js";

const PORT = Number(process.env.PORT || 4000);
const list = (v, fallback) => (v || fallback).split(",").map((s) => s.trim()).filter(Boolean);
// Website origin(s): may post the contact form.
const SITE_ORIGINS = list(process.env.CORS_ORIGINS, "http://localhost:3000");
// Admin panel origin(s): may log in and edit content (cookies allowed).
const ADMIN_ORIGINS = list(process.env.ADMIN_ORIGINS, "http://localhost:3001");
// The website's revalidation hook, called after every content change.
const REVALIDATE_URL = process.env.REVALIDATE_URL || "http://localhost:3000/api/revalidate";
const REVALIDATE_SECRET = process.env.REVALIDATE_SECRET || "";

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", Number(process.env.TRUST_PROXY || 0));
app.use(express.json({ limit: "512kb" }));

app.get("/health", (_req, res) => res.json({ ok: true }));

// ---------- Public ----------

// Uploaded images (public, cacheable; names are unique so they never change).
app.get("/uploads/:name", async (req, res) => {
  const file = await findUpload(req.params.name);
  if (!file) return res.status(404).json({ ok: false, error: "not_found" });
  res.set({ "Content-Type": file.contentType, "Content-Length": String(file.size), "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" });
  try {
    await pipeline(file.stream(), res);
  } catch {
    res.destroy(); // headers are already sent; just drop the connection
  }
});

// Site content, read by the website at build/revalidate time.
app.get("/api/content", cors(), async (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(await getAllContent());
});

const contactLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false });

app.options("/api/contact", cors({ origin: SITE_ORIGINS, methods: ["POST"] }));
app.post("/api/contact", cors({ origin: SITE_ORIGINS, methods: ["POST"] }), contactLimiter, async (req, res) => {
  // Honeypot: real visitors never see the "website" field.
  if (typeof req.body?.website === "string" && req.body.website.trim() !== "") return res.status(200).json({ ok: true });
  const lead = cleanLead(req.body);
  const errors = validateLead(lead);
  if (Object.keys(errors).length) return res.status(422).json({ ok: false, errors });
  // Save first: if the database is down the visitor gets an error, not a false "sent".
  await addLead(lead);
  try {
    await emailLead(lead);
  } catch (err) {
    console.error("Lead email failed (lead is saved in the admin panel):", err);
  }
  res.status(201).json({ ok: true });
});

// ---------- Admin ----------

const admin = express.Router();
admin.use(cors({ origin: ADMIN_ORIGINS, credentials: true, methods: ["GET", "POST", "PUT", "DELETE"] }));
admin.use(requireAdminOrigin(ADMIN_ORIGINS));

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: "draft-7", legacyHeaders: false, skipSuccessfulRequests: true });

admin.post("/login", loginLimiter, (req, res) => {
  if (!authConfigured) return res.status(503).json({ ok: false, error: "Admin login is not configured on the server (see backend/.env.example)." });
  if (!checkCredentials(req.body?.email, req.body?.password)) return res.status(401).json({ ok: false, error: "Wrong email or password." });
  setSessionCookie(res);
  res.json({ ok: true });
});

admin.post("/logout", (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

admin.get("/me", (req, res) => {
  const me = currentAdmin(req);
  res.status(me ? 200 : 401).json(me ? { ok: true, email: me.sub } : { ok: false });
});

admin.use(requireAdmin);

admin.get("/content", async (_req, res) => res.json(await getAllContent()));

admin.put("/content/:key", async (req, res) => {
  const { key } = req.params;
  if (!CONTENT_KEYS.includes(key)) return res.status(404).json({ ok: false, error: "Unknown section." });
  const parsed = schemas[key].safeParse(req.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return res.status(422).json({ ok: false, error: `${issue.path.map((p) => (typeof p === "number" ? `#${p + 1}` : p)).join(" › ") || key}: ${friendly(issue)}`, issues: parsed.error.issues });
  }
  const problem = crossCheck(key, parsed.data, (await getContent(key))?.data);
  if (problem) return res.status(422).json({ ok: false, error: problem });
  const updatedAt = await setContent(key, parsed.data);
  const live = await revalidateSite();
  res.json({ ok: true, updatedAt, live });
});

admin.get("/uploads", async (_req, res) => res.json({ files: await listUploads() }));

admin.post("/uploads", upload.single("file"), async (req, res) => {
  const saved = await saveUpload(req.file);
  if (saved.error) return res.status(422).json({ ok: false, error: saved.error });
  res.status(201).json({ ok: true, file: saved });
});

admin.delete("/uploads/:name", async (req, res) => {
  const ok = await deleteUpload(req.params.name);
  res.status(ok ? 200 : 404).json({ ok });
});

admin.get("/leads", async (_req, res) => res.json({ leads: await listLeads() }));

admin.delete("/leads/:id", async (req, res) => {
  const ok = await deleteLead(Number(req.params.id));
  res.status(ok ? 200 : 404).json({ ok });
});

app.use("/api/admin", admin);

/** Plain-language validation messages for the admin panel. */
function friendly(issue) {
  if (issue.code === "too_small" && issue.origin === "string") return issue.minimum === 1 ? "can't be empty" : `needs at least ${issue.minimum} characters`;
  if (issue.code === "too_big" && issue.origin === "string") return `is too long (max ${issue.maximum} characters)`;
  if (issue.code === "too_big" && issue.origin === "array") return `can have at most ${issue.maximum} items`;
  if (issue.code === "invalid_format" && issue.format === "url") return "must be a full link starting with https://";
  return issue.message;
}

/** Tells the website to drop its cached content. Returns whether it confirmed. */
async function revalidateSite() {
  if (!REVALIDATE_SECRET) return false;
  try {
    const r = await fetch(REVALIDATE_URL, { method: "POST", headers: { Authorization: `Bearer ${REVALIDATE_SECRET}` }, signal: AbortSignal.timeout(5000) });
    return r.ok;
  } catch (err) {
    console.warn("Website revalidation failed:", err.message);
    return false;
  }
}

// Multer errors (e.g. file too large) and anything unexpected.
app.use((err, _req, res, _next) => {
  if (err?.code === "LIMIT_FILE_SIZE") return res.status(413).json({ ok: false, error: "Image is larger than 5 MB." });
  console.error(err);
  res.status(500).json({ ok: false, error: "server_error" });
});

app.use((_req, res) => res.status(404).json({ ok: false, error: "not_found" }));

connectDb()
  .then(() =>
    app.listen(PORT, () => {
      console.log(`AdSimplify API on :${PORT}`);
      console.log(`  database: MongoDB connected`);
      console.log(`  email: ${emailEnabled ? "on" : "off (leads saved to the admin panel only)"}`);
      console.log(`  admin login: ${authConfigured ? "configured" : "NOT configured (set ADMIN_EMAIL, ADMIN_PASSWORD_HASH, SESSION_SECRET)"}`);
      console.log(`  site origins: ${SITE_ORIGINS.join(", ")} | admin origins: ${ADMIN_ORIGINS.join(", ")}`);
    }),
  )
  .catch((err) => {
    console.error(`Can't connect to MongoDB: ${err.message}`);
    process.exit(1);
  });
