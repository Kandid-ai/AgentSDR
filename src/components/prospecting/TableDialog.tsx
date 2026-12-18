"use client";

import { useState } from "react";
import { RiTable2 } from "@remixicon/react";
import * as Button from "@/components/alignui/button";
import * as Input from "@/components/alignui/input";
import * as Modal from "@/components/alignui/modal";
import * as Select from "@/components/alignui/select";
import { Field } from "@/components/leads/LeadsFilterPopover";
import type { Destination } from "@/lib/prospecting/types";

export function TableDialog({ tables, busy, close, add }: {
  tables: Destination[]; busy: boolean; close: () => void; add: (destination: { id: string } | { name: string }) => void;
}) {
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  return (
    <Modal.Root open onOpenChange={v => { if (!v && !busy) close(); }}>
      <Modal.Content size="max-w-lg" aria-describedby={undefined}>
        <Modal.Header icon={RiTable2}><Modal.Title>Add to table</Modal.Title></Modal.Header>
        <Modal.Body className="space-y-4">
          <Field label="Table">
            <Select.Root size="small" value={id} onValueChange={setId}>
              <Select.Trigger aria-label="Table"><Select.Value placeholder="New workbook" /></Select.Trigger>
              <Select.Content>
                <Select.Item value="">New workbook</Select.Item>
                {tables.map(t => <Select.Item key={t.id} value={t.id}>{t.workbook} / {t.name}</Select.Item>)}
              </Select.Content>
            </Select.Root>
          </Field>
          {!id && <Field label="Workbook name">
            <Input.Root size="small"><Input.Wrapper>
              <Input.Input autoFocus aria-label="Workbook name" maxLength={100} value={name} onChange={e => setName(e.target.value)} />
            </Input.Wrapper></Input.Root>
          </Field>}
        </Modal.Body>
        <Modal.Footer>
          <Button.Root variant="neutral" mode="stroke" size="small" disabled={busy} onClick={close}>Cancel</Button.Root>
          <Button.Root variant="primary" size="small" disabled={busy || (!id && !name.trim())}
            onClick={() => add(id ? { id } : { name: name.trim() })}>Add to table</Button.Root>
        </Modal.Footer>
      </Modal.Content>
    </Modal.Root>
  );
}
