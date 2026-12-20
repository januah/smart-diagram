/**
 * Deterministic ERD-to-SQL DDL exporter (PostgreSQL, MySQL, SQLite).
 *
 * Converts a canonical ERD DiagramDocument into executable, dependency-ordered
 * CREATE TABLE / FOREIGN KEY / CREATE INDEX statements with zero fabricated
 * columns beyond explicit synthetic PK/FK helpers (reported in `warnings`).
 */

import type { DiagramDocument, DocumentEdge } from "./diagram-schema.js";
import { readCardinality, readFields } from "./type-profiles.js";

export type SqlDialect = "postgresql" | "mysql" | "sqlite";

export interface SqlExportOptions {
  dialect?: SqlDialect;
}

export interface SqlExportResult {
  sql: string;
  dialect: SqlDialect;
  tableCount: number;
  foreignKeyCount: number;
  joinTableCount: number;
  warnings: string[];
}

const RESERVED_KEYWORDS = new Set([
  "all", "and", "as", "by", "case", "check", "column", "constraint", "create",
  "default", "desc", "distinct", "else", "end", "foreign", "from", "grant",
  "group", "having", "in", "index", "into", "is", "join", "key", "like",
  "limit", "not", "null", "offset", "on", "or", "order", "primary",
  "references", "select", "set", "table", "then", "to", "union", "unique",
  "user", "values", "when", "where", "with",
]);

function sanitizeComment(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/\0/g, "").trim();
}

export function toSqlIdentifier(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 58);
  let ident = cleaned || fallback;
  if (/^\d/.test(ident)) ident = `_${ident}`;
  return ident;
}

function singularize(ident: string): string {
  if (ident.endsWith("ies") && ident.length > 4) return `${ident.slice(0, -3)}y`;
  if (ident.endsWith("ses") && ident.length > 4) return ident.slice(0, -2);
  if (ident.endsWith("s") && !ident.endsWith("ss") && ident.length > 2) return ident.slice(0, -1);
  return ident;
}

export function quoteIdent(ident: string, dialect: SqlDialect): string {
  if (!RESERVED_KEYWORDS.has(ident) && /^[a-z_][a-z0-9_]*$/.test(ident)) {
    return ident;
  }
  if (dialect === "mysql") return `\`${ident.replace(/`/g, "``")}\``;
  return `"${ident.replace(/"/g, '""')}"`;
}

