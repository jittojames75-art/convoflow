import dotenv from "dotenv";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool } from "pg";

dotenv.config({ path: [".env", "../.env"] });

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be configured.");
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function migrate() {
  const migrationDirectory = join(process.cwd(), "db", "migrations");
  const migrations = (await readdir(migrationDirectory))
    .filter((name) => /^\d+_[a-z0-9_]+\.sql$/i.test(name))
    .sort();
  const client = await pool.connect();
  try {
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const baseSchemaName = "000_initial_schema";
    const baseSchemaApplied = await client.query("SELECT 1 FROM schema_migrations WHERE name = $1", [baseSchemaName]);
    if (!baseSchemaApplied.rowCount) {
      const baseSchema = await readFile(join(process.cwd(), "db", "schema.sql"), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(baseSchema);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [baseSchemaName]);
        await client.query("COMMIT");
        console.log("Applied 000_initial_schema.");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
    for (const filename of migrations) {
      const migrationName = filename.replace(/\.sql$/i, "");
      const applied = await client.query("SELECT 1 FROM schema_migrations WHERE name = $1", [migrationName]);
      if (applied.rowCount) continue;

      const sql = await readFile(join(migrationDirectory, filename), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [migrationName]);
        await client.query("COMMIT");
        console.log(`Applied ${migrationName}.`);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
    console.log("Database migrations are up to date.");
  } catch (error) {
    throw error;
  } finally {
    client.release();
  }
}

migrate()
  .catch((error: unknown) => {
    console.error("Database migration failed:", error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
