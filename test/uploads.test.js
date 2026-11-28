import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { buffer } from "node:stream/consumers";
import { MongoMemoryServer } from "mongodb-memory-server";
import { connectDb, closeDb } from "../src/db.js";
import { saveUpload, listUploads, deleteUpload, findUpload } from "../src/uploads.js";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
let mongo;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await connectDb(mongo.getUri(), "t_up");
});
after(async () => {
  await closeDb();
  await mongo.stop();
});

test("save → find → list → delete", async () => {
  const saved = await saveUpload({ originalname: "My Photo!.png", mimetype: "image/png", buffer: PNG, size: PNG.length });
  assert.match(saved.name, /^my-photo-[0-9a-f]{8}\.png$/);
  assert.equal(saved.url, `/uploads/${saved.name}`);
  const found = await findUpload(saved.name);
  assert.equal(found.contentType, "image/png");
  assert.equal(found.size, PNG.length);
  assert.ok((await buffer(found.stream())).equals(PNG));
  const [first] = await listUploads();
  assert.deepEqual([first.name, first.url, first.size, typeof first.createdAt], [saved.name, saved.url, PNG.length, "string"]);
  assert.equal(await deleteUpload(saved.name), true);
  assert.equal(await findUpload(saved.name), null);
  assert.equal(await deleteUpload(saved.name), false);
});

test("rejects fakes and unsafe names", async () => {
  assert.ok((await saveUpload({ originalname: "x.png", mimetype: "image/png", buffer: Buffer.from("not an image"), size: 12 })).error);
  assert.ok((await saveUpload(undefined)).error);
  assert.equal(await findUpload("../etc/passwd"), null);
  assert.equal(await deleteUpload(".hidden"), false);
});
