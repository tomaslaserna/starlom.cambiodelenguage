// Synthetic local data only.

const state = {
  schema: 1,
  revision: 0,
  companyId: 1,
  baselineMonth: "2026-11",
  capturedAt: "2026-11-24T12:00:00Z",
  excluded: [],
  decisions: { "2026-11": { "expense:rent": true, "expense:internet": true } },
  snapshots: {},
  events: [],
  costs: [
    {id:"salary:9",name:"Empleado · ejemplo",source:"salary",start:"2026-11",durationMonths:null,versions:[{from:"2026-11",amountCents:80000000,active:true,bonus:true,chargesPercent:20}]},
    {
      id: "expense:rent",
      name: "Alquiler · ejemplo",
      source: "expense",
      start: "2026-11",
      durationMonths: null,
      versions: [
        {
          from: "2026-11",
          amountCents: 80000000,
          active: true,
          bonus: false,
          chargesPercent: 0,
        },
      ],
    },

    {
      id: "expense:internet",
      name: "Internet · ejemplo",
      source: "expense",
      start: "2026-11",
      durationMonths: null,
      versions: [
        {
          from: "2026-11",
          amountCents: 5000000,
          active: true,
          bonus: false,
          chargesPercent: 0,
        },
      ],
    },

    {
      id: "expense:pending",
      name: "Mantenimiento · por confirmar",
      source: "expense",
      start: "2026-11",
      durationMonths: null,
      versions: [
        {
          from: "2026-11",
          amountCents: 1000000,
          active: true,
          bonus: false,
          chargesPercent: 0,
        },
      ],
    },
  ],
};

export const dailyFixtureTables = `
 CREATE TABLE IF NOT EXISTS admin_treasury_reconciliations (
  id bigserial PRIMARY KEY, empresa_id bigint NOT NULL, account_id bigint NOT NULL REFERENCES admin_treasury_accounts(id),
  statement_date date NOT NULL, statement_balance numeric(16,2) NOT NULL, reconciled_at timestamptz NOT NULL DEFAULT now()
 );
 CREATE TABLE IF NOT EXISTS audit_log (actor_id uuid, action text NOT NULL, entity_table text NOT NULL, entity_id text NOT NULL,
  new_data jsonb NOT NULL, empresa_id bigint NOT NULL);
`;

export const obligationFixtureSql = `

 CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE ROLE starlim_app;

 CREATE TABLE empresas(id bigint PRIMARY KEY);INSERT INTO empresas VALUES(1),(2);

 CREATE TABLE profiles(id uuid PRIMARY KEY);INSERT INTO profiles VALUES('11111111-1111-4111-8111-111111111111');

 CREATE TABLE admin_monthly_cost_ledger(empresa_id bigint PRIMARY KEY,state jsonb,updated_by uuid,updated_at timestamptz);INSERT INTO admin_monthly_cost_ledger(empresa_id,state) VALUES(1,'${JSON.stringify(state)}');

 CREATE TABLE admin_sueldos_config(id bigint,empresa_id bigint,profile_id uuid);
 CREATE TABLE admin_sueldo_movimientos(empresa_id bigint,profile_id uuid,periodo date,tipo text,monto numeric);
 INSERT INTO admin_sueldos_config VALUES(9,1,'11111111-1111-4111-8111-111111111111');
 CREATE TABLE admin_finance_monthly_closures(id serial,empresa_id bigint,month date,status text);

 CREATE TABLE admin_treasury_accounts (
  id bigserial PRIMARY KEY, empresa_id bigint NOT NULL REFERENCES empresas(id),
  name text NOT NULL, account_type text NOT NULL, currency text NOT NULL DEFAULT 'ARS',
  active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (empresa_id, name)
 );
 INSERT INTO admin_treasury_accounts (id, empresa_id, name, account_type, active) VALUES
  (1,1,'Santander · demo','bank',true),(2,2,'Otra empresa','bank',true),
  (3,1,'Inactiva','bank',false),(4,1,'Efectivo · demo','cash',true);
 SELECT setval('admin_treasury_accounts_id_seq',4);

 ${dailyFixtureTables}
 CREATE TABLE admin_treasury_movements (
  id bigserial PRIMARY KEY, empresa_id bigint NOT NULL REFERENCES empresas(id),
  account_id bigint NOT NULL REFERENCES admin_treasury_accounts(id), movement_date date NOT NULL,
  direction text NOT NULL CHECK (direction IN ('inflow','outflow')),
  amount numeric(16,2) NOT NULL CHECK (amount > 0), concept text NOT NULL,
  source_type text NOT NULL DEFAULT 'manual', source_id text NOT NULL DEFAULT '',
  reference text NOT NULL DEFAULT '', notes text NOT NULL DEFAULT '',
  created_by uuid REFERENCES profiles(id) ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT now()
 );

 CREATE UNIQUE INDEX movement_source ON admin_treasury_movements(empresa_id,source_type,source_id) WHERE source_id<>'';

 INSERT INTO admin_treasury_movements(id,empresa_id,account_id,movement_date,direction,amount,concept,source_type,source_id) VALUES(10,1,1,'2026-11-24','outflow',50,'Egreso manual de ejemplo','manual','');

 SELECT setval('admin_treasury_movements_id_seq',10);

`;
