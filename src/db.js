import fs from "node:fs";
import { MongoClient } from "mongodb";

const seed = JSON.parse(fs.readFileSync(new URL("../seed/content.json", import.meta.url), "utf8"));

let client;
/** The connected database; set by connectDb(). */
export let db;

/** Connects to MongoDB and fills any missing content sections from the seed (the site's original copy). Call once before serving. */
export async function connectDb(uri = process.env.MONGODB_URI, dbName = process.env.MONGODB_DB || "adsimplify") {
  if (!uri) throw new Error("MONGODB_URI is not set (see backend/.env.example).");
  client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 });
  await client.connect();
  db = client.db(dbName);
  const now = new Date().toISOString();
  await db.collection("content").bulkWrite(
    Object.entries(seed).map(([key, data]) => ({
      updateOne: { filter: { _id: key }, update: { $setOnInsert: { data, updatedAt: now } }, upsert: true },
    })),
  );
  return db;
}

export async function closeDb() {
  await client?.close();
  client = db = undefined;
}

export async function getAllContent() {
  const content = {};
  let updatedAt = "";
  for (const row of await db.collection("content").find().toArray()) {
    content[row._id] = row.data;
    if (row.updatedAt > updatedAt) updatedAt = row.updatedAt;
  }
  return { content, updatedAt };
}

export async function getContent(key) {
  const row = await db.collection("content").findOne({ _id: key });
  return row ? { data: row.data, updatedAt: row.updatedAt } : null;
}

export async function setContent(key, data) {
  const updatedAt = new Date().toISOString();
  await db.collection("content").updateOne({ _id: key }, { $set: { data, updatedAt } }, { upsert: true });
  return updatedAt;
}

export async function addLead(lead) {
  const { seq } = await db.collection("counters").findOneAndUpdate({ _id: "leads" }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
  const { name, email, phone, company, service, budget, details, page } = lead;
  await db.collection("leads").insertOne({ _id: seq, created_at: new Date().toISOString(), name, email, phone, company, service, budget, details, page });
  return seq;
}

export async function listLeads() {
  const rows = await db.collection("leads").find().sort({ _id: -1 }).limit(500).toArray();
  return rows.map(({ _id, ...rest }) => ({ id: _id, ...rest }));
}

export async function deleteLead(id) {
  return (await db.collection("leads").deleteOne({ _id: id })).deletedCount > 0;
}
