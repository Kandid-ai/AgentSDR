import { assertSameOriginMutation, crmRequestErrorResponse } from "@/lib/crm/http";
import { NextRequest, NextResponse } from "next/server";
import { createEnrichmentColumns, updateEnrichmentColumns } from "@/lib/grid/enrichments";
import { getTable } from "@/lib/grid/tables";
import { authContextErrorResponse, withOrgContext } from "@/lib/auth/context";
import { clientMessage, isRecord, isUuid } from "@/lib/grid/validate";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ tableId: string }> },
) {
  try {
    assertSameOriginMutation(request);
    return await withOrgContext(request, async () => {
      const { tableId } = await params;
      if (!isUuid(tableId) || !(await getTable(tableId))) {
        return NextResponse.json({ error: "table not found" }, { status: 404 });
      }

      let body: {
        integrationKey?: string;
        actionKey?: string;
        inputs?: Record<string, string>;
        selectedOutputs?: string[];
        autoRun?: boolean;
        runCondition?: string;
        delaySeconds?: number;
        afterColumnId?: string;
        beforeColumnId?: string;
      };
      try {
        const parsed = await request.json();
        if (!isRecord(parsed)) throw new Error("not an object");
        body = parsed;
      } catch {
        return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
      }

      if (!body.integrationKey || !body.actionKey) {
        return NextResponse.json({ error: "integrationKey and actionKey are required" }, { status: 400 });
      }
      if (!body.inputs || !body.selectedOutputs) {
        return NextResponse.json({ error: "inputs and outputs are required" }, { status: 400 });
      }

      if (typeof body.integrationKey !== "string" || typeof body.actionKey !== "string") {
        return NextResponse.json({ error: "integrationKey and actionKey must be text" }, { status: 400 });
      }
      if (!isRecord(body.inputs) || Object.values(body.inputs).some((v) => typeof v !== "string")) {
        return NextResponse.json({ error: "inputs must map each input to a column key" }, { status: 400 });
      }
      if (!Array.isArray(body.selectedOutputs) || body.selectedOutputs.some((v) => typeof v !== "string")) {
        return NextResponse.json({ error: "outputs must be a list of output keys" }, { status: 400 });
      }

      try {
        const columns = await createEnrichmentColumns({
          tableId,
          integrationKey: body.integrationKey,
          actionKey: body.actionKey,
          inputs: body.inputs,
          selectedOutputs: body.selectedOutputs,
          autoRun: body.autoRun === true,
          runCondition: body.runCondition,
          delaySeconds: body.delaySeconds,
          afterColumnId: body.afterColumnId,
          beforeColumnId: body.beforeColumnId,
        });
        return NextResponse.json({ columns, primaryColumnKey: columns[0]?.key }, { status: 201 });
      } catch (error) {
        return NextResponse.json(
          { error: clientMessage(error, "Could not add enrichment") },
          { status: 400 },
        );
      }
    });
  } catch (error) {
    const response = authContextErrorResponse(error) ?? crmRequestErrorResponse(error);
    if (response) return response;
    throw error;
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ tableId: string }> },
) {
  try {
    assertSameOriginMutation(request);
    return await withOrgContext(request, async () => {
      const { tableId } = await params;
      if (!isUuid(tableId) || !(await getTable(tableId))) {
        return NextResponse.json({ error: "table not found" }, { status: 404 });
      }

      let body: {
        columnId?: string;
        integrationKey?: string;
        actionKey?: string;
        inputs?: Record<string, string>;
        selectedOutputs?: string[];
        autoRun?: boolean;
        runCondition?: string;
        delaySeconds?: number;
      };
      try {
        const parsed = await request.json();
        if (!isRecord(parsed)) throw new Error("not an object");
        body = parsed;
      } catch {
        return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
      }
      if (!body.columnId || !body.integrationKey || !body.actionKey || !body.inputs || !body.selectedOutputs) {
        return NextResponse.json({ error: "column, action, inputs and outputs are required" }, { status: 400 });
      }

      if (typeof body.integrationKey !== "string" || typeof body.actionKey !== "string") {
        return NextResponse.json({ error: "integrationKey and actionKey must be text" }, { status: 400 });
      }
      if (!isRecord(body.inputs) || Object.values(body.inputs).some((v) => typeof v !== "string")) {
        return NextResponse.json({ error: "inputs must map each input to a column key" }, { status: 400 });
      }
      if (!Array.isArray(body.selectedOutputs) || body.selectedOutputs.some((v) => typeof v !== "string")) {
        return NextResponse.json({ error: "outputs must be a list of output keys" }, { status: 400 });
      }

      try {
        const columns = await updateEnrichmentColumns({
          columnId: body.columnId,
          tableId,
          integrationKey: body.integrationKey,
          actionKey: body.actionKey,
          inputs: body.inputs,
          selectedOutputs: body.selectedOutputs,
          autoRun: body.autoRun === true,
          runCondition: body.runCondition,
          delaySeconds: body.delaySeconds,
        });
        const primary = columns.find((column) => column.id === body.columnId);
        return NextResponse.json({ columns, primaryColumnKey: primary?.key });
      } catch (error) {
        return NextResponse.json(
          { error: clientMessage(error, "Could not update enrichment") },
          { status: 400 },
        );
      }
    });
  } catch (error) {
    const response = authContextErrorResponse(error) ?? crmRequestErrorResponse(error);
    if (response) return response;
    throw error;
  }
}
