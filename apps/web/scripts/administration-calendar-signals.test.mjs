import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { actor, contractFixture, readers } from "./administration-daily-fixture.mjs";
import { cancelContract, createContract, materializeDueContractInstallments } from "../src/lib/administration-contracts.ts";
import { cancelCostObligation, payCostObligation } from "../src/lib/cost-obligations-core.ts";

const db = new PGlite();
const treasury = "22222222-2222-4222-8222-222222222222";
const operator = "33333333-3333-4333-8333-333333333333";
const salary = "44444444-4444-4444-8444-444444444444";
const session = { companyId: 1, userId: actor, role: "operador" };
const now = new Date("2026-12-01T12:01:00Z");
let signals, contractId, afterRead, modules;
let signingSecret = "test-only-session-signing-secret";
const calendar = (filters = {}, userId = actor) =>
  signals.listAdministrationCalendarSignals({ ...session, userId }, filters);
const push = (date = now) => signals.listAdministrationPushSignals(new Date(date));

before(async () => {
  await contractFixture(db);
  await db.exec(`RESET ROLE;
    UPDATE admin_outgoing_echeqs SET status='cancelled';
    ALTER TABLE empresas ADD activa boolean DEFAULT true;
    UPDATE empresas SET activa=false WHERE id=2;
    ALTER TABLE profiles ADD role text DEFAULT 'operador', ADD active boolean DEFAULT true;
    INSERT INTO profiles(id,active) VALUES('${treasury}',true),('${operator}',true),('${salary}',false);
    CREATE TABLE usuario_empresa(id_usuario uuid, empresa_id bigint, role text, activo boolean);
    INSERT INTO usuario_empresa SELECT id,1,role,true FROM profiles;
    INSERT INTO usuario_empresa VALUES('${operator}',2,'administrador',true);
    CREATE TABLE app_permissions(key text, sensitive boolean);
    INSERT INTO app_permissions VALUES ('admin.cuentas_por_pagar.editar',true),('admin.tesoreria.editar',true);
    CREATE TABLE role_permissions(role text, permission_key text);
    INSERT INTO role_permissions VALUES ('operador','admin.tesoreria.editar');
    CREATE TABLE profile_permissions(profile_id uuid, empresa_id bigint, permission_key text);
    INSERT INTO profile_permissions VALUES ('${actor}',1,'admin.cuentas_por_pagar.editar'),
      ('${treasury}',1,'admin.tesoreria.editar'), ('${operator}',2,'admin.cuentas_por_pagar.editar'),
      ('${salary}',1,'admin.tesoreria.editar');
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO starlim_app;
    INSERT INTO admin_cost_obligations(id,empresa_id,cost_id,month,concept,amount_cents,due_date,source_revision,salary_note)
      VALUES('${salary}',1,'salary:9','2026-11','Sueldo Luz Ruiz',98543,'2026-12-01',1,'Premio especial');
    INSERT INTO admin_outgoing_echeqs(id,empresa_id,cheque_number,beneficiary,account_id,due_date,amount,status)
      VALUES(91,1,'777','Luz Ruiz',1,'2026-12-01',200,'accepted'),
            (92,1,'778','Otro',1,'2026-12-01',200,'returned'),
            (93,2,'777','Otro',2,'2026-12-01',200,'issued');
    SET ROLE starlim_app;`);
  ({ contractId } = await db.transaction(tx => createContract(tx, 1, actor, {
    requestId: crypto.randomUUID(), name: "Alquiler", kind: "rental", treatment: "expense", resultCategory: "Alquiler",
    startDate: "2026-11-01", firstDueDate: "2026-12-01", dueDay: 1, installmentCount: 2,
    nextUnpaidNumber: 1, amountCents: 40000, currency: "ARS", notes: "Local",
  })));
  const context = async (companyId, read) => {
    assert.equal(companyId, 1);
    const rows = await db.transaction(read);
    if (afterRead) {
      const hook = afterRead;
      afterRead = null;
      await hook();
    }
    return rows;
  };
  modules = readers(db, new Map([
    ["next/link", { default: "a" }],
    ["@/lib/env", { envValue: name => name === "STARLIM_SESSION_SECRET" ? signingSecret : name === "CRON_SECRET" ? "test-cron" : undefined }],
    ["@/lib/db", {
    getDbPool: () => db,
    queryWithCompanyContext: (companyId, sql, params) => context(companyId, tx => tx.query(sql, params)),
    withCompanyContext: context,
  }]]));
  signals = modules.app("../lib/administration-calendar-signals");
});
after(() => db.close());

