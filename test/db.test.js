import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { MongoMemoryServer } from "mongodb-memory-server";
import { connectDb, closeDb, getAllContent, getContent, setContent, addLead, listLeads, deleteLead } from "../src/db.js";

let mongo;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await connectDb(mongo.getUri(), "t_db");
});
after(async () => {
  await closeDb();
  await mongo.stop();
});

test("seeds every section and never overwrites edits", async () => {
  const { content, updatedAt } = await getAllContent();
  assert.deepEqual(Object.keys(content).sort(), ["legal", "process", "seo", "services", "site", "work"]);
  assert.ok(updatedAt);
  await setContent("site", { ...content.site, email: "x@y.com" });
  await closeDb();
  await connectDb(mongo.getUri(), "t_db"); // re-seeding on restart must not reset edits
  assert.equal((await getContent("site")).data.email, "x@y.com");
  assert.equal(await getContent("nope"), null);
});

test("leads get increasing numeric ids, newest first, deletable", async () => {
  const base = { name: "A", email: "a@b.co", phone: "1", company: "", service: "SEO", budget: "", details: "hi", page: "/contact" };
  const a = await addLead(base);
  const b = await addLead({ ...base, name: "B" });
  assert.equal(b, a + 1);
  const leads = await listLeads();
  assert.deepEqual([leads[0].id, leads[0].name, leads[1].id], [b, "B", a]);
  assert.equal(typeof leads[0].created_at, "string");
  assert.equal("_id" in leads[0], false);
  assert.equal(await deleteLead(a), true);
  assert.equal(await deleteLead(a), false);
});
