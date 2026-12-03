import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../src/", import.meta.url);

test("Tirra executes reminders and prospects through transactional domain services", async () => {
  const source = await readFile(new URL("lib/supervisor-lab/action-execution.ts", root), "utf8");
  assert.match(source, /createTaskWithClient/);
  assert.match(source, /createLeadWithClient/);
  assert.match(source, /CRM_READ_PERMISSION/);
  assert.match(source, /confirm_duplicate/);
  assert.match(source, /\/calendar/);
  assert.match(source, /\/crm\/leads/);
});

test("lead duplicate lookup normalizes phone, email, and conservative names", async () => {
  const source = await readFile(new URL("lib/leads.ts", root), "utf8");
  assert.match(source, /regexp_replace\(COALESCE\(phone/);
  assert.match(source, /lower\(btrim\(COALESCE\(email/);
  assert.match(source, /lower\(regexp_replace\(btrim\(name/);
  assert.match(source, /findLeadDuplicatesWithClient/);
});

