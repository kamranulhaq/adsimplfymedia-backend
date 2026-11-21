import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const DATA_DIR = path.resolve(process.env.DATA_DIR || "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, "app.db"));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS content (
    key        TEXT PRIMARY KEY,
    data       TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS leads (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    name TEXT, email TEXT, phone TEXT, company TEXT,
    service TEXT, budget TEXT, details TEXT, page TEXT
  );
`);

// First run: fill any missing content sections from the seed (the site's original copy).
const seed = JSON.parse(fs.readFileSync(new URL("../seed/content.json", import.meta.url), "utf8"));
const insert = db.prepare("INSERT OR IGNORE INTO content (key, data, updated_at) VALUES (?, ?, ?)");
for (const [key, value] of Object.entries(seed)) insert.run(key, JSON.stringify(value), new Date().toISOString());

export function getAllContent() {
  const out = {};
  let updatedAt = "";
  for (const row of db.prepare("SELECT key, data, updated_at FROM content").all()) {
    out[row.key] = JSON.parse(row.data);
    if (row.updated_at > updatedAt) updatedAt = row.updated_at;
  }
  return { content: out, updatedAt };
}

export function getContent(key) {
  const row = db.prepare("SELECT data, updated_at FROM content WHERE key = ?").get(key);
  return row ? { data: JSON.parse(row.data), updatedAt: row.updated_at } : null;
}

export function setContent(key, data) {
  const now = new Date().toISOString();
  db.prepare("INSERT INTO content (key, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at").run(key, JSON.stringify(data), now);
  return now;
}

export function addLead(lead) {
  db.prepare("INSERT INTO leads (created_at, name, email, phone, company, service, budget, details, page) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    new Date().toISOString(), lead.name, lead.email, lead.phone, lead.company, lead.service, lead.budget, lead.details, lead.page,
  );
}

export function listLeads() {
  return db.prepare("SELECT * FROM leads ORDER BY id DESC LIMIT 500").all();
}

export function deleteLead(id) {
  return db.prepare("DELETE FROM leads WHERE id = ?").run(id).changes > 0;
}
