const bundle = 'com.iwalkamongstgods.app';
const products = new Map([[bundle+'.monthly','divine'],[bundle+'.annual','annual']]);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function environment() {
  const name=process.env.IWAG_STORE_ENV;
  if(!['Sandbox','Production'].includes(name) ||
     (name==='Sandbox' && (process.env.VERCEL_ENV==='production' ||
      process.env.SUPABASE_URL?.includes('nqdbnepxzzgagiebvesm')))) throw Error('Invalid store environment');
  return name;
}

function apple() {
  const {SignedDataVerifier,AppStoreServerAPIClient}=require('@apple/app-store-server-library');
  const env=environment();
  const roots=JSON.parse(process.env.APPLE_ROOTS_DER_BASE64).map(value=>Buffer.from(value,'base64'));
  const appId=Number(process.env.APPLE_APP_ID);
  if(!roots.length || !Number.isSafeInteger(appId) || appId<=0) throw Error('Invalid Apple configuration');
  return {
    verifier:new SignedDataVerifier(roots,true,env,bundle,appId),
    api:new AppStoreServerAPIClient(process.env.APPLE_IAP_KEY.replace(/\\n/g,'\n'),process.env.APPLE_IAP_KEY_ID,process.env.APPLE_ISSUER_ID,bundle,env)
  };
}

function check(tx,owner,env) {
  if(!uuid.test(owner) || tx.appAccountToken?.toLowerCase()!==owner ||
    tx.bundleId!==bundle || tx.environment!==env || !products.has(tx.productId) ||
    !/^\d+$/.test(tx.originalTransactionId) || !/^\d+$/.test(tx.transactionId) ||
    tx.inAppOwnershipType!=='PURCHASED' || !Number.isSafeInteger(tx.expiresDate)) throw Error('Invalid purchase');
}

function snapshot(tx,renewal,status,owner,env,checked) {
  check(tx,owner,env);
  if(renewal.originalTransactionId!==tx.originalTransactionId || renewal.environment!==env) throw Error('Mismatched renewal');
  let state=[null,'active','expired','retry','grace','revoked'][status];
  if(!state) throw Error('Unknown subscription state');
  if(tx.revocationDate || tx.isUpgraded) state='revoked';
  const expiry=state==='grace'?renewal.gracePeriodExpiresDate:tx.expiresDate;
  if(!Number.isSafeInteger(expiry)) throw Error('Missing expiry');
  return {channel:'apple',environment:env,original_id:tx.originalTransactionId,user_id:owner,
    transaction_id:tx.transactionId,product:tx.productId,plan:products.get(tx.productId),state,
    expires_at:new Date(expiry).toISOString(),checked_at:checked};
}

async function reconcile(db,signed,owner,service=apple()) {
  const {api,verifier}=service;
  const env=environment();
  const input=await verifier.verifyAndDecodeTransaction(signed);
  const user=owner ?? input.appAccountToken?.toLowerCase();
  check(input,user,env);
  const checked=new Date().toISOString();
  const current=await api.getAllSubscriptionStatuses(input.originalTransactionId);
  const line=current.data?.flatMap(group=>group.lastTransactions??[])
    .find(v=>v.originalTransactionId===input.originalTransactionId);
  if(!line?.signedTransactionInfo || !line.signedRenewalInfo) throw Error('Missing status');
  const tx=await verifier.verifyAndDecodeTransaction(line.signedTransactionInfo);
  const renewal=await verifier.verifyAndDecodeRenewalInfo(line.signedRenewalInfo);
  if(tx.originalTransactionId!==input.originalTransactionId) throw Error('Wrong lineage');
  const row=snapshot(tx,renewal,line.status,user,env,checked);
  const {error}=await db.rpc('save_store_status',{snapshot:row});
  if(error) throw Error('Store status not saved');
  return input.transactionId;
}

async function lookup(db,user) {
  if(!process.env.IWAG_STORE_ENV) return null;
  const {data,error}=await db.from('store_subscriptions').select('plan,state,expires_at,channel')
    .eq('user_id',user).eq('environment',environment()).in('state',['active','grace'])
    .gt('expires_at',new Date().toISOString()).order('expires_at',{ascending:false}).limit(1);
  if(error) throw Error('Store lookup failed');
  const row=data?.[0];
  return row?{plan:row.plan,periodEnd:Math.floor(Date.parse(row.expires_at)/1000),channel:row.channel}:null;
}
module.exports={apple,check,snapshot,reconcile,lookup,environment,bundle};
