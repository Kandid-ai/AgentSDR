"use client";

import { RiLinkedinBoxFill } from "@remixicon/react";
import * as Button from "@/components/alignui/button";
import * as Checkbox from "@/components/alignui/checkbox";
import * as Table from "@/components/alignui/table";
import * as Tooltip from "@/components/alignui/tooltip";
import { CompanyFavicon, Empty, LinkIcon, TwoLine } from "@/components/leads/LeadCells";
import { cellClass, SortableHead } from "@/components/leads/SortableHead";
import type { Kind, Prospect, Reveal } from "@/lib/prospecting/types";

type Props = {
  kind: Kind; rows: Prospect[]; selected: Set<string>; select: (ids: Set<string>) => void;
  disabled: boolean; reveal: (rows: Prospect[], field: Reveal) => void;
};

export function ResultsTable({ kind, rows, selected, select, disabled, reveal }: Props) {
  const people = kind === "people";
  function contact(p: Prospect, field: Reveal) {
    if (p[field]) return p[field];
    if (!(field === "phone" ? p.hasPhone : p.hasEmail)) return <Empty />;
    return (
      <Button.Root variant="neutral" mode="stroke" size="xsmall" disabled={disabled} onClick={() => reveal([p], field)}>
        {field === "phone" ? "Reveal phone" : "Reveal email"}
      </Button.Root>
    );
  }
  return (
    <Tooltip.Provider delayDuration={250}>
      <Table.Root className="lg:h-full lg:overflow-auto">
        <Table.Header className="lg:sticky lg:top-0 lg:z-10"><tr>
          <SortableHead className="w-10" label={
            <Checkbox.Root aria-label="Select page" disabled={disabled}
              checked={selected.size === rows.length || (selected.size ? "indeterminate" : false)}
              onCheckedChange={v => select(new Set(v ? rows.map(row => row.id) : []))} />
          } />
          {people && <SortableHead label="Name" />}
          <SortableHead label="Company" />
          <SortableHead label="Location" />
          <SortableHead label="Industry" />
          {people ? <><SortableHead label="Email" /><SortableHead label="Phone" /></> : <SortableHead label="Employees" />}
          <SortableHead label="LinkedIn" />
        </tr></Table.Header>
        <Table.Body spacing={4}>
          {rows.map(row => (
            <Table.Row key={row.id}>
              <Table.Cell className={cellClass}>
                <Checkbox.Root aria-label={"Select " + row.name} disabled={disabled} checked={selected.has(row.id)} onCheckedChange={v => {
                  const ids = new Set(selected);
                  if (v) ids.add(row.id); else ids.delete(row.id);
                  select(ids);
                }} />
              </Table.Cell>
              {people && <Table.Cell className={cellClass}><TwoLine primary={row.name || <Empty />} secondary={row.title} /></Table.Cell>}
              <Table.Cell className={cellClass}>
                <div className="flex h-14 items-center gap-3">
                  {row.domain && <CompanyFavicon domain={row.domain} />}
                  <TwoLine primary={row.company || row.domain || <Empty />} secondary={row.company ? row.domain : null} />
                </div>
              </Table.Cell>
              <Table.Cell className={cellClass}>{row.location || <Empty />}</Table.Cell>
              <Table.Cell className={cellClass}>{row.industry || <Empty />}</Table.Cell>
              {people ? <>
                <Table.Cell className={cellClass}>{contact(row, "email")}</Table.Cell>
                <Table.Cell className={cellClass}>{contact(row, "phone")}</Table.Cell>
              </> : <Table.Cell className={cellClass}>{row.employees || <Empty />}</Table.Cell>}
              <Table.Cell className={cellClass}><LinkIcon href={row.linkedin || null} label="LinkedIn" icon={RiLinkedinBoxFill} /></Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table.Root>
    </Tooltip.Provider>
  );
}
