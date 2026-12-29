const {createClient}=require('@supabase/supabase-js');
const Stripe=require('stripe');
const {apple,reconcile,environment,bundle}=require('./_lib/stores');
const {verifiedEntitlement}=require('./_lib/nature-entitlement');

function wellnessPath({track,day}) {
  const hz=/^ios-healing-(432|528|639)hz$/.exec(track)?.[1];
  if(hz) return 'healing-frequencies/'+hz+'hz/'+hz+'hz-01.mp3';
  if(!Number.isInteger(day) || day<8 || day>365) return null;
  const number=String(day).padStart(3,'0');
  return 'affirmations/batch-'+String(Math.min(11,Math.ceil(day/30))).padStart(2,'0')+'/'+
    (day<=30?'affirmation-day-'+number+'.mp3':'affirmation-'+number+'.m4a');
}

async function revokeApple(identity,code) {
  const {createRemoteJWKSet,jwtVerify,SignJWT,importPKCS8}=await import('jose');
  const issuer='https://appleid.apple.com';
  const key=await importPKCS8(process.env.APPLE_LOGIN_KEY.replace(/\\n/g,'\n'),'ES256');
  const secret=await new SignJWT({}).setProtectedHeader({alg:'ES256',kid:process.env.APPLE_LOGIN_KEY_ID})
    .setIssuer(process.env.APPLE_TEAM_ID).setSubject(bundle).setAudience(issuer)
    .setIssuedAt().setExpirationTime('5m').sign(key);
  async function post(path,values) {
    const response=await fetch(issuer+'/auth/'+path,{method:'POST',
      body:new URLSearchParams({client_id:bundle,client_secret:secret,...values})});
    if(!response.ok) throw Error('Apple identity check failed');
    return response;
  }
  if(!code) throw Error('Fresh Apple sign-in required');
  const tokens=await (await post('token',{code,grant_type:'authorization_code'})).json();
  const keys=createRemoteJWKSet(new URL(issuer+'/auth/keys'));
  const {payload}=await jwtVerify(tokens.id_token,keys,{issuer,audience:bundle,algorithms:['RS256']});
  if(!tokens.refresh_token || !payload.sub || payload.sub!==identity.identity_data?.sub) throw Error('Identity mismatch');
  await post('revoke',{token:tokens.refresh_token,token_type_hint:'refresh_token'});
}

module.exports=async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  if(req.method!=='POST') return res.status(405).end();
  if(!process.env.IWAG_STORE_ENV) return res.status(503).end();
  const body=req.body??{};
  try {
    const env=environment();
    const db=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,
      {auth:{persistSession:false,autoRefreshToken:false}});
    if(body.signedPayload) {
      const service=apple();
      const notice=await service.verifier.verifyAndDecodeNotification(body.signedPayload);
      if(notice.notificationType==='TEST') return res.status(200).end();
      if(notice.data?.signedTransactionInfo) await reconcile(db,notice.data.signedTransactionInfo,null,service);
      return res.status(200).end();
    }
    const token=/^Bearer (\S+)$/.exec(req.headers.authorization??'')?.[1];
    if(!token) return res.status(401).end();
    const {data,error}=await db.auth.getUser(token);
    const user=data?.user;
    if(error || !user) return res.status(401).end();
    if(body.action==='delete') {
      if(process.env.IWAG_DELETE_ENABLED!=='true') return res.status(503).end();
      const age=Date.now()-Date.parse(user.last_sign_in_at);
      if(body.confirm!==user.id || !(age>=0 && age<300000)) return res.status(403).end();
      // getUser(token) has already authenticated this exact token.
      const login=JSON.parse(Buffer.from(token.split('.')[1],'base64url')).session_id;
      if(!login) return res.status(403).end();
      const recent=await db.rpc('recent_ios_session',{subject_id:user.id,login_id:login});
      if(recent.error || recent.data!==true) return res.status(403).end();
      const identity=user.identities?.find(i=>i.provider==='apple');
      if(identity) await revokeApple(identity,body.appleCode);
      const logout=await db.auth.admin.signOut(token,'global');
      if(logout.error) throw Error('Revocation failed');
      const removal=await db.auth.admin.deleteUser(user.id);
      if(removal.error) throw Error('Deletion failed');
      return res.json({deleted:true});
    }
    if(body.action==='verify') {
      const transaction=await reconcile(db,body.signedTransaction,user.id);
      return res.json({transaction});
    }
    const access=await verifiedEntitlement({supabase:db,user,requireStore:body.action==='status',stripe:new Stripe(process.env.STRIPE_SECRET_KEY),
      priceIds:{monthly:process.env.STRIPE_MONTHLY_PRICE_ID,annual:process.env.STRIPE_ANNUAL_PRICE_ID}});
    if(body.action==='status') {
      apple();
      return res.json({canPurchase:!access && process.env.IWAG_PURCHASES===env});
    }
    if(!access) return res.status(403).end();
    const path=wellnessPath(body);
    if(body.action!=='healing' || !path) return res.status(400).end();
    const ttl=Math.min(900,(access.periodEnd||Infinity)-Math.floor(Date.now()/1000));
    if(ttl<=0) return res.status(403).end();
    const signed=await db.storage.from('iwag-wellness-private').createSignedUrl(path,ttl);
    if(!signed.data?.signedUrl) throw Error('Media unavailable');
    return res.json({playbackUrl:signed.data.signedUrl});
  } catch { return res.status(503).json({error:'Verification unavailable.'}) }
};
module.exports.wellnessPath=wellnessPath;
