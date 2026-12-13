const normalize = (value: string) => `btrim(regexp_replace(lower(translate(${value}, 'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunAEIOUUN')), '[^a-z0-9]+', ' ', 'g'))`;

/** A manual base salary is redundant only with one exact active payroll match.
 * Amount and a whole first/full name must match. Extras, bonuses, inactive plans
 * and ambiguous names are deliberately not inferred or discarded.
 */
export function payrollDuplicateEmployeeSql(costAlias: string) {
  const name = normalize("COALESCE(NULLIF(p.full_name, ''), NULLIF(sc.employee_name, ''), p.username, '')");
  const concept = normalize(`${costAlias}.concepto`);
  return `(SELECT CASE WHEN COUNT(*) = 1 THEN MIN(COALESCE(NULLIF(p.full_name, ''), NULLIF(sc.employee_name, ''), p.username)) END
    FROM admin_sueldos_config sc
    LEFT JOIN profiles p ON p.id = sc.profile_id
    WHERE sc.empresa_id = ${costAlias}.empresa_id
      AND sc.activo = true AND sc.sueldo_mensual = ${costAlias}.monto
      AND ${name} <> ''
      AND ${concept} IN ('sueldo ' || ${name}, 'salario ' || ${name},
        'sueldo ' || split_part(${name}, ' ', 1), 'salario ' || split_part(${name}, ' ', 1)))`;
}

// For visibility, protect explicit salary labels even before import. The ledger
// keeps confirmed expense IDs after names, amounts or source rows change.
// As in the enclosing readers, $1 is the current company.
export function salaryCostSql(costId: string, hasLedger: boolean) {
  return `(${costId} LIKE 'salary:%' OR ${costId} IN (
    SELECT 'expense:' || legacy.id::text FROM costos_operativos legacy
    WHERE legacy.empresa_id = $1 AND ${normalize("legacy.concepto")} ~ '^(sueldo|salario) '
    ${hasLedger ? `UNION ALL
    SELECT excluded->>'costId' FROM admin_monthly_cost_ledger ledger
    CROSS JOIN LATERAL jsonb_array_elements(ledger.state->'excluded') excluded
    WHERE ledger.empresa_id = $1` : ""}
  ))`;
}
