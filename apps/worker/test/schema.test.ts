import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("D1 schema", () => {
  it("is valid SQLite and contains required tenant tables", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(readFileSync("src/schema.sql", "utf8"));
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => (row as { name: string }).name);
    for (const table of ["organization", "member", "paperclip_instances", "voice_access_profiles", "voice_calls", "voice_action_audit", "billing_subscriptions", "usage_counters"]) {
      expect(tables).toContain(table);
    }
    db.close();
  });
});
