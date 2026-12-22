import { NextRequest, NextResponse } from "next/server";
import { verifyAgentRequest } from "@/lib/auth";
import { withClient } from "@/lib/db";

export async function POST(req: NextRequest) {
  const agent = await verifyAgentRequest(req);
  if (!agent) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const job = await withClient(async (client) => {
    await client.query("BEGIN");
    try {
      const sel = await client.query<{
        id: string;
        invoice_id: string;
        job_type: string;
        eta_payload: Record<string, unknown>;
        internal_id: string;
        issue_mode: string;
      }>(
        `SELECT j.id, j.invoice_id, j.job_type, j.eta_payload, i.internal_id, i.issue_mode
         FROM workflow_jobs j
         JOIN invoices i ON i.id = j.invoice_id
         WHERE j.status = 'pending' AND j.attempts < j.max_attempts
         ORDER BY j.priority DESC, j.created_at ASC
         LIMIT 1
         FOR UPDATE OF j SKIP LOCKED`
      );
      const row = sel.rows[0];
      if (!row) {
        await client.query("COMMIT");
        return null;
      }

      await client.query(
        `UPDATE workflow_jobs
         SET status = 'claimed', agent_id = $1, attempts = attempts + 1, claimed_at = NOW(), updated_at = NOW()
         WHERE id = $2`,
        [agent.id, row.id]
      );
      await client.query(
        `UPDATE invoices SET status = 'processing', updated_at = NOW() WHERE id = $1`,
        [row.invoice_id]
      );
      await client.query("COMMIT");

      return {
        id: row.id,
        invoiceId: row.invoice_id,
        invoiceInternalId: row.internal_id,
        issueMode: row.issue_mode,
        jobType: row.job_type,
        etaPayload: row.eta_payload,
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  });

  if (!job) {
    return new NextResponse(null, { status: 204 });
  }
  return NextResponse.json({ ok: true, job });
}
