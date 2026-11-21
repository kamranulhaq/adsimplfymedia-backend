// Usage: npm run hash-password -- "your-strong-password"
// Prints ADMIN_PASSWORD_HASH and a fresh SESSION_SECRET for backend/.env
import crypto from "node:crypto";
import { hashPassword } from "../src/auth.js";

const pw = process.argv[2];
if (!pw || pw.length < 10) {
  console.error('Give a password of at least 10 characters: npm run hash-password -- "your-password"');
  process.exit(1);
}
console.log(`ADMIN_PASSWORD_HASH=${hashPassword(pw)}`);
console.log(`SESSION_SECRET=${crypto.randomBytes(32).toString("hex")}`);
