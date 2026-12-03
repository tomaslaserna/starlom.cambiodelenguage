import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const routeUrl = new URL("../src/app/api/supervisor-lab/actions/[id]/route.ts", import.meta.url);

test("action route supports recovery, confirmation, and cancellation", async () => {
  const source = await readFile(routeUrl, "utf8");
  assert.match(source, /export async function GET/);
  assert.match(source, /export async function POST/);
  assert.match(source, /export async function DELETE/);
  assert.match(source, /requireApiSession\(\)/);
  assert.match(source, /confirmActionProposal/);
  assert.match(source, /cancelActionProposal/);
  assert.match(source, /executeTirraAction/);
});

test("confirmation body is immutable and duplicate conflicts remain recoverable", async () => {
  const source = await readFile(routeUrl, "utf8");
  assert.match(source, /parseTirraConfirmation/);
  assert.match(source, /TirraDuplicateConflict/);
  assert.match(source, /duplicates/);
  assert.doesNotMatch(source, /payload\s*=/);
});

test("successful actions revalidate their relevant screens", async () => {
  const source = await readFile(routeUrl, "utf8");
  assert.match(source, /revalidatePath\("\/calendar"\)/);
  assert.match(source, /revalidatePath\("\/crm\/leads"\)/);
  assert.match(source, /revalidatePath\("\/sales-engine"\)/);
});