test("milestones follow Buenos Aires dates, target separate active writers and link to the source", async () => {
  const before = await push("2026-11-25T02:59:59Z");
  assert.deepEqual(before.map(row => row.eventKey), [`administration:1:installment:${contractId}:1:before-7:2026-11-24`]);
  assert.deepEqual(await push("2026-11-25T03:00:00Z"), []);
  assert.deepEqual((await push("2026-11-28T12:00:00Z")).map(row => row.eventKey), ["administration:1:echeq:91:before-3:2026-11-28"]);
  assert.deepEqual((await push("2026-12-02T12:00:00Z")).map(row => row.eventKey), [`administration:1:contract:${contractId}:before-30:2026-12-02`]);
  const due = await push();
  assert.deepEqual(due.map(row => [row.eventKey, row.userId, row.href]).sort(), [
    ["administration:1:echeq:91:due:2026-12-01", treasury, "/administration/treasury?echeq=91#echeq-91"],
    [`administration:1:installment:${contractId}:1:due:2026-12-01`, actor, "/administration/contracts?contract=" + contractId],
    [`administration:1:salary:${salary}:due:2026-12-01`, actor, "/administration/obligations#obligation-" + salary],
  ]);
  assert.doesNotMatch(JSON.stringify(due), /Luz Ruiz|Premio especial|98543/);
  assert.deepEqual(await push(), due);
  const count = async () => (await db.query("SELECT * FROM admin_contract_installments")).rows.length;
  assert.equal(await count(), 0);
  await db.transaction(tx => materializeDueContractInstallments(tx, 1, actor, "2026-11-24"));
  assert.equal(await count(), 1);
  assert.deepEqual(await push(), due);
});

test("open items repeat only at positive five-day multiples and use a fresh cadence date", async () => {
  for (const day of ["05", "07", "10"]) assert.deepEqual(await push("2026-12-" + day + "T12:00:00Z"), []);
  for (const day of ["06", "11"]) {
    const events = await push("2026-12-" + day + "T12:00:00Z");
    assert.equal(events.length, 3);
    for (const row of events) assert.ok(row.eventKey.endsWith(":overdue:2026-12-" + day));
  }
});

test("calendar shows one system activity per milestone, honors filters and keeps salary data private", async t => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const range = { from: "2026-11-24T03:00:00Z", to: "2026-12-03T02:59:59Z" };
  const rows = await calendar(range);
  assert.equal(rows.length, 4);
  assert.equal(new Set(rows.map(row => row.id)).size, 4);
  assert.ok(rows.every(row => row.kind === "system" && row.href.startsWith("/administration/")));
  assert.doesNotMatch(JSON.stringify(rows), /Luz Ruiz|Premio especial|98543/);
  assert.equal((await calendar({ view: "today" })).length, 2);
  assert.equal((await calendar({ ...range, search: "alquiler" })).length, 3);
  assert.equal((await calendar(range, treasury)).length, 2);
  assert.deepEqual(await calendar(range, operator), []);
  for (const filter of [{ view: "history" }, { view: "team" }, { activityId: salary }, { assigneeProfileId: treasury }])
    assert.deepEqual(await calendar(filter), []);
});

test("agenda, month grid and Inicio open derived activities directly without lifecycle controls", async () => {
  const { CalendarWorkspace } = modules.app("calendar/calendar-workspace");
  const { HomeMonthCalendar } = modules.app("home-month-calendar");
  const activities = await calendar({ from: "2026-12-01T03:00:00Z", to: "2026-12-02T02:59:59Z" });
  const props = { activities, anchor: "2026-12-01", today: "2026-12-01", assignees: [],
    currentUserId: actor, canViewTeam: true, view: "upcoming", refreshQuery: "" };
  for (const [component, mode] of [[CalendarWorkspace, "agenda"], [CalendarWorkspace, "month"], [HomeMonthCalendar, "month"]]) {
    const html = renderToStaticMarkup(createElement(component, { ...props, mode }));
    assert.ok(html.includes('href="/administration/contracts?contract=' + contractId + '"'));
    assert.ok(html.includes('href="/administration/obligations#obligation-' + salary + '"'));
    assert.doesNotMatch(html, /data-calendar-command|activity=administration/);
  }
});

