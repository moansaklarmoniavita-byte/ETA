import { Pool, PoolClient, QueryResult, QueryResultRow } from "pg";
import {
  DEFAULT_SETTINGS,
  SEED_ADDRESSES,
  SEED_CATALOG_ITEMS,
  SEED_WORKFLOW_TEMPLATES,
} from "./defaults";

declare global {
  // eslint-disable-next-line no-var
  var __etaPgPool: Pool | undefined;
  // eslint-disable-next-line no-var
  var __etaSchemaReady: Promise<void> | undefined;
}

function getPool(): Pool {
  if (!global.__etaPgPool) {
    const rawUrl = process.env.DATABASE_URL;
    if (!rawUrl) {
      throw new Error("DATABASE_URL environment variable is not set.");
    }
    global.__etaPgPool = new Pool({
      connectionString: rawUrl,
      ssl: rawUrl.includes("localhost") || rawUrl.includes("127.0.0.1") ? false : { rejectUnauthorized: true },
      max: 8,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
    });
  }
  return global.__etaPgPool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, params);
}

export async function withClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

export async function runSchemaAndSeed(): Promise<void> {
  await withClient(async (client) => {
    await client.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto;`);

    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'operator' CHECK (role IN ('admin', 'operator', 'viewer')),
        preferred_lang TEXT NOT NULL DEFAULT 'ar' CHECK (preferred_lang IN ('ar', 'en')),
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS erp_settings (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_by UUID REFERENCES users(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS address_pool (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        country_code TEXT NOT NULL DEFAULT 'EG',
        governorate TEXT NOT NULL,
        city TEXT NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        use_count INTEGER NOT NULL DEFAULT 0,
        last_used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(country_code, governorate, city)
      );

      CREATE TABLE IF NOT EXISTS catalog_items (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        code_type TEXT NOT NULL DEFAULT 'EGS' CHECK (code_type IN ('EGS', 'GS1')),
        code_suffix TEXT NOT NULL,
        full_code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT '',
        unit_type TEXT NOT NULL DEFAULT 'EA',
        default_price NUMERIC(14, 5) NOT NULL DEFAULT 0,
        tax_type TEXT NOT NULL DEFAULT 'T1',
        tax_subtype TEXT NOT NULL DEFAULT 'V009',
        tax_rate NUMERIC(7, 4) NOT NULL DEFAULT 14,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS google_sheet_sources (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name TEXT NOT NULL,
        sheet_url TEXT NOT NULL,
        sheet_id TEXT NOT NULL,
        sheet_gid TEXT NOT NULL DEFAULT '0',
        column_mapping JSONB NOT NULL DEFAULT '{}'::jsonb,
        auto_queue BOOLEAN NOT NULL DEFAULT FALSE,
        last_synced_at TIMESTAMPTZ,
        last_row_count INTEGER NOT NULL DEFAULT 0,
        last_status TEXT NOT NULL DEFAULT 'never',
        last_error TEXT,
        created_by UUID REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS import_batches (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        source_type TEXT NOT NULL CHECK (source_type IN ('manual', 'excel', 'google_sheet')),
        source_name TEXT NOT NULL,
        file_name TEXT,
        sheet_source_id UUID REFERENCES google_sheet_sources(id) ON DELETE SET NULL,
        total_invoices INTEGER NOT NULL DEFAULT 0,
        valid_count INTEGER NOT NULL DEFAULT 0,
        error_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'completed',
        summary JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_by UUID REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS workflow_templates (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        config JSONB NOT NULL DEFAULT '{}'::jsonb,
        is_default BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS invoices (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        batch_id UUID REFERENCES import_batches(id) ON DELETE SET NULL,
        template_id UUID REFERENCES workflow_templates(id) ON DELETE SET NULL,
        internal_id TEXT NOT NULL UNIQUE,
        document_type TEXT NOT NULL DEFAULT 'I',
        document_version TEXT NOT NULL DEFAULT '1.0',
        invoice_subtype TEXT NOT NULL DEFAULT 'simplified',
        issue_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        issue_mode TEXT NOT NULL DEFAULT 'auto',
        buyer_type TEXT NOT NULL DEFAULT 'P' CHECK (buyer_type IN ('P', 'B', 'F')),
        buyer_name TEXT NOT NULL,
        buyer_national_id TEXT,
        buyer_tax_reg_no TEXT,
        buyer_country TEXT NOT NULL DEFAULT 'EG',
        buyer_governorate TEXT NOT NULL,
        buyer_city TEXT NOT NULL,
        buyer_street TEXT NOT NULL,
        buyer_building_no TEXT NOT NULL DEFAULT '1',
        address_randomized BOOLEAN NOT NULL DEFAULT FALSE,
        activity_code TEXT NOT NULL,
        branch_id TEXT NOT NULL DEFAULT '0',
        currency TEXT NOT NULL DEFAULT 'EGP',
        subtotal NUMERIC(14, 5) NOT NULL DEFAULT 0,
        discount_total NUMERIC(14, 5) NOT NULL DEFAULT 0,
        tax_total NUMERIC(14, 5) NOT NULL DEFAULT 0,
        grand_total NUMERIC(14, 5) NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
          'draft', 'validated', 'queued', 'processing', 'submitted',
          'valid', 'invalid', 'dry_run', 'failed', 'cancelled'
        )),
        eta_uuid TEXT,
        eta_submission_id TEXT,
        eta_long_id TEXT,
        eta_status TEXT,
        eta_errors JSONB,
        eta_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        notes TEXT,
        created_by UUID REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS invoice_lines (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
        line_no INTEGER NOT NULL,
        catalog_item_id UUID REFERENCES catalog_items(id) ON DELETE SET NULL,
        code_type TEXT NOT NULL DEFAULT 'EGS',
        item_code TEXT NOT NULL,
        item_suffix TEXT NOT NULL,
        description TEXT NOT NULL,
        unit_type TEXT NOT NULL DEFAULT 'EA',
        quantity NUMERIC(14, 5) NOT NULL,
        unit_price NUMERIC(14, 5) NOT NULL,
        sales_total NUMERIC(14, 5) NOT NULL,
        discount_rate NUMERIC(7, 4) NOT NULL DEFAULT 0,
        discount_amount NUMERIC(14, 5) NOT NULL DEFAULT 0,
        net_total NUMERIC(14, 5) NOT NULL,
        tax_type TEXT NOT NULL DEFAULT 'T1',
        tax_subtype TEXT NOT NULL DEFAULT 'V009',
        tax_rate NUMERIC(7, 4) NOT NULL DEFAULT 14,
        tax_amount NUMERIC(14, 5) NOT NULL,
        total_amount NUMERIC(14, 5) NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_devices (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name TEXT NOT NULL,
        api_key_hash TEXT NOT NULL UNIQUE,
        api_key_prefix TEXT NOT NULL,
        hostname TEXT,
        token_cert_owner TEXT,
        pkcs11_status TEXT DEFAULT 'unknown',
        agent_version TEXT,
        mode TEXT DEFAULT 'DRY_RUN',
        last_heartbeat_at TIMESTAMPTZ,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS workflow_jobs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
        agent_id UUID REFERENCES agent_devices(id) ON DELETE SET NULL,
        job_type TEXT NOT NULL DEFAULT 'sign_and_submit' CHECK (job_type IN ('sign_and_submit', 'dry_run', 'check_status')),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'signing', 'submitting', 'completed', 'failed', 'cancelled')),
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        priority INTEGER NOT NULL DEFAULT 0,
        eta_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        result_payload JSONB,
        error_message TEXT,
        claimed_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        actor_type TEXT NOT NULL CHECK (actor_type IN ('user', 'agent', 'system')),
        actor_id TEXT,
        actor_label TEXT NOT NULL,
        action TEXT NOT NULL,
        entity_type TEXT,
        entity_id TEXT,
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);
      CREATE INDEX IF NOT EXISTS idx_invoices_created_at ON invoices(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_invoice_lines_invoice_id ON invoice_lines(invoice_id);
      CREATE INDEX IF NOT EXISTS idx_workflow_jobs_status ON workflow_jobs(status, priority DESC, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
    `);

    // Seed default settings keys idempotently
    for (const [key, val] of Object.entries(DEFAULT_SETTINGS)) {
      await client.query(
        `INSERT INTO erp_settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO NOTHING`,
        [key, JSON.stringify(val)]
      );
    }

    // Seed Egypt address pool idempotently
    const addrCount = await client.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM address_pool`);
    if (Number(addrCount.rows[0]?.cnt || 0) === 0) {
      for (const a of SEED_ADDRESSES) {
        await client.query(
          `INSERT INTO address_pool (country_code, governorate, city) VALUES ('EG', $1, $2) ON CONFLICT DO NOTHING`,
          [a.governorate, a.city]
        );
      }
    }

    // Seed catalog items visible in video (without fabricating prices)
    const catCount = await client.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM catalog_items`);
    if (Number(catCount.rows[0]?.cnt || 0) === 0) {
      for (const item of SEED_CATALOG_ITEMS) {
        const fullCode = `EG-500729743-${item.codeSuffix}`;
        await client.query(
          `INSERT INTO catalog_items (code_type, code_suffix, full_code, name, description, category, unit_type, default_price, tax_type, tax_subtype, tax_rate)
           VALUES ('EGS', $1, $2, $3, $3, $4, 'EA', 0, 'T1', 'V009', 14)
           ON CONFLICT (full_code) DO NOTHING`,
          [item.codeSuffix, fullCode, item.name, item.category]
        );
      }
    }

    // Seed workflow templates
    const tplCount = await client.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM workflow_templates`);
    if (Number(tplCount.rows[0]?.cnt || 0) === 0) {
      for (const tpl of SEED_WORKFLOW_TEMPLATES) {
        await client.query(
          `INSERT INTO workflow_templates (name, description, config, is_default)
           VALUES ($1, $2, $3::jsonb, $4)
           ON CONFLICT (name) DO NOTHING`,
          [tpl.name, tpl.description, JSON.stringify(tpl.config), tpl.isDefault]
        );
      }
    }
  });
}

export async function ensureSchema(): Promise<void> {
  if (!global.__etaSchemaReady) {
    global.__etaSchemaReady = runSchemaAndSeed().catch((err) => {
      global.__etaSchemaReady = undefined;
      throw err;
    });
  }
  await global.__etaSchemaReady;
}
