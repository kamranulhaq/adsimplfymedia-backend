// End-to-end: runs the real server against a throwaway MongoDB and drives it over HTTP.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { MongoMemoryServer } from "mongodb-memory-server";
import { hashPassword } from "../src/auth.js";

const PORT = 4987;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = "http://localhost:3001";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const env = (extra) => ({
  PATH: process.env.PATH,
  SYSTEMROOT: process.env.SYSTEMROOT,
  PORT: String(PORT),
  ADMIN_EMAIL: "admin@test.local",
  ADMIN_PASSWORD_HASH: hashPassword("correct-horse-battery"),
  SESSION_SECRET: "s".repeat(40),
  ...extra,
});

let mongo, server, cookie;

async function startServer(extraEnv) {
  const child = spawn(process.execPath, ["src/server.js"], { env: env(extraEnv), stdio: ["ignore", "pipe", "pipe"] });
  child.stderr.on("data", (d) => process.stderr.write(d));
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`server exited ${child.exitCode}`);
    try {
      if ((await fetch(`${BASE}/health`)).ok) return child;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server never became healthy");
}
async function stopServer(child) {
  child.kill();
  if (child.exitCode === null) await once(child, "exit");
}
const adminFetch = (path, init = {}) =>
  fetch(`${BASE}/api/admin${path}`, { ...init, headers: { Origin: ADMIN, Cookie: cookie ?? "", ...init.headers } });

before(async () => {
  mongo = await MongoMemoryServer.create();
  server = await startServer({ MONGODB_URI: mongo.getUri(), MONGODB_DB: "t_e2e" });
});
after(async () => {
  if (server) await stopServer(server);
  await mongo.stop();
});

test("public content is served from MongoDB", async () => {
  const r = await fetch(`${BASE}/api/content`);
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys((await r.json()).content).sort(), ["legal", "process", "seo", "services", "site", "work"]);
});

test("contact form saves a lead", async () => {
  const r = await fetch(`${BASE}/api/contact`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ name: "Test Lead", email: "lead@test.local", phone: "+91 98765 43210", service: "SEO", details: "We need help with SEO." }),
  });
  assert.equal(r.status, 201);
});

test("admin: login, edit content, leads, images", async () => {
  const login = await adminFetch("/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "admin@test.local", password: "correct-horse-battery" }) });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie").split(";")[0];

  const { content } = await (await adminFetch("/content")).json();
  const put = await adminFetch("/content/site", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...content.site, email: "saved@test.local" }) });
  assert.equal(put.status, 200, await put.clone().text());

  const { leads } = await (await adminFetch("/leads")).json();
  assert.equal(leads[0].name, "Test Lead");
  assert.equal(typeof leads[0].id, "number");
  assert.equal((await adminFetch(`/leads/${leads[0].id}`, { method: "DELETE" })).status, 200);
  assert.equal((await adminFetch(`/leads/${leads[0].id}`, { method: "DELETE" })).status, 404);

  const form = new FormData();
  form.append("file", new Blob([PNG], { type: "image/png" }), "logo.png");
  const up = await adminFetch("/uploads", { method: "POST", body: form });
  assert.equal(up.status, 201);
  const { file } = await up.json();

  const img = await fetch(`${BASE}${file.url}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.match(img.headers.get("cache-control"), /immutable/);
  assert.ok(Buffer.from(await img.arrayBuffer()).equals(PNG));
  assert.equal((await (await adminFetch("/uploads")).json()).files[0].name, file.name);

  assert.equal((await adminFetch(`/uploads/${file.name}`, { method: "DELETE" })).status, 200);
  assert.equal((await fetch(`${BASE}${file.url}`)).status, 404);
});

test("data survives a restart", async () => {
  await stopServer(server);
  server = await startServer({ MONGODB_URI: mongo.getUri(), MONGODB_DB: "t_e2e" });
  const { content } = await (await fetch(`${BASE}/api/content`)).json();
  assert.equal(content.site.email, "saved@test.local");
});

test("refuses to start without MONGODB_URI", async () => {
  const child = spawn(process.execPath, ["src/server.js"], { env: env({ PORT: String(PORT + 1) }), stdio: "ignore" });
  const [code] = await once(child, "exit");
  assert.notEqual(code, 0);
});