test("a disabled membership or a missing identity cannot see company signals", async t => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const queued = (await push()).find(event => event.userId === treasury);
  await db.exec(`RESET ROLE; UPDATE usuario_empresa SET activo=false WHERE id_usuario='${treasury}'; SET ROLE starlim_app`);
  t.after(() => db.exec(`RESET ROLE; UPDATE usuario_empresa SET activo=true WHERE id_usuario='${treasury}'; SET ROLE starlim_app`));
  const range = { from: "2026-11-01", to: "2027-02-01" };
  assert.deepEqual(await calendar(range, treasury), []);
  assert.ok((await push()).every(event => event.userId !== treasury));
  assert.equal(await signals.isAdministrationPushCurrent(queued, now), false);
  assert.deepEqual(await signals.listAdministrationCalendarSignals({ companyId: 1 }, range), []);
});

test("pre-send checks preserve current installment, payroll and cheque payloads only on their cadence", async () => {
  for (const clock of [now, new Date("2026-12-06T12:01:00Z")]) {
    const events = await push(clock);
    assert.equal(events.length, 3);
    for (const event of events) {
      assert.equal(await signals.isAdministrationPushCurrent(event, clock), true);
      assert.equal(await signals.isAdministrationPushCurrent({ ...event, title: "Contenido anterior" }, clock), false);
      assert.equal(await signals.isAdministrationPushCurrent(event, new Date("2026-12-07T12:01:00Z")), false);
    }
  }
});

test("closing an instrument after discovery suppresses its event before returning push candidates", async t => {
  t.after(() => db.exec("UPDATE admin_outgoing_echeqs SET status='accepted' WHERE id=91"));
  afterRead = () => db.exec("UPDATE admin_outgoing_echeqs SET status='cancelled' WHERE id=91");
  const events = await push();
  assert.equal(events.length, 2);
  assert.ok(events.every(event => event.userId === actor));
  assert.deepEqual(await calendar({ from: "2026-11-01", to: "2027-02-01" }, treasury), []);
});

test("a cheque resolved during the first delivery skips the next device and releases its reservation", async t => {
  await db.exec("RESET ROLE");
  await db.exec(readFileSync(new URL("../../../supabase/migrations/20261202180138_mobile_push_subscriptions.sql", import.meta.url), "utf8"));
  await db.exec("ALTER TABLE push_subscriptions ADD sales_enabled boolean DEFAULT false");
  await db.exec(readFileSync(new URL("../../../supabase/migrations/20261217040143_push_device_receipts.sql", import.meta.url), "utf8"));
  await db.exec(`SET ROLE starlim_app;
    INSERT INTO push_subscriptions(empresa_id,user_id,endpoint,p256dh,auth,calendar_enabled,created_at)
      SELECT 1,'${treasury}','https://push.example/'||n,repeat('a',20),repeat('b',8),n<>3,
             now()+n*interval '1 second' FROM generate_series(1,3) n;`);
  t.after(() => db.exec(`UPDATE admin_outgoing_echeqs SET status='accepted' WHERE id=91;
    RESET ROLE; DROP TABLE push_notification_deliveries, push_subscriptions; SET ROLE starlim_app`));
  const delivered = [];
  const dispatcher = readers(db, new Map([
    ["@/lib/push-notification-events", { ...signals, listDuePushEvents: push }],
    ["@/lib/env", { envValue: () => "test" }],
    ["@/lib/db", { withCompanyContext: (_, run) => db.transaction(run) }],
    ["web-push", { setVapidDetails() {}, async sendNotification(sub, body) {
      delivered.push([sub.endpoint, JSON.parse(body)]);
      await db.exec("UPDATE admin_outgoing_echeqs SET status='returned' WHERE id=91");
    } }],
  ])).app("../lib/push-notification-dispatcher");
  const run = () => dispatcher.dispatchDuePushNotifications(now);
  assert.deepEqual(await run(), { events: 3, subscriptions: 2, sent: 1, skipped: 1, failed: 0, expired: 0 });
  const eventKey = "administration:1:echeq:91:due:2026-12-01";
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0][0], "https://push.example/1");
  assert.deepEqual({ ...delivered[0][1], deliveryId: undefined, receiptToken: undefined }, {
    eventKey, title: "E-cheq 777", body: "Vencimiento del día.", category: "calendar",
    href: "/administration/treasury?echeq=91#echeq-91", deliveryId: undefined, receiptToken: undefined,
  });
  assert.match(delivered[0][1].deliveryId, /^[0-9a-f-]{36}$/i);
  assert.match(delivered[0][1].receiptToken, /^1\.[A-Za-z0-9_-]{40,}$/);
  assert.deepEqual((await db.query("SELECT event_key, user_id, delivered_at IS NOT NULL AS sent FROM push_notification_deliveries")).rows,
    [{ event_key: eventKey, user_id: treasury, sent: true }]);
  assert.equal((await run()).sent, 0);
});

