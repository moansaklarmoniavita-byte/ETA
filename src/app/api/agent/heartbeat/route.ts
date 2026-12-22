import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyAgentRequest } from "@/lib/auth";
import { query } from "@/lib/db";

const hbSchema = z.object({
  hostname: z.string().max(160).optional(),
  agentVersion: z.string().max(40).optional(),
  mode: z.string().max(40).optional(),
  pkcs11Status: z.string().max(60).optional(),
  tokenCertOwner: z.string().max(200).optional(),
});

export async function POST(req: NextRequest) {
  const agent = await verifyAgentRequest(req);
  if (!agent) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = hbSchema.parse(await req.json().catch(() => ({})));
    await query(
      `UPDATE agent_devices
       SET hostname = COALESCE($1, hostname),
           agent_version = COALESCE($2, agent_version),
           mode = COALESCE($3, mode),
           pkcs11_status = COALESCE($4, pkcs11_status),
           token_cert_owner = COALESCE($5, token_cert_owner),
           last_heartbeat_at = NOW()
       WHERE id = $6`,
      [
        body.hostname ?? null,
        body.agentVersion ?? null,
        body.mode ?? null,
        body.pkcs11Status ?? null,
        body.tokenCertOwner ?? null,
        agent.id,
      ]
    );
    return NextResponse.json({ ok: true, agentId: agent.id });
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
}
