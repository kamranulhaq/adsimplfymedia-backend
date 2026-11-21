import crypto from "node:crypto";

// Single admin. Credentials come from the environment:
//   ADMIN_EMAIL, ADMIN_PASSWORD_HASH (from `npm run hash-password`), SESSION_SECRET
const { ADMIN_EMAIL = "", ADMIN_PASSWORD_HASH = "", SESSION_SECRET = "" } = process.env;
const COOKIE = "asm_admin";
const TTL_SECONDS = 60 * 60 * 12; // 12 hours
// "lax" works when admin and API share a site (admin.example.com + api.example.com).
// Use "none" only if they are on unrelated domains (requires HTTPS).
const SAME_SITE = process.env.COOKIE_SAMESITE === "none" ? "none" : "lax";
const SECURE = process.env.NODE_ENV === "production" || SAME_SITE === "none";

export const authConfigured = Boolean(ADMIN_EMAIL && ADMIN_PASSWORD_HASH && SESSION_SECRET.length >= 32);

/** Format: scrypt$<salt hex>$<hash hex> */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

function verifyPassword(password, stored) {
  const [alg, saltHex, hashHex] = stored.split("$");
  if (alg !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function checkCredentials(email, password) {
  if (!authConfigured || typeof email !== "string" || typeof password !== "string") return false;
  // Always run the password check so timing doesn't reveal whether the email matched.
  const passOk = verifyPassword(password, ADMIN_PASSWORD_HASH);
  return safeEqual(email.trim().toLowerCase(), ADMIN_EMAIL.trim().toLowerCase()) && passOk;
}

const sign = (payload) => crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");

function makeToken() {
  const payload = Buffer.from(JSON.stringify({ sub: ADMIN_EMAIL, exp: Math.floor(Date.now() / 1000) + TTL_SECONDS })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

function readToken(token) {
  if (!token || !authConfigured) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig || !safeEqual(sig, sign(payload))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    return data.exp > Date.now() / 1000 ? data : null;
  } catch {
    return null;
  }
}

function getCookie(req, name) {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return "";
}

export function setSessionCookie(res) {
  res.cookie(COOKIE, makeToken(), { httpOnly: true, secure: SECURE, sameSite: SAME_SITE, maxAge: TTL_SECONDS * 1000, path: "/" });
}

export function clearSessionCookie(res) {
  res.clearCookie(COOKIE, { httpOnly: true, secure: SECURE, sameSite: SAME_SITE, path: "/" });
}

export function currentAdmin(req) {
  return readToken(getCookie(req, COOKIE));
}

/** Blocks the request unless a valid admin session cookie is present. */
export function requireAdmin(req, res, next) {
  if (!currentAdmin(req)) return res.status(401).json({ ok: false, error: "unauthorized" });
  next();
}

/** CSRF guard for state-changing admin requests: the Origin must be an allowed admin origin. */
export function requireAdminOrigin(origins) {
  return (req, res, next) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
    if (!origins.includes(req.headers.origin || "")) return res.status(403).json({ ok: false, error: "bad_origin" });
    next();
  };
}
