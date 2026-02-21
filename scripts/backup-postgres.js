const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("Missing DATABASE_URL env var.");
    process.exit(1);
  }

  const pool = new Pool({
    connectionString,
    ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: false },
  });

  try {
    const result = await pool.query("SELECT data, updated_at FROM clicker_store WHERE id = 1");
    const row = result.rows[0];
    if (!row) {
      console.error("No clicker_store row found (id=1).");
      process.exit(1);
    }

    const backupsDir = path.join(process.cwd(), "backups");
    if (!fs.existsSync(backupsDir)) fs.mkdirSync(backupsDir, { recursive: true });

    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const outputFile = path.join(backupsDir, `clicker-backup-${stamp}.json`);
    const payload = {
      exportedAt: new Date().toISOString(),
      sourceUpdatedAt: row.updated_at,
      data: row.data,
    };

    fs.writeFileSync(outputFile, JSON.stringify(payload, null, 2), "utf8");
    console.log(`Backup created: ${outputFile}`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Backup failed:", error?.message || error);
  process.exit(1);
});
