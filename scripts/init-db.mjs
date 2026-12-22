import fs from "fs";
import path from "path";
import pg from "pg";

const { Pool } = pg;

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  for (const raw of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim();
    if (!process.env[k]) process.env[k] = v;
  }
}

loadEnvLocal();

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL missing.");
  process.exit(1);
}

const pool = new Pool({
  connectionString: url,
  ssl: url.includes("localhost") ? false : { rejectUnauthorized: true },
  connectionTimeoutMillis: 15000,
});

try {
  const res = await pool.query("SELECT version(), current_database()");
  console.log("Connected to Neon Postgres:", res.rows[0].current_database);
  console.log("Version:", res.rows[0].version.split(" ").slice(0, 2).join(" "));
} catch (err) {
  console.error("Connection failed:", err.message);
  process.exit(1);
} finally {
  await pool.end();
}
