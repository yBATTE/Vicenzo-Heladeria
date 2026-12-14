const demo = !process.env.DATABASE_URL && !process.env.VERCEL && process.env.DEMO_MODE === '1';
const schema = `
CREATE TABLE IF NOT EXISTS cards (
 id uuid PRIMARY KEY, code text UNIQUE NOT NULL, apple_token text NOT NULL,
 alias text NOT NULL, consent boolean NOT NULL, balance integer NOT NULL DEFAULT 0 CHECK (balance >= 0),
 revision bigint NOT NULL DEFAULT 1, announcement text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS movements (
 id uuid PRIMARY KEY, card_id uuid NOT NULL REFERENCES cards(id),
 staff text NOT NULL, kind text NOT NULL, receipt text, delta integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS unique_receipt ON movements(receipt) WHERE kind = 'credit';
CREATE TABLE IF NOT EXISTS devices (
 device text NOT NULL, card_id uuid NOT NULL REFERENCES cards(id), token text NOT NULL, PRIMARY KEY (device, card_id)
);
CREATE TABLE IF NOT EXISTS jobs (
 id uuid PRIMARY KEY, card_id uuid NOT NULL REFERENCES cards(id), title text, message text,
 google_done boolean NOT NULL DEFAULT false, apple_done boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS rate_limits (bucket text PRIMARY KEY, hits integer NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS staff_accounts (
 username text PRIMARY KEY, name text NOT NULL, password_hash text NOT NULL,
 active boolean NOT NULL DEFAULT true, must_change boolean NOT NULL DEFAULT true,
 temp_until text, version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS card_recovery_links (
 token_hash text PRIMARY KEY, card_id uuid NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
 expires_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS card_recovery_card ON card_recovery_links(card_id);
CREATE INDEX IF NOT EXISTS card_recovery_expiry ON card_recovery_links(expires_at);
CREATE TABLE IF NOT EXISTS notification_scheduler (
 id integer PRIMARY KEY CHECK (id=1), last_run_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS campaigns (
 id uuid PRIMARY KEY, title text NOT NULL, message text NOT NULL,
 mode text NOT NULL CHECK (mode IN ('now','once','daily','weekly')),
 next_at text, paused boolean NOT NULL DEFAULT false,
 created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS campaign_runs (
 id uuid PRIMARY KEY, campaign_id uuid NOT NULL REFERENCES campaigns(id),
 scheduled_at text NOT NULL, UNIQUE(campaign_id, scheduled_at)
);
CREATE TABLE IF NOT EXISTS campaign_deliveries (
 id uuid PRIMARY KEY, run_id uuid NOT NULL REFERENCES campaign_runs(id),
 card_id uuid NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
 state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','processing','sent','skipped','failed')),
 ready_at text NOT NULL, lease_until text, attempts integer NOT NULL DEFAULT 0,
 UNIQUE(run_id, card_id)
);
CREATE INDEX IF NOT EXISTS campaign_deliveries_card_state ON campaign_deliveries(card_id,state);
CREATE INDEX IF NOT EXISTS campaign_deliveries_queue ON campaign_deliveries(state,ready_at);
CREATE INDEX IF NOT EXISTS campaign_next ON campaigns(paused,next_at);
CREATE SEQUENCE IF NOT EXISTS pass_revision START 2;
`;

export const loyaltyColumns = {
  staff_accounts:{role:"text NOT NULL DEFAULT 'cashier' CHECK (role IN ('admin','cashier'))"},
  cards:{profile_sealed:'text', cycle_started_at:'timestamptz', redeemed_mask:'integer NOT NULL DEFAULT 0'},
  movements:{reward_level:'integer'},
};

let ready;
async function connect() {
  if (process.env.DATABASE_URL) {
    const { Pool } = await import('pg');
    const pool = new Pool({connectionString: process.env.DATABASE_URL, max: 3});
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(37823911)');
      await client.query(schema);
      await client.query('ALTER TABLE cards ADD COLUMN IF NOT EXISTS dni_digest text');
      await client.query('CREATE UNIQUE INDEX IF NOT EXISTS cards_dni_unique ON cards(dni_digest)');
      await client.query("ALTER TABLE movements ADD COLUMN IF NOT EXISTS amount_cents bigint CHECK (amount_cents > 0)");
      for (const [table,columns] of Object.entries(loyaltyColumns)) {
        for (const [column,definition] of Object.entries(columns)) {
          await client.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${definition}`);
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      void pool.end();
      throw error;
    } finally { client.release(); }
    return pool;
  }
  if (!demo) throw new Error('DATABASE_URL requerida');
  const { openDemo } = await import('./demo-db.js');
  return openDemo(schema,loyaltyColumns);
}
function db() {
  ready ??= connect().catch(error => { ready = undefined; throw error; });
  return ready;
}
export const query = async (sql, params = []) => (await db()).query(sql, params);
export async function transaction(work) {
  const source = await db();
  if (demo) return source.transaction(work);
  const client = await source.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}
export { demo };