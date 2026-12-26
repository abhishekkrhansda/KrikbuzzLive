/**
 * Web Push for wickets.
 *
 * Sending is best-effort and never blocks the delivery path: a push failure
 * must not stop a ball reaching fans. Requires the `web-push` package and a
 * VAPID keypair; without both, every function here is a no-op.
 *
 * Browsers only allow Web Push in a secure context: https, or localhost. A LAN
 * address such as 192.168.x.x is rejected by the browser, not by this code.
 */
import {query} from './db.js';

let webpush=null;
const configured=()=>Boolean(process.env.VAPID_PUBLIC_KEY&&process.env.VAPID_PRIVATE_KEY);

/**
 * Resolve the web-push client across CommonJS interop shapes.
 *
 * On Node 20 the usable object is the namespace itself, not `.default` — and
 * taking only `.default` returned undefined, which made every send silently do
 * nothing while reporting success. All three shapes are tried, and a missing
 * package now says so instead of failing quietly.
 */
async function loadWebPush(){
 try{
  const mod=await import('web-push');
  const candidates=[mod?.default?.default,mod?.default,mod];
  for(const candidate of candidates){
   if(candidate&&typeof candidate.sendNotification==='function')return candidate;
  }
  console.error('web-push loaded but exposes no sendNotification; is the package installed?');
 }catch(error){
  console.error('web-push could not be imported:',error.message);
 }
 return null;
}

async function client(){
 if(!configured())return null;
 if(!webpush){
  webpush=await loadWebPush();
  if(!webpush)return null;
  webpush.setVapidDetails(
   process.env.VAPID_SUBJECT||'mailto:ops@krikbuzz.example',
   process.env.VAPID_PUBLIC_KEY,
   process.env.VAPID_PRIVATE_KEY
  );
 }
 return webpush;
}

export const pushEnabled=()=>configured();

/** The key the browser needs to subscribe. Safe to expose; it is public. */
export const vapidPublicKey=()=>process.env.VAPID_PUBLIC_KEY||null;

export async function saveSubscription(userId,{endpoint,p256dh,auth,matchId=null}){
 await query(`INSERT INTO push_subscriptions(user_id,match_id,endpoint,p256dh,auth)
  VALUES($1,$2,$3,$4,$5)
  ON CONFLICT(endpoint) DO UPDATE SET user_id=$1,match_id=$2,p256dh=$4,auth=$5,failures=0`,[userId,matchId,endpoint,p256dh,auth]);
}

export async function removeSubscription(endpoint){
 await query('DELETE FROM push_subscriptions WHERE endpoint=$1',[endpoint]);
}

/**
 * Notify subscribers that a wicket fell.
 *
 * A subscription pinned to this match is selected, along with every
 * match-agnostic one — the demo creates a fresh match about ten seconds after
 * each one completes, so a match-pinned subscription would otherwise be
 * orphaned within minutes and the send would silently find nobody.
 *
 * Rows the push service reports as gone (404/410) are deleted; any other error
 * counts a failure and keeps the row, so a transient outage does not
 * unsubscribe a fan.
 */
export async function notifyWicket(matchId,ball){
 const send=await client();
 if(!send)return {sent:0,skipped:'push not configured'};

 const {rows}=await query('SELECT id,endpoint,p256dh,auth FROM push_subscriptions WHERE match_id=$1 OR match_id IS NULL ORDER BY match_id NULLS FIRST',[matchId]);
 if(!rows.length)return {sent:0,skipped:'no subscribers'};

 const payload=JSON.stringify({
  title:'Wicket!',
  body:ball.commentary||`A wicket falls in the ${ball.overNumber}.${ball.ballNumber} over.`,
  url:`/match/${matchId}`,
  matchId,
  seq:ball.seq
 });

 let sent=0;
 for(const row of rows){
  try{
   await send.sendNotification({endpoint:row.endpoint,keys:{p256dh:row.p256dh,auth:row.auth}},payload);
   sent++;
   await query('UPDATE push_subscriptions SET last_success_at=now(),failures=0 WHERE id=$1',[row.id]);
  }catch(error){
   const status=error?.statusCode;
   if(status===404||status===410){
    await query('DELETE FROM push_subscriptions WHERE id=$1',[row.id]);
   }else{
    await query('UPDATE push_subscriptions SET failures=failures+1 WHERE id=$1',[row.id]);
    console.warn(`Push failed (${status||'no status'}): ${error.message}`);
   }
  }
 }
 if(sent)console.log(`Wicket push sent to ${sent}/${rows.length} subscriber(s)`);
 return {sent,total:rows.length};
}
