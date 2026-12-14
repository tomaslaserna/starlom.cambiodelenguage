import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import test from "node:test";
import ts from "typescript";

const administrationRoot = resolve("src/app/administration");

function filesBelow(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesBelow(path) : [path];
  });
}

function exportedRuntimeValues(source, file) {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const exported = (node) => node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
  const runtimeValues = [];
  for (const statement of ast.statements) {
    if (!exported(statement)) continue;
    if (ts.isFunctionDeclaration(statement)) {
      const asyncFunction = statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword);
      if (!asyncFunction) runtimeValues.push(statement.name?.text ?? "default function");
    } else if (ts.isVariableStatement(statement)) {
      runtimeValues.push(...statement.declarationList.declarations.map((declaration) => declaration.name.getText(ast)));
    } else if (ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement) || ts.isExportAssignment(statement)) {
      runtimeValues.push(statement.name?.text ?? "default export");
    }
  }
  return runtimeValues;
}

test("Administration use-server modules export only async server actions", () => {
  const invalid = filesBelow(administrationRoot)
    .filter((file) => /actions\.tsx?$/.test(file))
    .flatMap((file) => {
      const source = readFileSync(file, "utf8");
      if (!/^\s*["']use server["'];/m.test(source)) return [];
      return exportedRuntimeValues(source, file).map((name) => `${relative(administrationRoot, file)}: ${name}`);
    });

  assert.deepEqual(invalid, [], `Next.js rejects non-async exports from use-server modules:\n${invalid.join("\n")}`);
});
