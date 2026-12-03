import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), "utf8");

test("LA TIRRA exige sesión interna y conserva el permiso específico para crear prospectos", () => {
  const page = read("src/app/supervisor-lab/page.tsx");
  const route = read("src/app/api/supervisor-lab/chat/route.ts");
  const execution = read("src/lib/supervisor-lab/action-execution.ts");

  assert.match(page, /requireStaffSession\(\)/);
  assert.match(route, /requireApiSession\(\)/);
  assert.doesNotMatch(page, /CRM_READ_PERMISSION|requirePagePermission/);
  assert.doesNotMatch(route, /CRM_READ_PERMISSION|sessionAllows/);
  assert.match(execution, /sessionAllows\(session, \[CRM_READ_PERMISSION\]\)/);
  assert.match(execution, /No tenés permiso para crear prospectos/);
});

test("las respuestas resuelven la consulta comercial y usan fuentes como respaldo", () => {
  const agent = read("src/lib/supervisor-lab/agent.ts");
  const contract = read("src/lib/supervisor-lab/response-contract.ts");
  const conversation = read("src/components/tirra/tirra-conversation.tsx");

  assert.match(agent, /SUPERVISOR_RESPONSE_CONTRACT/);
  assert.match(contract, /Resuelve la consulta dentro del chat/);
  assert.match(contract, /últimos dos comprobantes/);
  assert.match(contract, /importe promedio por pedido entregado/);
  assert.match(contract, /Solo si pregunta dónde o cómo verificarlo/);
  assert.doesNotMatch(contract, /Usa el encabezado/);
  assert.match(contract, /No inventes rutas ni enlaces/);
  assert.match(contract, /no inventes pestañas, ordenamientos automáticos, campos ni comportamientos del ERP/);
  assert.match(conversation, /part.type === "source-url"/);
  assert.match(conversation, /href=\{part.url\}/);
});

test("la fuente de ventas aplica el mismo mes que la métrica consultada", () => {
  const salesPage = read("src/app/sales/page.tsx");
  const orders = read("src/lib/orders.ts");
  const salesAdmin = read("src/lib/sales-admin.ts");
  const tools = read("src/lib/supervisor-lab/tools.ts");

  assert.match(salesPage, /name="month"/);
  assert.match(salesPage, /getSalesSummary\(session\.companyId, selectedMonth\)/);
  assert.match(salesPage, /month: selectedMonth/);
  assert.match(orders, /s\.sale_date >= .*s\.sale_date </);
  assert.match(salesAdmin, /\^\\d\{4\}-\\d\{2\}\$/);
  assert.match(tools, /href: metrics\.sourceHref/);
  assert.match(tools, /no debe compararse como si fuera la misma métrica que el neto de Rentabilidad/);
});

test("el historial de LA TIRRA se compacta antes de viajar o guardarse", () => {
  const controller = read("src/components/tirra/tirra-chat-controller.ts");
  const route = read("src/app/api/supervisor-lab/chat/route.ts");
  const memory = read("src/lib/supervisor-lab/chat-memory.ts");
  const compact = read("src/lib/supervisor-lab/message-compact.ts");

  assert.match(controller, /compactSupervisorMessages\(messages\.slice\(-30\)\)/);
  assert.match(route, /compactSupervisorMessages\(\s*parseSupervisorRequestBody/s);
  assert.match(memory, /return compactSupervisorMemoryMessages\(/);
  assert.match(memory, /return compactSupervisorMemoryMessages\(\s*result\.rows/s);
  assert.match(compact, /SUPERVISOR_CHAT_CONTEXT_MAX_MESSAGES = 12/);
  assert.match(compact, /SUPERVISOR_CHAT_MESSAGE_MAX_CHARACTERS = 2_500/);
  assert.match(compact, /parts: \[\{ type: "text", text \}\]/);
  assert.match(compact, /nunca deben volver al navegador ni a la siguiente petición/);
});