test("partial salary payment keeps signals open until final settlement", async () => {
  const payables = async date => (await push(date)).filter(event => event.userId === actor);
  const pay = (amountCents, expectedPaidCents) => db.transaction(tx => payCostObligation(tx, 1, actor, {
    requestId: crypto.randomUUID(), obligationId: salary, accountId: "1", date: "2026-12-01",
    amountCents, expectedPaidCents, allowNegativeConfirmed: true,
  }, "2026-12-01"));
  await pay(1000, 0);
  assert.equal((await payables()).length, 2);
  await pay(97543, 1000);
  assert.equal((await payables()).length, 1);
  assert.ok((await payables()).every(event => !event.eventKey.includes(salary)));
});

test("cancelled contracts retain materialized due and overdue debt until each obligation closes", async () => {
  const { contractId: id } = await db.transaction(tx => createContract(tx, 1, actor, {
    requestId: crypto.randomUUID(), name: "Depósito", kind: "rental", treatment: "expense", resultCategory: "Alquiler",
    startDate: "2027-02-01", firstDueDate: "2027-03-01", dueDay: 1, installmentCount: 3,
    nextUnpaidNumber: 1, amountCents: 40000, currency: "ARS", notes: "Galpón",
  }));
  await db.transaction(tx => materializeDueContractInstallments(tx, 1, actor, "2027-03-02"));
  const { rows } = await db.query(`SELECT obligation_id FROM admin_contract_installments
    WHERE empresa_id=1 AND contract_id=$1 ORDER BY installment_number`, [id]);
  assert.equal(rows.length, 2);
  await db.transaction(tx => cancelContract(tx, 1, actor, { requestId: crypto.randomUUID(), contractId: id, reason: "Mudanza" }));
  const keys = async day => (await push(day + "T12:00:00Z")).map(row => row.eventKey).filter(key => key.includes(id));
  const agenda = async () => (await calendar({ from: "2027-03-01", to: "2027-05-02" }))
    .filter(row => row.href.endsWith(id)).map(row => row.id);
  const prefix = "administration:1:installment:" + id;
  assert.deepEqual(await keys("2027-03-01"), [prefix + ":1:due:2027-03-01"]);
  assert.deepEqual(await keys("2027-03-06"), [prefix + ":1:overdue:2027-03-06"]);
  assert.deepEqual(await keys("2027-03-07"), []);
  assert.deepEqual(await keys("2027-04-01"), [prefix + ":2:due:2027-04-01"]);
  assert.deepEqual(await keys("2027-05-01"), [prefix + ":2:overdue:2027-05-01"]);
  assert.deepEqual(await agenda(), [prefix + ":1:due:2027-03-01", prefix + ":2:before-7:2027-03-25", prefix + ":2:due:2027-04-01"]);

  await db.transaction(tx => payCostObligation(tx, 1, actor, {
    requestId: crypto.randomUUID(), obligationId: rows[0].obligation_id, date: "2027-03-01",
    amountCents: 40000, expectedPaidCents: 0, accountId: "1", allowNegativeConfirmed: true,
  }, "2027-03-01"));
  assert.deepEqual(await keys("2027-03-06"), []);
  assert.deepEqual(await keys("2027-04-06"), [prefix + ":2:overdue:2027-04-06"]);
  await db.transaction(tx => cancelCostObligation(tx, 1, actor, {
    obligationId: rows[1].obligation_id, reason: "Anulación de cuota",
  }, "2027-04-01"));
  assert.deepEqual(await keys("2027-04-06"), []);
  assert.deepEqual(await agenda(), []);
});

