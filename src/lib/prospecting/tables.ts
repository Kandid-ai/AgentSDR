import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { listColumns } from "@/lib/grid/columns";
import { importRows, suggestMapping } from "@/lib/grid/import";
import { gridRows, gridTables, gridWorkbooks } from "@/lib/grid/schema";
import { inOrgTables } from "@/lib/grid/scope";
import { isStaticColumnType, type CellMeta, type CellMetaMap } from "@/lib/grid/types";
import { createWorkbook } from "@/lib/grid/workbooks";
import { TregError } from "@/lib/integrations/treg/client";
import { normalizeCompanyDomain, normalizeEmail, normalizeLinkedinSlug } from "@/lib/leads/identity";
import { inOrg } from "@/lib/tenancy/scope";
import { fields, labels, spreadsheet, type Kind, type Prospect, type ProspectRequest } from "./types";

export function destinations() {
  return db.select({ id: gridTables.id, workbook: gridWorkbooks.name, name: gridTables.name })
    .from(gridTables).innerJoin(gridWorkbooks, eq(gridTables.workbookId, gridWorkbooks.id))
    .where(and(inOrg(gridTables), inOrg(gridWorkbooks)))
    .orderBy(asc(gridWorkbooks.name), asc(gridTables.position));
}

type Identity = Partial<Pick<Prospect, "id" | "email" | "linkedin" | "domain">>;
export function uniqueRows(kind: Kind, rows: Prospect[], existing: Identity[]) {
  const seen = new Set<string>();
  function add(row: Identity) {
    const email = normalizeEmail(row.email);
    const slug = normalizeLinkedinSlug(row.linkedin);
    const domain = normalizeCompanyDomain(row.domain);
    const keys = [
      row.id && "id:" + row.id,
      ...(kind === "people" ? [email && "email:" + email, slug && "linkedin:" + slug] : [domain && "domain:" + domain]),
    ].filter((key): key is string => !!key);
    const duplicate = keys.some(k => seen.has(k));
    for (const k of keys) seen.add(k);
    return !duplicate;
  }
  existing.forEach(add);
  return rows.filter(add);
}

export async function addToTable({ destination, kind, rows }: Extract<ProspectRequest, { action: "table" }>) {
  return db.transaction(async tx => {
    // Serialize prospect imports into this sheet so concurrent clicks can't both pass deduplication.
    const table = "id" in destination
      ? (await tx.select().from(gridTables).where(and(inOrg(gridTables), eq(gridTables.id, destination.id))).for("update"))[0]
      : (await createWorkbook({ name: destination.name, firstTableName: labels[kind] }, tx)).table;
    if (!table) throw new TregError("Table not found.", 404);
    const columns = (await listColumns(table.id, tx)).filter(c => isStaticColumnType(c.type));
    const sheet = spreadsheet(kind, rows);
    const mapping = suggestMapping(sheet.headers, sheet.rows, columns);
    const column = (field: keyof Prospect) => {
      const m = mapping.find(m => fields[kind][m.headerIndex][0] === field);
      return m?.action === "map" ? m.columnKey : null;
    };
    const name = column(kind === "people" ? "name" : "company");
    const email = column("email");
    const linkedin = column("linkedin");
    const domain = column("domain") ?? columns.find(c => /^(website|company domain)$/i.test(c.name))?.key ?? null;
    const read = (key: string | null) => key ? sql<string>`${gridRows.cells}->>${key}::text` : sql<string>`null`;
    const existing = await tx.select({
      source: name ? sql<CellMeta["prospect"]>`${gridRows.cellMeta}->${name}::text->'prospect'` : sql<null>`null`,
      name: read(name), email: read(email), linkedin: read(linkedin), domain: read(domain),
    }).from(gridRows).where(and(inOrgTables(gridRows.tableId), eq(gridRows.tableId, table.id)));
    const additions = uniqueRows(kind, rows, existing.map(({ source, name, ...rest }) => ({
      ...rest, id: source?.kind === kind && source.value === name ? source.id : undefined,
    })));
    // Phone numbers must never pass through numeric inference.
    for (const m of mapping) {
      if (m.action !== "create") continue;
      const field = fields[kind][m.headerIndex][0];
      m.type = field === "linkedin" ? "url" : field === "email" ? "email" : field === "employees" ? "number" : "text";
    }
    const href = "/tables/" + table.workbookId + "?table=" + table.id;
    if (!additions.length) return { count: 0, href };
    const result = await importRows(table.id, spreadsheet(kind, additions), mapping, tx, (index, target, cells) => {
      const row = additions[index];
      const meta: CellMetaMap = {};
      function link(sourceKind: Kind, id: string) {
        const field = sourceKind === "people" ? "name" : "company";
        const key = target.get(fields[kind].findIndex(([name]) => name === field));
        const value = key && cells[key];
        if (key && id && typeof value === "string") meta[key] = { status: "idle", prospect: { kind: sourceKind, id, value } };
      }
      if (kind === "people") link("people", row.id);
      link("companies", kind === "people" ? row.companyId : row.id);
      return meta;
    });
    return { count: result.rowsInserted, href };
  });
}
