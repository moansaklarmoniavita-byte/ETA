import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyAgentRequest } from "@/lib/auth";
import { query } from "@/lib/db";
import {
  getPortalConfig,
  getPortalRuntime,
  getPortalWorkflowsBundle,
  savePortalRuntime,
} from "@/lib/portal-workflows";

const syncSchema = z.object({
  hostname: z.string().max(160).optional(),
  agentVersion: z.string().max(40).optional(),
  mode: z.string().max(40).optional(),
  lastRun: z.record(z.string(), z.unknown()).nullable().optional(),
  commandAck: z
    .object({
      id: z.string().min(1).max(120),
      status: z.enum(["done", "failed"]),
      message: z.string().max(500).optional(),
    })
    .optional(),
});

export async function POST(req: NextRequest) {
  const agent = await verifyAgentRequest(req);
  if (!agent) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = syncSchema.parse(await req.json().catch(() => ({})));

    await query(
      `UPDATE agent_devices
       SET hostname = COALESCE($1, hostname),
           agent_version = COALESCE($2, agent_version),
           mode = COALESCE($3, mode),
           last_heartbeat_at = NOW()
       WHERE id = $4`,
      [body.hostname ?? null, body.agentVersion ?? null, body.mode ?? null, agent.id]
    );

    const [config, bundle, runtime] = await Promise.all([
      getPortalConfig(),
      getPortalWorkflowsBundle(),
      getPortalRuntime(),
    ]);

    let dirty = true;
    runtime.lastSyncAt = new Date().toISOString();
    if (body.lastRun !== undefined && body.lastRun !== null) {
      runtime.lastRun = body.lastRun;
    }
    if (body.commandAck) {
      const target = runtime.commands.find((c) => c.id === body.commandAck?.id);
      if (target) {
        target.status = body.commandAck.status;
        target.message = body.commandAck.message || "";
        target.finishedAt = new Date().toISOString();
      }
    }
    if (dirty) {
      await savePortalRuntime(runtime);
    }

    const pendingCommands = runtime.commands.filter((c) => c.status === "pending");

    return NextResponse.json({
      ok: true,
      config,
      workflows: bundle.workflows,
      workflowsUpdatedAt: bundle.updatedAt,
      commands: pendingCommands,
    });
  } catch (err) {
    console.error("POST /api/agent/sync error:", err);
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
}