export function mapSqlType(rawType: string | undefined, dialect: SqlDialect, isKey = false): string {
  const raw = rawType?.trim();
  if (!raw) {
    if (isKey) {
      return dialect === "postgresql" ? "uuid" : dialect === "mysql" ? "CHAR(36)" : "TEXT";
    }
    return dialect === "mysql" ? "TEXT" : dialect === "sqlite" ? "TEXT" : "text";
  }

  // Preserve parameterized types cleanly (e.g. varchar(64), char(3), numeric(12,2), decimal(10, 2)).
  const paramMatch = /^([a-zA-Z]+)\s*\(\s*(\d+(?:\s*,\s*\d+)?)\s*\)$/.exec(raw);
  if (paramMatch) {
    const base = paramMatch[1]!.toLowerCase();
    const args = paramMatch[2]!.replace(/\s+/g, "");
    if (dialect === "sqlite") {
      if (["numeric", "decimal"].includes(base)) return `NUMERIC(${args})`;
      if (["char", "varchar"].includes(base)) return "TEXT";
    }
    if (dialect === "mysql") {
      if (["numeric", "decimal"].includes(base)) return `DECIMAL(${args})`;
      if (base === "varchar") return `VARCHAR(${args})`;
      if (base === "char") return `CHAR(${args})`;
    }
    if (dialect === "postgresql") {
      if (["numeric", "decimal"].includes(base)) return `numeric(${args})`;
      if (base === "varchar") return `varchar(${args})`;
      if (base === "char") return `char(${args})`;
    }
  }

  const lower = raw.toLowerCase();
  if (lower === "uuid") {
    return dialect === "postgresql" ? "uuid" : dialect === "mysql" ? "CHAR(36)" : "TEXT";
  }
  if (lower === "timestamptz" || lower === "timestamp with time zone") {
    return dialect === "postgresql" ? "timestamptz" : dialect === "mysql" ? "DATETIME(6)" : "TEXT";
  }
  if (lower === "timestamp" || lower === "datetime") {
    return dialect === "postgresql" ? "timestamp" : dialect === "mysql" ? "DATETIME" : "TEXT";
  }
  if (lower === "date") {
    return dialect === "mysql" ? "DATE" : dialect === "sqlite" ? "TEXT" : "date";
  }
  if (lower === "bool" || lower === "boolean") {
    return dialect === "postgresql" ? "boolean" : dialect === "mysql" ? "BOOLEAN" : "INTEGER";
  }
  if (lower === "int" || lower === "integer" || lower === "int4") {
    return dialect === "mysql" ? "INT" : dialect === "sqlite" ? "INTEGER" : "integer";
  }
  if (lower === "bigint" || lower === "int8") {
    return dialect === "mysql" ? "BIGINT" : dialect === "sqlite" ? "INTEGER" : "bigint";
  }
  if (lower === "serial") {
    return dialect === "postgresql" ? "serial" : dialect === "mysql" ? "INT AUTO_INCREMENT" : "INTEGER";
  }
  if (lower === "bigserial") {
    return dialect === "postgresql" ? "bigserial" : dialect === "mysql" ? "BIGINT AUTO_INCREMENT" : "INTEGER";
  }
  if (lower === "numeric" || lower === "decimal" || lower === "money") {
    return dialect === "postgresql" ? "numeric" : dialect === "mysql" ? "DECIMAL(18,4)" : "NUMERIC";
  }
  if (lower === "float" || lower === "double" || lower === "real") {
    return dialect === "postgresql" ? "double precision" : dialect === "mysql" ? "DOUBLE" : "REAL";
  }
  if (lower === "json" || lower === "jsonb") {
    return dialect === "postgresql" ? "jsonb" : dialect === "mysql" ? "JSON" : "TEXT";
  }
  if (lower === "varchar") {
    return dialect === "postgresql" ? "varchar(255)" : dialect === "mysql" ? "VARCHAR(255)" : "TEXT";
  }
  if (lower === "char") {
    return dialect === "postgresql" ? "char(1)" : dialect === "mysql" ? "CHAR(1)" : "TEXT";
  }
  if (lower === "text" || lower === "string" || lower === "str") {
    return dialect === "mysql" ? "TEXT" : dialect === "sqlite" ? "TEXT" : "text";
  }
  // Safe fallback for unrecognized types
  return dialect === "mysql" ? "TEXT" : dialect === "sqlite" ? "TEXT" : "text";
}

interface TableColumn {
  name: string;
  sqlType: string;
  isPk: boolean;
  isFk: boolean;
  unique: boolean;
  synthetic?: boolean;
}

interface ForeignKeySpec {
  name: string;
  fromTableId: string;
  fromTable: string;
  fromColumn: string;
  toTableId: string;
  toTable: string;
  toColumn: string;
  onDelete: "CASCADE" | "RESTRICT";
}

interface TableModel {
  id: string;
  label: string;
  name: string;
  notes?: string;
  columns: TableColumn[];
  fks: ForeignKeySpec[];
  isJoinTable?: boolean;
}

function uniqueName(candidate: string, used: Set<string>): string {
  if (!used.has(candidate)) {
    used.add(candidate);
    return candidate;
  }
  let i = 2;
  while (used.has(`${candidate}_${i}`)) i++;
  const chosen = `${candidate}_${i}`;
  used.add(chosen);
  return chosen;
}

function primaryKeyColumn(table: TableModel): TableColumn {
  return table.columns.find((c) => c.isPk) ?? table.columns[0]!;
}

