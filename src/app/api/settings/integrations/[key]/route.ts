import { NextRequest, NextResponse } from "next/server";
import { authContextErrorResponse, can, requirePermission, withOrgContext } from "@/lib/auth/context";
import { assertSameOriginMutation, crmRequestErrorResponse } from "@/lib/crm/http";
import { tregBalance, TregError } from "@/lib/integrations/treg/client";
import { isPlatformKey } from "@/lib/platform/catalog";
import {
  disconnectPlatformIntegration, isPlatformConnected, requirePlatformCredentials, savePlatformIntegration,
} from "@/lib/platform/credentials";

// Behind the session cookie like every /api route not listed in proxy.ts PUBLIC.
// Responses carry PlatformStatus only — never a secret value.

type Ctx = { params: Promise<{ key: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  if ((await params).key !== "treg") return new NextResponse(null, { status: 404 });
  try {
    return await withOrgContext(req, async ctx => NextResponse.json({
      connected: await isPlatformConnected("treg"),
      canManage: can(ctx, { integrations: ["manage"] }),
    }));
  } catch (error) {
    return authContextErrorResponse(error) ?? NextResponse.json({ connected: false }, { status: 503 });
  }
}

// PUT /api/settings/integrations/:key — body: { [fieldKey]: string }. Verifies against the live service, then saves.
export async function PUT(req: NextRequest, { params }: Ctx) {
  const { key } = await params;
  if (!isPlatformKey(key)) return NextResponse.json({ error: "Unknown integration" }, { status: 404 });

  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  try {
    if (key === "treg") assertSameOriginMutation(req);
    return await withOrgContext(req, async (ctx) => {
      requirePermission(ctx, { integrations: ["manage"] });
      return NextResponse.json(await savePlatformIntegration(key, body as Record<string, unknown>));
    });
  } catch (error) {
    const denied = authContextErrorResponse(error) ?? crmRequestErrorResponse(error);
    if (denied) return denied;
    if (key === "treg") return NextResponse.json({ error: error instanceof TregError ? error.message : "Check your Treg API key." }, { status: 400 });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not save the integration" },
      { status: 400 },
    );
  }
}

// DELETE /api/settings/integrations/:key — disconnect.
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const { key } = await params;
  if (!isPlatformKey(key)) return NextResponse.json({ error: "Unknown integration" }, { status: 404 });
  try {
    if (key === "treg") assertSameOriginMutation(req);
    return await withOrgContext(req, async (ctx) => {
      requirePermission(ctx, { integrations: ["manage"] });
      await disconnectPlatformIntegration(key);
      return NextResponse.json({ ok: true });
    });
  } catch (error) {
    const denied = authContextErrorResponse(error) ?? crmRequestErrorResponse(error);
    if (denied) return denied;
    if (key === "treg") return NextResponse.json({ error: error instanceof TregError ? error.message : "Check your Treg API key." }, { status: 400 });
    throw error;
  }
}

// POST checks the saved Treg connection and returns the team balance.
export async function POST(req: NextRequest, { params }: Ctx) {
  const { key } = await params;
  if (key !== "treg") return new NextResponse(null, { status: 404 });
  try {
    assertSameOriginMutation(req);
    return await withOrgContext(req, async (ctx) => {
      requirePermission(ctx, { integrations: ["manage"] });
      const { apiKey } = await requirePlatformCredentials("treg");
      return NextResponse.json({ balanceMicro: await tregBalance(apiKey) });
    });
  } catch (error) {
    const denied = authContextErrorResponse(error) ?? crmRequestErrorResponse(error);
    if (denied) return denied;
    return NextResponse.json({ error: error instanceof TregError ? error.message : "Could not check the Treg connection." }, { status: 400 });
  }
}
