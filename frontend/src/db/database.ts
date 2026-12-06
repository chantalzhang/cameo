import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface CameoDatabase {
  db: DatabaseSync;
  dbPath: string;
  close(): void;
  transaction<T>(fn: () => T): T;
}

export function createDatabase(dbPath: string = ":memory:"): CameoDatabase {
  if (dbPath !== ":memory:") {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000;");

  runMigrations(db);

  let inTransaction = false;

  return {
    db,
    dbPath,
    close() {
      db.close();
    },
    transaction<T>(fn: () => T): T {
      if (inTransaction) {
        return fn();
      }
      inTransaction = true;
      db.exec("BEGIN IMMEDIATE;");
      try {
        const result = fn();
        db.exec("COMMIT;");
        return result;
      } catch (err) {
        try {
          db.exec("ROLLBACK;");
        } catch {
          // ignore rollback failure if already rolled back
        }
        throw err;
      } finally {
        inTransaction = false;
      }
    },
  };
}

export function runMigrations(db: DatabaseSync): void {
  const migrationPath = path.resolve(
    process.cwd(),
    "migrations",
    "001_initial_schema.sql"
  );
  const sql = fs.readFileSync(migrationPath, "utf-8");
  db.exec(sql);
}

export function unorderedPairKey(idA: string, idB: string): string {
  return idA < idB ? `${idA}::${idB}` : `${idB}::${idA}`;
}