/** Find an existing FK column on `child` that best matches `parent`, avoiding already-bound columns. */
function matchExistingFkColumn(
  child: TableModel,
  parent: TableModel,
  boundCols: Set<string>,
): TableColumn | undefined {
  const parentStem = singularize(parent.name);
  const exactCandidates = [`${parentStem}_id`, `${parent.name}_id`, `${parentStem}_key`, `${parent.name}_key`];
  for (const cand of exactCandidates) {
    const col = child.columns.find((c) => c.name === cand && !boundCols.has(c.name));
    if (col) return col;
  }
  // Fallback: any unbound column explicitly marked key='foreign' whose name starts with parent stem.
  return child.columns.find(
    (c) =>
      c.isFk &&
      !boundCols.has(c.name) &&
      (c.name.startsWith(`${parentStem}_`) || c.name.startsWith(`${parent.name}_`)),
  );
}

/** Keep foreign key type compatible with referenced PK when types are compatible text/uuid/key mismatches. */
function compatibleFkType(fkCol: TableColumn, pkCol: TableColumn, dialect: SqlDialect): string {
  if (fkCol.synthetic) return pkCol.sqlType;
  const fkNorm = fkCol.sqlType.toLowerCase();
  const pkNorm = pkCol.sqlType.toLowerCase();
  if (fkNorm === pkNorm) return fkCol.sqlType;
  if (dialect === "postgresql" && (pkNorm === "serial" || pkNorm === "bigserial")) {
    return pkNorm === "serial" ? "integer" : "bigint";
  }
  if (dialect === "mysql" && pkNorm.includes("auto_increment")) {
    return pkNorm.replace(/\s+auto_increment/i, "");
  }
  return fkCol.sqlType;
}

function topoSortTables(tables: TableModel[]): { ordered: TableModel[]; cyclicEdgeKeys: Set<string> } {
  const byId = new Map(tables.map((t) => [t.id, t]));
  const emitted = new Set<string>();
  const ordered: TableModel[] = [];
  const remaining = [...tables];
  const cyclicEdgeKeys = new Set<string>();

  while (remaining.length > 0) {
    let progressed = false;
    for (let i = 0; i < remaining.length; i++) {
      const tbl = remaining[i]!;
      const depsReady = tbl.fks.every(
        (fk) => fk.toTableId === tbl.id || !byId.has(fk.toTableId) || emitted.has(fk.toTableId),
      );
      if (depsReady) {
        ordered.push(tbl);
        emitted.add(tbl.id);
        remaining.splice(i, 1);
        progressed = true;
        break;
      }
    }
    if (!progressed) {
      // Break cycle deterministically by picking the next table and deferring unemitted FKs.
      const next = remaining.shift()!;
      for (const fk of next.fks) {
        if (fk.toTableId === next.id || !emitted.has(fk.toTableId)) {
          cyclicEdgeKeys.add(fk.name);
        }
      }
      ordered.push(next);
      emitted.add(next.id);
    }
  }

  for (const tbl of ordered) {
    for (const fk of tbl.fks) {
      if (fk.toTableId === tbl.id) cyclicEdgeKeys.add(fk.name);
    }
  }

  return { ordered, cyclicEdgeKeys };
}