test("salary E-cheqs from payroll, legacy labels and archived aliases are opaque and disappear on resolution", async () => {
  await db.exec(`RESET ROLE;
    INSERT INTO costos_operativos VALUES (951,1,'Salario Luz Ruiz','2027-06-01',950.32,'servicio',true,'2027-05-01',1);
    UPDATE admin_monthly_cost_ledger SET state=jsonb_set(state,'{excluded}','[{"costId":"expense:952"}]')
      WHERE empresa_id=1;
    INSERT INTO admin_cost_obligations(id,empresa_id,cost_id,month,concept,amount_cents,due_date,source_revision)
      SELECT ('99999999-9999-4999-8999-999999999' || n)::uuid,1,cost,'2027-05','Luz Ruiz',95032,'2027-06-01',0
      FROM (VALUES (950,'salary:9'), (951,'expense:951'), (952,'expense:952')) sources(n,cost);
    INSERT INTO admin_outgoing_echeqs(id,empresa_id,cheque_number,beneficiary,account_id,due_date,amount,source_type,source_id)
      SELECT 888000+n,1,(777000+n)::text,'Luz Ruiz',1,'2027-06-01',950.32,'cost_obligation',
        ('99999999-9999-4999-8999-999999999' || n)::uuid
      FROM generate_series(950,952) n;
    SET ROLE starlim_app;`);
  const agenda = () => calendar({ from: "2027-05-28", to: "2027-06-02" }, treasury);
  const events = async day => (await push(day + "T12:00:00Z")).filter(row => row.userId === treasury);
  const due = await events("2027-06-01");
  const activities = await agenda();
  const advance = await events("2027-05-29");
  const overdue = await events("2027-06-06");
  assert.equal(activities.length, 6);
  for (const items of [due, advance, overdue]) {
    assert.equal(items.length, 3);
    assert.equal(new Set(items.map(row => row.eventKey)).size, 3);
  }
  const payload = [...activities, ...due, ...advance, ...overdue];
  assert.doesNotMatch(JSON.stringify(payload), /77795[012]|88895[012]|99999999-9999|Luz Ruiz|950\.?32|expense:95|salary:9/);
  assert.ok(payload.every(item => item.href === "/administration/treasury#echeqs"));
  assert.equal(new Set(payload.map(row => row.title)).size, 1);
  assert.deepEqual(await events("2027-06-01"), due);
  assert.deepEqual(activities.map(row => row.id).sort(), [...advance, ...due].map(row => row.eventKey).sort());
  afterRead = () => db.exec(`UPDATE admin_outgoing_echeqs SET status='returned' WHERE id BETWEEN 888950 AND 888952`);
  assert.deepEqual(await events("2027-06-01"), []);
  assert.deepEqual(await events("2027-06-06"), []);
  assert.deepEqual(await agenda(), []);
});

test("overlapping writers cannot correlate a known salary obligation with a sequential cheque ID", async t => {
  const original = signingSecret;
  t.after(async () => {
    signingSecret = original;
    await db.exec(`RESET ROLE;
      DELETE FROM profile_permissions WHERE profile_id='${treasury}' AND permission_key='admin.cuentas_por_pagar.editar';
      UPDATE admin_outgoing_echeqs SET status='returned' WHERE id BETWEEN 555910 AND 555912;
      SET ROLE starlim_app`);
  });
  await db.exec(`RESET ROLE;
    INSERT INTO profile_permissions VALUES ('${treasury}',1,'admin.cuentas_por_pagar.editar');
    INSERT INTO admin_cost_obligations(id,empresa_id,cost_id,month,concept,amount_cents,due_date,source_revision)
      VALUES('11111111-9999-4999-8999-999999999888',1,'salary:9','2027-07','Luz Ruiz',81000,'2027-08-01',0);
    SET ROLE starlim_app;`);
  const range = { from: "2027-08-01T03:00:00Z", to: "2027-08-02T02:59:59Z" };
  const [prior] = await calendar(range, treasury);
  const known = prior.entityId;
  assert.equal(known, "11111111-9999-4999-8999-999999999888");
  await db.exec(`RESET ROLE;
    INSERT INTO admin_outgoing_echeqs(id,empresa_id,cheque_number,beneficiary,account_id,due_date,amount,source_type,source_id)
      VALUES (555910,1,'111110','Proveedor A',1,'2027-08-01',10,NULL,NULL),
             (555911,1,'111111','Luz Ruiz',1,'2027-08-01',810,'cost_obligation','${known}'),
             (555912,1,'111112','Proveedor B',1,'2027-08-01',20,NULL,NULL);
    SET ROLE starlim_app;`);
  const read = async () => {
    const items = await calendar(range, treasury);
    const events = (await push("2027-08-01T12:01:00Z")).filter(event => event.userId === treasury);
    assert.equal(items.length, 3);
    assert.deepEqual(items.map(row => row.id), events.map(row => row.eventKey));
    const activity = items.find(row => row.href === "/administration/treasury#echeqs");
    const event = events.find(row => row.eventKey === activity.id);
    assert.doesNotMatch(JSON.stringify([activity, event]), /555911|11111111-9999|Luz Ruiz|test-only-session/);
    return { items, activity, event };
  };
  const first = await read();
  const clock = new Date("2027-08-01T12:01:00Z");
  assert.equal(await signals.isAdministrationPushCurrent(first.event, clock), true);
  for (const id of [555910, 555911, 555912]) {
    const publicHash = createHash("sha256").update(known + ":" + id).digest("hex");
    assert.equal(JSON.stringify([first.activity, first.event]).includes(publicHash), false, "public inputs matched the hidden cheque");
  }
  assert.deepEqual(first.items.map(row => row.entityId), first.items.map(row => row.entityId).sort());
  assert.deepEqual(await read(), first);
  signingSecret = "test-only-session-rotated-secret";
  assert.equal(await signals.isAdministrationPushCurrent(first.event, clock), false);
  const rotated = await read();
  assert.notEqual(rotated.activity.entityId, first.activity.entityId);
  assert.notEqual(rotated.event.eventKey, first.event.eventKey);
  assert.deepEqual(rotated.items.filter(item => item !== rotated.activity), first.items.filter(item => item !== first.activity));
});

