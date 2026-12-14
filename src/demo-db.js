import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';

export function openDemo(schema,loyaltyColumns) {
  mkdirSync('.demo',{recursive:true});
  const db=new DatabaseSync('.demo/fidelity.sqlite');
  db.function('gen_random_uuid',()=>randomUUID());
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  db.exec(schema.replace(/CREATE SEQUENCE[^;]+;/,'').replaceAll('DEFAULT now()', "DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))"));
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!db.prepare('PRAGMA table_info(movements)').all().some(column=>column.name==='amount_cents')) {
      db.exec('ALTER TABLE movements ADD COLUMN amount_cents bigint CHECK (amount_cents > 0)');
    }
    if (!db.prepare('PRAGMA table_info(cards)').all().some(column=>column.name==='dni_digest')) {
      db.exec('ALTER TABLE cards ADD COLUMN dni_digest text');
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS cards_dni_unique ON cards(dni_digest)');
    for (const [table,columns] of Object.entries(loyaltyColumns)) {
      const existing=db.prepare(`PRAGMA table_info(${table})`).all();
      for (const [column,definition] of Object.entries(columns)) {
        if (!existing.some(field=>field.name===column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  let queue=Promise.resolve();
  function execute(sql, params=[]) {
    if (sql.startsWith('SELECT pg_advisory_xact_lock')) return {rows:[]};
    const stmt=db.prepare(sql.replace(/ FOR UPDATE/g,'')
      .replaceAll("nextval('pass_revision')",'revision + 1')
      .replaceAll("now()+interval '10 minutes'","datetime('now','+10 minutes')")
      .replaceAll('now()',"datetime('now')")
      .replaceAll('strpos(','instr('));
    const bindings=Object.fromEntries(params.map((param,i)=>['$'+(i+1),typeof param==='boolean'?Number(param):param]));
    try {
      if (stmt.columns().length) return {rows:stmt.all(bindings)};
      stmt.run(bindings);
      return {rows:[]};
    } catch (error) {
      if ([1555,2067].includes(error.errcode)) error.code='23505';
      throw error;
    }
  }
  const serialize=work=>{
    const result=queue.then(work);
    queue=result.catch(()=>{});
    return result;
  };
  return {
    query:(sql,params)=>serialize(()=>execute(sql,params)),
    transaction:work=>serialize(async()=>{
      db.exec('BEGIN IMMEDIATE');
      try {
        const result=await work({query:execute});
        db.exec('COMMIT');
        return result;
      } catch(error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }),
  };
}