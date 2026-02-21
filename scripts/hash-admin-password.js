const crypto = require("crypto");

const salt = process.argv[2];
const password = process.argv[3];

if (!salt || !password) {
  console.error("Usage: node scripts/hash-admin-password.js <salt> <password>");
  process.exit(1);
}

const hash = crypto.createHash("sha256").update(`${salt}:${password}`).digest("hex");
console.log(hash);