test("the authenticated daily route runs for active companies without a page visit and records the company writer", async t => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const { contractId: id } = await db.transaction(tx => createContract(tx, 1, actor, {
    requestId: crypto.randomUUID(), name: "Seguro", kind: "insurance", treatment: "expense", resultCategory: "Seguro",
    startDate: "2026-01-01", firstDueDate: "2026-01-01", dueDay: 1, installmentCount: 24, nextUnpaidNumber: 12,
    amountCents: 400, currency: "ARS", notes: "Póliza",
  }));
  const route = modules.app("api/cron/contract-installments/route");
  const run = async headers => route.GET(new Request("https://example.test/api/cron/contract-installments", { headers }));
  assert.equal((await run({})).status, 401);
  const headers = { authorization: "Bearer test-cron" };
  assert.equal((await run(headers)).status, 200);
  assert.equal((await (await run(headers)).json()).created, 0);
  const { rows } = await db.query("SELECT installment_number,created_by FROM admin_contract_installments WHERE contract_id=$1 ORDER BY installment_number", [id]);
  assert.equal(rows[0].installment_number, 12);
  assert.ok(rows.every(r => r.created_by === actor));
});

test("legacy E-cheq schema without source links preserves manual activities and skips unclassifiable signals", async t => {
  await db.exec(`RESET ROLE;
    ALTER TABLE admin_outgoing_echeqs RENAME TO current_echeqs;
    ALTER TABLE admin_contract_installments RENAME TO current_installments;
    CREATE TABLE admin_outgoing_echeqs AS
      SELECT id,empresa_id,cheque_number,beneficiary,account_id,due_date,amount,status FROM current_echeqs;
    ALTER TABLE profiles ADD email text;
    CREATE TABLE calendar_activities AS SELECT gen_random_uuid() AS id, 1 AS empresa_id,
      'Revisar inventario' AS title, 'reminder' AS kind, 'planned' AS workflow_status, 'normal' AS priority,
      '${treasury}'::uuid AS owner_profile_id, '${treasury}'::uuid AS creator_profile_id, NULL::uuid AS assignee_profile_id,
      now() AS created_at, now()+interval '1 hour' AS due_at, NULL::timestamptz AS remind_at, NULL::timestamptz AS starts_at;
    GRANT SELECT ON admin_outgoing_echeqs, calendar_activities TO starlim_app;
    SET ROLE starlim_app`);
  t.after(() => db.exec(`RESET ROLE;
    ALTER TABLE admin_outgoing_echeqs RENAME TO legacy_echeqs;
    ALTER TABLE current_echeqs RENAME TO admin_outgoing_echeqs;
    ALTER TABLE current_installments RENAME TO admin_contract_installments;
    SET ROLE starlim_app`));
  const { listCalendarActivities } = modules.app("../lib/calendar-activities");
  const visible = await listCalendarActivities({ ...session, userId: treasury });
  assert.deepEqual(visible.map(row => row.title), ["Revisar inventario"]);
  assert.deepEqual(await calendar({ from: "2026-11-25", to: "2026-12-02" }, treasury), []);
  assert.ok((await push()).every(event => event.userId !== treasury));
});
