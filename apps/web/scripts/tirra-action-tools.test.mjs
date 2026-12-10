import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (relativePath) => readFileSync(new URL(relativePath, import.meta.url), "utf8");

test("Tirra exposes proposal-only tools for reminders and prospects", () => {
  const tools = read("../src/lib/supervisor-lab/action-tools.ts");
  const agent = read("../src/lib/supervisor-lab/agent.ts");
  assert.match(tools, /proposeReminder:\s*tool\(/);
  assert.match(tools, /proposeProspect:\s*tool\(/);
  assert.match(tools, /createActionProposal/);
  assert.match(tools, /calendar_reminder/);
  assert.match(tools, /prepareProspectForSeller/);
  assert.match(tools, /proposeProspectAssignment/);
  assert.doesNotMatch(tools, /createTask|createLead|INSERT\s+INTO|UPDATE\s+\w+\s+SET/i);
  assert.match(agent, /createSupervisorActionTools/);
  assert.match(agent, /confirmación explícita/i);
  assert.match(agent, /Nunca afirmes que una propuesta fue ejecutada/i);
});

test("all internal staff can chat while action permissions remain separate", () => {
  const route = read("../src/app/api/supervisor-lab/chat/route.ts");
  const page = read("../src/app/supervisor-lab/page.tsx");
  assert.match(route, /requireApiSession\(\)/);
  assert.doesNotMatch(route, /CRM_READ_PERMISSION|sessionAllows/);
  assert.match(page, /requireStaffSession\(\)/);
  assert.doesNotMatch(page, /CRM_READ_PERMISSION|requirePagePermission/);
});

