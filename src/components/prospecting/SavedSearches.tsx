"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { RiBookmarkLine, RiDeleteBinLine } from "@remixicon/react";
import * as Button from "@/components/alignui/button";
import * as Table from "@/components/alignui/table";
import { useDialogs } from "@/components/DialogProvider";
import { Frame, FramePanel } from "@/components/analytics/kit/Frame";
import { cellClass, SortableHead } from "@/components/leads/SortableHead";
import { PageHeader } from "@/components/page/PageHeader";
import { EmptyState } from "@/components/page/EmptyState";
import { labels, type SavedSearch } from "@/lib/prospecting/types";
import { request } from "./request";

export function SavedSearches({ searches }: { searches: Omit<SavedSearch, "filters">[] }) {
  const dialogs = useDialogs();
  const router = useRouter();

  async function remove(id: string) {
    if (!await dialogs.confirm({ title: "Delete saved search?", variant: "error", confirmLabel: "Delete" })) return;
    try {
      await request({ action: "delete", id });
      router.refresh();
    } catch {
      await dialogs.alert({ title: "Could not delete search", variant: "error" });
    }
  }
  return (
    <>
      <PageHeader title="Saved searches" />
      <Frame className="mt-5">
        <FramePanel className="overflow-x-auto p-0 sm:p-0">
          {!searches.length ? <EmptyState icon={RiBookmarkLine} title="No saved searches" /> : (
            <Table.Root>
              <Table.Header><tr>
                <SortableHead label="Name" />
                <SortableHead label="Type" />
                <SortableHead label={<span className="sr-only">Actions</span>} className="w-14" />
              </tr></Table.Header>
              <Table.Body spacing={4}>
                {searches.map(s => (
                  <Table.Row key={s.id}>
                    <Table.Cell className={cellClass}>
                      <Link className="text-label-sm text-text-strong-950 hover:underline" href={"/prospecting/" + s.kind + "?saved=" + s.id}>{s.name}</Link>
                    </Table.Cell>
                    <Table.Cell className={cellClass}>{labels[s.kind]}</Table.Cell>
                    <Table.Cell className={cellClass}>
                      <Button.Root variant="neutral" mode="ghost" size="xsmall" aria-label={"Delete " + s.name} onClick={() => remove(s.id)}>
                        <Button.Icon as={RiDeleteBinLine} />
                      </Button.Root>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          )}
        </FramePanel>
      </Frame>
    </>
  );
}
