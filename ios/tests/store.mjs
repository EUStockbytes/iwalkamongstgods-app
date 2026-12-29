import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import stores from '../../iwag-production/api/_lib/stores.js';
import handler from '../../iwag-production/api/ios.js';
const owner='11111111-2222-4333-8444-555555555555',other='21111111-2222-4333-8444-555555555555';
const tx={appAccountToken:owner,environment:'Sandbox',bundleId:stores.bundle,productId:stores.bundle+'.monthly',
  originalTransactionId:'100',transactionId:'101',inAppOwnershipType:'PURCHASED',expiresDate:Date.now()+900000};
const renewal={originalTransactionId:'100',environment:'Sandbox',autoRenewStatus:0,gracePeriodExpiresDate:tx.expiresDate+100000};
const snap=(status,extra={})=>stores.snapshot({...tx,...extra},renewal,status,owner,'Sandbox',new Date().toISOString());
test('Unknown products, environment, identity, ownership and missing expiry are rejected',()=>{
  for(const field of [{productId:'anything'},{bundleId:'another'},{environment:'Production'},{appAccountToken:null},
    {appAccountToken:other},{inAppOwnershipType:'FAMILY_SHARED'},{expiresDate:undefined}]) assert.throws(()=>snap(1,field));
  assert.throws(()=>snap(99));
});
test('Cancellation preserves term, grace is bounded, retry, refund and expiry deny access',()=>{
  assert.equal(snap(1).state,'active');
  assert.equal(snap(1).expires_at,new Date(tx.expiresDate).toISOString());
  assert.equal(snap(4).expires_at,new Date(renewal.gracePeriodExpiresDate).toISOString());
  assert.equal(snap(3).state,'retry');
  assert.equal(snap(2).state,'expired');
  assert.equal(snap(5).state,'revoked');
  assert.equal(snap(1,{revocationDate:Date.now()}).state,'revoked');
});
test('Disabled billing and unauthenticated calls fail closed',async()=>{
  delete process.env.IWAG_STORE_ENV;
  const res={status(n){this.code=n;return this},end(){},setHeader(){}};
  await handler({method:'POST',body:{action:'verify'}},res);
  assert.equal(res.code,503);
  process.env.IWAG_STORE_ENV='Sandbox';
  process.env.SUPABASE_URL='https://nqdbnepxzzgagiebvesm.supabase.co';
  assert.throws(stores.environment);
  process.env.SUPABASE_URL='http://localhost:54321';
  process.env.SUPABASE_SERVICE_ROLE_KEY='local-test';
  await handler({method:'POST',headers:{},body:{action:'delete'}},res);
  assert.equal(res.code,401);
});
test('Forged JWS fails before database writes',async()=>{
  const {SignedDataVerifier,Environment}=(await import('node:module')).createRequire(new URL('../../iwag-production/package.json',import.meta.url))('@apple/app-store-server-library');
  const verifier=new SignedDataVerifier([],false,Environment.SANDBOX,stores.bundle);
  let writes=0;
  await assert.rejects(stores.reconcile({rpc(){writes++}},'not.signed.data',owner,{verifier}));
  assert.equal(writes,0);
});
test('Only known private media paths can be signed',()=>{
  assert.equal(handler.wellnessPath({track:'../anything'}),null);
  assert.equal(handler.wellnessPath({day:366}),null);
  assert.equal(handler.wellnessPath({day:365}),'affirmations/batch-11/affirmation-365.m4a');
  assert.equal(handler.wellnessPath({track:'ios-healing-432hz'}),'healing-frequencies/432hz/432hz-01.mp3');
});
test('Postgres migration, idempotency, stale updates, ownership, RLS and cascading deletion',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec("create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.sessions(id uuid, user_id uuid, created_at timestamptz, not_after timestamptz);create table auth.users(id uuid primary key);create table public.profiles(id uuid primary key,plan text);alter table public.profiles enable row level security;");
  await db.exec(readFileSync('../iwag-production/sql/ios-subscriptions.sql','utf8'));
  await db.query('insert into auth.users values ($1),($2)',[owner,other]);
  assert.equal((await db.query("select has_column_privilege('authenticated','public.profiles','plan','update') as allowed")).rows[0].allowed,false);
  await db.query("insert into auth.sessions values ($1,$2,now(),null),($2,$2,now()-interval '10 minutes',null)",[other,owner]);
  const recent=async(user,id)=>(await db.query("select public.recent_ios_session($1,$2) as ok",[user,id])).rows[0].ok;
  assert.equal(await recent(owner,other),true);
  assert.equal(await recent(other,other),false);
  assert.equal(await recent(owner,owner),false);
  const save=row=>db.query('select public.save_store_status($1::jsonb)',[JSON.stringify(row)]);
  const active=snap(1);
  await db.exec('set role service_role');
  await save(active);await save(active);
  await assert.rejects(save({...active,user_id:other}),/ownership conflict/);
  await save({...active,state:'revoked',checked_at:new Date(Date.now()+5000).toISOString()});
  await save(active);
  assert.deepEqual((await db.query('select state from public.store_subscriptions')).rows,[{state:'revoked'}]);
  for(const role of ['anon','authenticated']) {
    await db.exec('reset role; set role '+role);
    await assert.rejects(save(active),/permission denied/);
    await assert.rejects(db.query('select * from public.store_subscriptions'),/permission denied/);
  }
  await db.exec('reset role;delete from auth.users');
  assert.equal((await db.query('select * from public.store_subscriptions')).rows.length,0);
});
