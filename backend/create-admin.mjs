/**
 * Helper script to safely create or update a Grownotix admin account in Cloudflare D1.
 * Avoids PowerShell quote / `$` escaping issues and guarantees proper PBKDF2-SHA256 hashing.
 *
 * Usage (inside backend/):
 *   node create-admin.mjs
 *   npx wrangler d1 execute grownotix_db --remote --file=./seed_admin.sql
 *   del seed_admin.sql
 */

import crypto from "node:crypto";
import fs from "node:fs";
import readline from "node:readline";

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

const lineIterator = rl[Symbol.asyncIterator]();

async function ask(question) {
  process.stdout.write(question);
  const { value, done } = await lineIterator.next();
  return done ? "" : value;
}

function sqlQuote(str) {
  return `'${String(str).replace(/'/g, "''")}'`;
}

async function main() {
  console.log("\n=== Grownotix Admin Account Generator ===\n");

  const rawUser = await ask("Enter admin username (press Enter for 'admin'): ");
  const username = rawUser.trim() || "admin";

  const password = await ask("Enter a NEW strong password: ");
  rl.close();

  if (!password || password.length < 8) {
    console.error("\nError: Password must be at least 8 characters long.");
    process.exit(1);
  }

  const salt = crypto.randomBytes(16);
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 32, "sha256");
  const passwordHash = `pbkdf2$100000$${salt.toString("hex")}$${hash.toString("hex")}`;

  const sql =
    `INSERT INTO admins (username, password_hash)\n` +
    `VALUES (${sqlQuote(username)}, ${sqlQuote(passwordHash)})\n` +
    `ON CONFLICT(username) DO UPDATE SET password_hash = excluded.password_hash;\n`;

  fs.writeFileSync("seed_admin.sql", sql, "utf8");

  console.log("\nSUCCESS! Saved hashed admin credentials to backend/seed_admin.sql");
  console.log(`Username: ${username}`);
  console.log("\nNow run these 2 commands:");
  console.log("  npx wrangler d1 execute grownotix_db --remote --file=./seed_admin.sql");
  console.log("  Remove-Item seed_admin.sql");
  console.log("");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