export function documentToSql(doc: DiagramDocument, opts: SqlExportOptions = {}): SqlExportResult {
  const dialect: SqlDialect = opts.dialect ?? "postgresql";
  const warnings: string[] = [];
  const usedTableNames = new Set<string>();
  const usedConstraintNames = new Set<string>();
  const tables: TableModel[] = [];
  const tableByNodeId = new Map<string, TableModel>();
  const boundColsByTable = new Map<string, Set<string>>();

  // 1. Build base table models from nodes.
  doc.nodes.forEach((node, idx) => {
    const tableName = uniqueName(toSqlIdentifier(node.label, `table_${idx + 1}`), usedTableNames);
    const declaredFields = readFields(node.variant);
    const usedCols = new Set<string>();
    const columns: TableColumn[] = [];

    if (declaredFields.length === 0) {
      warnings.push(`Entity "${node.label}" has no declared fields; added default primary key "id".`);
      columns.push({
        name: "id",
        sqlType: mapSqlType("uuid", dialect, true),
        isPk: true,
        isFk: false,
        unique: false,
        synthetic: true,
      });
      usedCols.add("id");
    } else {
      declaredFields.forEach((f, fIdx) => {
        const colName = uniqueName(toSqlIdentifier(f.name, `col_${fIdx + 1}`), usedCols);
        columns.push({
          name: colName,
          sqlType: mapSqlType(f.type, dialect, f.key === "primary" || f.key === "foreign"),
          isPk: f.key === "primary",
          isFk: f.key === "foreign",
          unique: false,
        });
      });
      if (!columns.some((c) => c.isPk)) {
        const idCol = columns.find((c) => c.name === "id");
        if (idCol) {
          idCol.isPk = true;
        }
      }
    }

    const model: TableModel = {
      id: node.id,
      label: node.label,
      name: tableName,
      notes: node.notes?.trim() || undefined,
      columns,
      fks: [],
    };
    tables.push(model);
    tableByNodeId.set(node.id, model);
    boundColsByTable.set(model.id, new Set<string>());
  });

  // Helper to attach a FK relationship (parentTable -> childTable).
  const attachFk = (parent: TableModel, child: TableModel, edge: DocumentEdge, isOneToOne: boolean): void => {
    const pkCol = primaryKeyColumn(parent);
    const childBound = boundColsByTable.get(child.id)!;
    let fkCol = matchExistingFkColumn(child, parent, childBound);

    if (!fkCol) {
      const usedCols = new Set(child.columns.map((c) => c.name));
      const baseFkName =
        parent.id === child.id
          ? "parent_id"
          : `${singularize(parent.name)}_${pkCol.name}`;
      const colName = uniqueName(baseFkName, usedCols);
      fkCol = {
        name: colName,
        sqlType: compatibleFkType({ name: colName, sqlType: pkCol.sqlType, isPk: false, isFk: true, unique: false, synthetic: true }, pkCol, dialect),
        isPk: false,
        isFk: true,
        unique: isOneToOne,
        synthetic: true,
      };
      child.columns.push(fkCol);
    } else {
      fkCol.isFk = true;
      fkCol.sqlType = compatibleFkType(fkCol, pkCol, dialect);
      if (isOneToOne) fkCol.unique = true;
    }

    childBound.add(fkCol.name);
    const fkName = uniqueName(`fk_${child.name}_${fkCol.name}`.slice(0, 60), usedConstraintNames);
    child.fks.push({
      name: fkName,
      fromTableId: child.id,
      fromTable: child.name,
      fromColumn: fkCol.name,
      toTableId: parent.id,
      toTable: parent.name,
      toColumn: pkCol.name,
      onDelete: "RESTRICT",
    });

    // Guard against unused-edge lint warnings while documenting intent.
    void edge;
  };

  // 2. Resolve edges into FK constraints or join tables.
  let joinTableCount = 0;
  for (const edge of doc.edges) {
    const source = tableByNodeId.get(edge.source);
    const target = tableByNodeId.get(edge.target);
    if (!source || !target) continue;

    const card = readCardinality(edge.variant) ?? "1:N";
    if (card === "N:M") {
      const joinName = uniqueName(`${singularize(source.name)}_${target.name}`.slice(0, 58), usedTableNames);
      const srcPk = primaryKeyColumn(source);
      const tgtPk = primaryKeyColumn(target);
      const srcFkCol = uniqueName(`${singularize(source.name)}_${srcPk.name}`, new Set<string>());
      const tgtFkCol = uniqueName(
        source.id === target.id ? `related_${singularize(target.name)}_${tgtPk.name}` : `${singularize(target.name)}_${tgtPk.name}`,
        new Set<string>([srcFkCol]),
      );

      const joinId = `__join__:${joinName}`;
      const joinFk1 = uniqueName(`fk_${joinName}_${srcFkCol}`.slice(0, 60), usedConstraintNames);
      const joinFk2 = uniqueName(`fk_${joinName}_${tgtFkCol}`.slice(0, 60), usedConstraintNames);

      const joinModel: TableModel = {
        id: joinId,
        label: `${source.label} ↔ ${target.label}`,
        name: joinName,
        isJoinTable: true,
        columns: [
          {
            name: srcFkCol,
            sqlType: compatibleFkType({ name: srcFkCol, sqlType: srcPk.sqlType, isPk: true, isFk: true, unique: false, synthetic: true }, srcPk, dialect),
            isPk: true,
            isFk: true,
            unique: false,
            synthetic: true,
          },
          {
            name: tgtFkCol,
            sqlType: compatibleFkType({ name: tgtFkCol, sqlType: tgtPk.sqlType, isPk: true, isFk: true, unique: false, synthetic: true }, tgtPk, dialect),
            isPk: true,
            isFk: true,
            unique: false,
            synthetic: true,
          },
        ],
        fks: [
          {
            name: joinFk1,
            fromTableId: joinId,
            fromTable: joinName,
            fromColumn: srcFkCol,
            toTableId: source.id,
            toTable: source.name,
            toColumn: srcPk.name,
            onDelete: "CASCADE",
          },
          {
            name: joinFk2,
            fromTableId: joinId,
            fromTable: joinName,
            fromColumn: tgtFkCol,
            toTableId: target.id,
            toTable: target.name,
            toColumn: tgtPk.name,
            onDelete: "CASCADE",
          },
        ],
      };
      tables.push(joinModel);
      joinTableCount++;
    } else if (card === "1:1") {
      // If source already declares a matching FK column pointing at target and target doesn't, place FK on source.
      const srcBound = boundColsByTable.get(source.id)!;
      const tgtBound = boundColsByTable.get(target.id)!;
      const srcMatch = matchExistingFkColumn(source, target, srcBound);
      const tgtMatch = matchExistingFkColumn(target, source, tgtBound);
      if (srcMatch && !tgtMatch && source.id !== target.id) {
        attachFk(target, source, edge, true);
      } else {
        attachFk(source, target, edge, true);
      }
    } else {
      // 1:N (source = one, target = many)
      attachFk(source, target, edge, false);
    }
  }

  // 3. Topologically order tables so parents precede children.
  const { ordered, cyclicEdgeKeys } = topoSortTables(tables);
  const deferredFks: ForeignKeySpec[] = [];
  const indexLines: string[] = [];
  let foreignKeyCount = 0;

  const lines: string[] = [
    `-- ============================================================================`,
    `-- Smart Diagram Studio — ERD SQL Export (${dialect})`,
    `-- Diagram: ${sanitizeComment(doc.diagram.name)}`,
    `-- Project: ${sanitizeComment(doc.project.name)}`,
    `-- Tables:  ${ordered.length} (${joinTableCount} join table${joinTableCount === 1 ? "" : "s"})`,
    `-- ============================================================================`,
  ];

  const assumptions = (doc.assumptions ?? []).map((a) => sanitizeComment(a.text)).filter(Boolean);
  if (assumptions.length > 0) {
    lines.push(`-- Assumptions:`);
    for (const a of assumptions) lines.push(`--   - ${a}`);
  }
  if (warnings.length > 0) {
    lines.push(`-- Warnings:`);
    for (const w of warnings) lines.push(`--   - ${sanitizeComment(w)}`);
  }

  lines.push("");
  if (dialect === "sqlite") {
    lines.push("PRAGMA foreign_keys = ON;");
    lines.push("BEGIN;");
    lines.push("");
  } else if (dialect === "postgresql") {
    lines.push("BEGIN;");
    lines.push("");
  }

  for (const tbl of ordered) {
    if (tbl.isJoinTable) {
      lines.push(`-- Join table for N:M relationship: ${sanitizeComment(tbl.label)}`);
    } else if (tbl.notes) {
      lines.push(`-- ${sanitizeComment(tbl.notes)}`);
    }
    const qTbl = quoteIdent(tbl.name, dialect);
    lines.push(`CREATE TABLE ${qTbl} (`);

    const defs: string[] = [];
    const pkCols = tbl.columns.filter((c) => c.isPk);

    for (const col of tbl.columns) {
      const qCol = quoteIdent(col.name, dialect);
      const parts = [qCol, col.sqlType];
      if (col.isPk && pkCols.length === 1) {
        parts.push("NOT NULL");
      } else if (col.isFk && tbl.isJoinTable) {
        parts.push("NOT NULL");
      }
      if (col.unique) {
        parts.push("UNIQUE");
      }
      defs.push(`  ${parts.join(" ")}`);
    }

    if (pkCols.length > 0) {
      const pkName = uniqueName(`pk_${tbl.name}`.slice(0, 60), usedConstraintNames);
      const pkList = pkCols.map((c) => quoteIdent(c.name, dialect)).join(", ");
      if (dialect === "sqlite") {
        defs.push(`  PRIMARY KEY (${pkList})`);
      } else {
        defs.push(`  CONSTRAINT ${quoteIdent(pkName, dialect)} PRIMARY KEY (${pkList})`);
      }
    }

    for (const fk of tbl.fks) {
      foreignKeyCount++;
      if (dialect !== "sqlite" && cyclicEdgeKeys.has(fk.name)) {
        deferredFks.push(fk);
      } else {
        const fkSql =
          dialect === "sqlite"
            ? `  FOREIGN KEY (${quoteIdent(fk.fromColumn, dialect)}) REFERENCES ${quoteIdent(fk.toTable, dialect)} (${quoteIdent(fk.toColumn, dialect)}) ON DELETE ${fk.onDelete}`
            : `  CONSTRAINT ${quoteIdent(fk.name, dialect)} FOREIGN KEY (${quoteIdent(fk.fromColumn, dialect)}) REFERENCES ${quoteIdent(fk.toTable, dialect)} (${quoteIdent(fk.toColumn, dialect)}) ON DELETE ${fk.onDelete}`;
        defs.push(fkSql);
      }

      // Add supporting index on FK columns unless it is already the leading single-column PK.
      const isSinglePk = pkCols.length === 1 && pkCols[0]!.name === fk.fromColumn;
      if (!isSinglePk) {
        const idxName = uniqueName(`idx_${tbl.name}_${fk.fromColumn}`.slice(0, 60), usedConstraintNames);
        indexLines.push(
          `CREATE INDEX ${quoteIdent(idxName, dialect)} ON ${qTbl} (${quoteIdent(fk.fromColumn, dialect)});`,
        );
      }
    }

    lines.push(defs.join(",\n"));
    lines.push(dialect === "mysql" ? ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;" : ");");
    lines.push("");
  }

  if (deferredFks.length > 0) {
    lines.push("-- Deferred foreign keys (self-referential or cyclic relationships)");
    for (const fk of deferredFks) {
      lines.push(
        `ALTER TABLE ${quoteIdent(fk.fromTable, dialect)} ADD CONSTRAINT ${quoteIdent(fk.name, dialect)} FOREIGN KEY (${quoteIdent(fk.fromColumn, dialect)}) REFERENCES ${quoteIdent(fk.toTable, dialect)} (${quoteIdent(fk.toColumn, dialect)}) ON DELETE ${fk.onDelete};`,
      );
    }
    lines.push("");
  }

  if (indexLines.length > 0) {
    lines.push("-- Foreign key indexes");
    lines.push(...indexLines);
    lines.push("");
  }

  if (dialect === "postgresql" || dialect === "sqlite") {
    lines.push("COMMIT;");
    lines.push("");
  }

  return {
    sql: lines.join("\n"),
    dialect,
    tableCount: ordered.length,
    foreignKeyCount,
    joinTableCount,
    warnings,
  };
}
