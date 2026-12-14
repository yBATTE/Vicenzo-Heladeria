import { randomUUID } from 'node:crypto';
import { query, transaction } from './db.js';
import { deliverCampaign } from './wallet.js';

const batchLimit=8;
const intervals={daily:86400000,weekly:604800000};
const retryDelay=300000;
const leaseDuration=120000;

export async function saveCampaign({id=randomUUID(),title,message,mode,nextAt,user}) {
  await query(`INSERT INTO campaigns(id,title,message,mode,next_at,created_by)
    VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING`,[id,title,message,mode,nextAt,user]);
  return id;
}

export async function listCampaigns() {
  const [audience,campaigns,runs,scheduler]=await Promise.all([
    query(`SELECT count(*) AS total FROM cards c WHERE c.consent=true
      AND EXISTS (SELECT 1 FROM devices d WHERE d.card_id=c.id)`),
    query('SELECT * FROM campaigns ORDER BY created_at DESC LIMIT 50'),
    query(`SELECT r.id,r.campaign_id,r.scheduled_at,c.title,
      count(d.id) AS recipients,
      sum(CASE WHEN d.state='sent' THEN 1 ELSE 0 END) AS sent,
      sum(CASE WHEN d.state IN ('pending','processing') THEN 1 ELSE 0 END) AS pending,
      sum(CASE WHEN d.state='skipped' THEN 1 ELSE 0 END) AS skipped,
      sum(CASE WHEN d.state='failed' THEN 1 ELSE 0 END) AS failed
      FROM campaign_runs r JOIN campaigns c ON c.id=r.campaign_id
      LEFT JOIN campaign_deliveries d ON d.run_id=r.id
      GROUP BY r.id,r.campaign_id,r.scheduled_at,c.title
      ORDER BY r.scheduled_at DESC LIMIT 40`),
    query('SELECT last_run_at FROM notification_scheduler WHERE id=1'),
  ]);
  return {audience:Number(audience.rows[0].total),campaigns:campaigns.rows,runs:runs.rows,
    cronConfigured:(process.env.CRON_SECRET || '').length>=32,
    lastAutomaticRun:scheduler.rows[0]?.last_run_at || null};
}

export async function recordAutomaticRun() {
  await query(`INSERT INTO notification_scheduler (id,last_run_at) VALUES (1,$1)
    ON CONFLICT(id) DO UPDATE SET last_run_at=excluded.last_run_at`,[new Date().toISOString()]);
}

export async function setCampaignPaused(id,paused) {
  const {rows}=await query('UPDATE campaigns SET paused=$2 WHERE id=$1 AND next_at IS NOT NULL RETURNING id',[id,paused]);
  return rows.length>0;
}

async function enqueueDue(now) {
  await transaction(async db=>{
    await db.query('SELECT pg_advisory_xact_lock(37823921)');
    const {rows}=await db.query(`SELECT id,mode,next_at FROM campaigns
      WHERE paused=false AND next_at<=$1 ORDER BY next_at,id LIMIT 20 FOR UPDATE`,[new Date(now).toISOString()]);
    for (const campaign of rows) {
      const interval=intervals[campaign.mode];
      const first=new Date(campaign.next_at).getTime();
      const scheduled=interval ? first+Math.floor((now-first)/interval)*interval : first;
      const next=interval ? new Date(scheduled+interval).toISOString() : null;
      const run=randomUUID();
      const when=new Date(scheduled).toISOString();
      const result=await db.query(`INSERT INTO campaign_runs(id,campaign_id,scheduled_at)
        VALUES ($1,$2,$3) ON CONFLICT(campaign_id,scheduled_at) DO NOTHING RETURNING id`,[run,campaign.id,when]);
      if (result.rows.length) {
        await db.query(`INSERT INTO campaign_deliveries(id,run_id,card_id,ready_at)
          SELECT gen_random_uuid(),$1,c.id,$2 FROM cards c WHERE c.consent=true
          AND EXISTS (SELECT 1 FROM devices d WHERE d.card_id=c.id)`,[run,when]);
      }
      await db.query('UPDATE campaigns SET next_at=$2 WHERE id=$1',[campaign.id,next]);
    }
  });
}

async function claim(now) {
  return transaction(async db=>{
    await db.query('SELECT pg_advisory_xact_lock(37823921)');
    const current=new Date(now).toISOString();
    await db.query(`UPDATE campaign_deliveries SET state='failed',lease_until=NULL
      WHERE state='processing' AND lease_until<=$1 AND attempts>=3`,[current]);
    const results=await db.query(`SELECT d.id,d.card_id,d.attempts,r.scheduled_at,c.title,c.message
      FROM campaign_deliveries d JOIN campaign_runs r ON r.id=d.run_id JOIN campaigns c ON c.id=r.campaign_id
      WHERE ((d.state='pending' AND d.ready_at<=$1) OR (d.state='processing' AND d.lease_until<=$1))
        AND d.attempts<3
        AND NOT EXISTS (SELECT 1 FROM campaign_deliveries other JOIN campaign_runs prior ON prior.id=other.run_id
          WHERE other.card_id=d.card_id AND other.id<>d.id AND other.state IN ('pending','processing')
          AND (prior.scheduled_at<r.scheduled_at OR (prior.scheduled_at=r.scheduled_at AND other.id<d.id)))
      ORDER BY r.scheduled_at,d.id LIMIT ${batchLimit}`,[current]);
    const lease=new Date(now+leaseDuration).toISOString();
    for (const row of results.rows) {
      await db.query(`UPDATE campaign_deliveries SET state='processing', attempts=attempts+1, lease_until=$2
        WHERE id=$1`,[row.id,lease]);
      row.attempts+=1;
    }
    return results.rows;
  });
}

export async function runCampaigns({deliver=deliverCampaign,budget=18000,now=Date.now}={}) {
  const started=now();
  await enqueueDue(started);
  let processed=0;
  do {
    const batch=await claim(now());
    if (!batch.length) break;
    await Promise.all(batch.map(async row=>{
      let state;
      try {
        state=await deliver(row.card_id,`${row.title}: ${row.message}`);
      } catch {
        state=row.attempts>=3 ? 'failed' : 'pending';
      }
      await query(`UPDATE campaign_deliveries SET state=$2, lease_until=NULL, ready_at=$3
        WHERE id=$1 AND attempts=$4`,[row.id,state,new Date(now()+retryDelay).toISOString(),row.attempts]);
    }));
    processed+=batch.length;
  } while(now()-started<budget && processed<80);
  return processed;
}