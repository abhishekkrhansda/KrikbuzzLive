import {pool,query,transaction} from './db.js';
import {applyBall,initialState,resultFor,weightedOutcome,PLAYERS_A,PLAYERS_B} from './cricket.js';
import {broadcast} from './realtime.js';
import {bucketForRuns,predictionPoints} from './predictions.js';
import {aiText} from './ai.js';

let timer,ticking=false;

/** Create the demo match if no live demo exists yet. */
export async function ensureDemo(){
 const {rows}=await query("SELECT id FROM matches WHERE title='Krikbuzz Demo Championship' AND status='live' LIMIT 1");
 if(rows.length)return rows[0].id;
 // format is NOT NULL on matches, so it must be supplied here.
 const {rows:m}=await query("INSERT INTO matches(title,team_a,team_b,venue,format) VALUES('Krikbuzz Demo Championship','India Legends','Australia Legends','Krikbuzz Arena','T20') RETURNING id");
 const state={...initialState('India Legends','Australia Legends'),innings:1,format:'T20'};
 await query('INSERT INTO innings(match_id,number,state) VALUES($1,1,$2)',[m[0].id,JSON.stringify(state)]);
 return m[0].id;
}

/** Generate exactly one delivery for a match, inside a single transaction. */
export async function tick(matchId){
 return transaction(async c=>{
  const {rows:mr}=await c.query('SELECT * FROM matches WHERE id=$1 FOR UPDATE',[matchId]);
  const m=mr[0];
  if(!m||m.simulator!=='running'||m.status!=='live')return null;

  const {rows:ir}=await c.query('SELECT * FROM innings WHERE match_id=$1 AND number=$2 FOR UPDATE',[matchId,m.current_innings]);
  const inn=ir[0];
  if(!inn||inn.state.completed)throw Error('Active innings is invalid');

  const [kind,value]=weightedOutcome();
  const {state,ball}=applyBall({...inn.state,format:m.format,innings:m.current_innings},kind,value);
  const seq=m.last_seq+1;
  const data={...ball,matchId,seq};

  // Persist the delivery before broadcasting it.
  await c.query('INSERT INTO balls(match_id,seq,innings,data) VALUES($1,$2,$3,$4)',[matchId,seq,m.current_innings,JSON.stringify(data)]);
  await c.query('INSERT INTO match_events(match_id,seq,type,data) VALUES($1,$2,$3,$4)',[matchId,seq,'ball',JSON.stringify(data)]);
  await settleOver(c,m,inn.state,state);

  let finished=false;
  if(state.completed){
   state.summary=makeSummary(state);
   await c.query("UPDATE innings SET state=$1,status='complete',completed_at=now() WHERE id=$2",[JSON.stringify(state),inn.id]);

   if(m.current_innings===1){
    // Start innings two with the sides swapped and the target set.
    const next={...initialState(m.team_b,m.team_a,state.runs+1),innings:2,format:m.format};
    next.playersBatting=[...PLAYERS_B];
    next.playersBowling=[...PLAYERS_A];
    next.battingFigures=Object.fromEntries(PLAYERS_B.map(p=>[p,{runs:0,balls:0,fours:0,sixes:0,out:null}]));
    next.bowlingFigures=Object.fromEntries(PLAYERS_A.map(p=>[p,{balls:0,runs:0,wickets:0,maidens:0}]));
    await c.query('INSERT INTO innings(match_id,number,state) VALUES($1,2,$2)',[matchId,JSON.stringify(next)]);
    await c.query('UPDATE matches SET current_innings=2,target=$1,last_seq=$2 WHERE id=$3',[state.runs+1,seq,matchId]);
   }else{
    const {rows:first}=await c.query('SELECT state FROM innings WHERE match_id=$1 AND number=1',[matchId]);
    const result=resultFor(first[0].state,state,m.target);
    await c.query("UPDATE matches SET status='complete',simulator='stopped',result=$1,last_seq=$2,completed_at=now() WHERE id=$3",[result,seq,matchId]);
    finished=true;
   }
  }else{
   await c.query('UPDATE matches SET last_seq=$1 WHERE id=$2',[seq,matchId]);
  }

  if(!state.completed||m.current_innings===2){
   await c.query('UPDATE innings SET state=$1 WHERE id=$2 AND $3=false',[JSON.stringify(state),inn.id,state.completed]);
  }

  return {data,state,finished,inningsCompleted:state.completed,inningsNumber:m.current_innings};
 }).then(async r=>{
  if(!r)return r;
  // AI enrichment is not awaited, so it can never delay the live scoreboard.
  if(r.inningsCompleted)void enrichSummary(matchId,r.inningsNumber);
  broadcast(matchId,'ball',r.data);
  void enrichCommentary(matchId,r.data);
  broadcast(matchId,'state',{innings:r.state.innings,...publicState(r.state)});
  if(r.finished){
   broadcast(matchId,'complete',{});
   await createNextDemo();
  }
  return r;
 });
}

/** Settle predictions and announce the leaderboard once an over completes. */
async function settleOver(c,m,oldState,s){
 if(s.legalBalls%6!==0||s.legalBalls===oldState.legalBalls)return;
 const over=Math.floor((s.legalBalls-1)/6);
 const {rows:balls}=await c.query('SELECT data FROM balls WHERE match_id=$1 AND innings=$2',[m.id,m.current_innings]);
 const runs=balls.filter(b=>b.data.overNumber===over+1).reduce((a,b)=>a+b.data.totalRuns,0);
 await c.query("UPDATE predictions SET actual_runs=$1,points=CASE WHEN bucket=$2 THEN 10 WHEN abs(bucket-$2)=1 THEN 3 ELSE 0 END WHERE match_id=$3 AND innings=$4 AND over_number=$5 AND points IS NULL",[runs,bucketForRuns(runs),m.id,m.current_innings,over+1]);
 broadcast(m.id,'leaderboard',{});
}

export function publicState(s){
 return {
  batting:s.batting,
  bowling:s.bowling,
  runs:s.runs,
  wickets:s.wickets,
  overs:`${Math.floor(s.legalBalls/6)}.${s.legalBalls%6}`,
  legalBalls:s.legalBalls,
  striker:s.playersBatting[s.striker],
  nonStriker:s.playersBatting[s.nonStriker],
  bowler:s.playersBowling[s.bowler],
  recent:s.recent,
  extras:s.extras,
  battingFigures:s.battingFigures,
  bowlingFigures:s.bowlingFigures,
  target:s.target,
  partnership:s.partnership,
  fallOfWickets:s.fallOfWickets,
  summary:s.summary
 };
}

function makeSummary(s){
 const bat=Object.entries(s.battingFigures).sort((a,b)=>b[1].runs-a[1].runs)[0];
 const bowl=Object.entries(s.bowlingFigures).sort((a,b)=>b[1].wickets-a[1].wickets)[0];
 return `${s.batting} posted ${s.runs}/${s.wickets} in ${Math.floor(s.legalBalls/6)}.${s.legalBalls%6} overs. Top scorer: ${bat[0]} (${bat[1].runs}). Best bowler: ${bowl[0]} (${bowl[1].wickets} wickets).`;
}

async function createNextDemo(){
 await new Promise(r=>setTimeout(r,10000));
 await ensureDemo();
}

export async function control(id,action){
 const simulator={start:'running',pause:'paused',resume:'running'}[action];
 if(!simulator)throw Error('Invalid action');
 await query('UPDATE matches SET simulator=$1 WHERE id=$2',[simulator,id]);
}

/** Optional AI commentary, written back after the ball is already on screen. */
async function enrichCommentary(matchId,ball){
 try{
  const text=await aiText(`Write one concise, vivid cricket commentary sentence using only these verified delivery facts: ${JSON.stringify(ball)}`,ball.commentary);
  if(text===ball.commentary)return;
  await query("UPDATE balls SET data=jsonb_set(data,'{commentary}',to_jsonb($3::text)) WHERE match_id=$1 AND seq=$2",[matchId,ball.seq,text]);
  await query("UPDATE match_events SET data=jsonb_set(data,'{commentary}',to_jsonb($3::text)) WHERE match_id=$1 AND seq=$2 AND type='ball'",[matchId,ball.seq,text]);
  broadcast(matchId,'commentary',{seq:ball.seq,commentary:text});
 }catch(e){
  console.error('Async commentary failed',e);
 }
}

/** Optional AI innings summary, generated after the innings has already closed. */
async function enrichSummary(matchId,innings){
 try{
  const {rows:ir}=await query('SELECT state FROM innings WHERE match_id=$1 AND number=$2',[matchId,innings]);
  if(!ir[0])return;
  const {rows:br}=await query('SELECT data FROM balls WHERE match_id=$1 AND innings=$2 ORDER BY seq',[matchId,innings]);
  const byOver={};
  for(const b of br)byOver[b.data.overNumber]=(byOver[b.data.overNumber]||0)+b.data.totalRuns;
  const highest=Object.entries(byOver).sort((a,b)=>b[1]-a[1])[0];
  const facts={summary:ir[0].state.summary,highestScoringOver:highest?{over:highest[0],runs:highest[1]}:null,wickets:ir[0].state.fallOfWickets};
  const text=await aiText(`Summarize this completed innings with three highlights and an overall assessment, using only: ${JSON.stringify(facts)}`,`${facts.summary} Highest-scoring over: ${highest?`${highest[0]} (${highest[1]} runs)`:'not available'}.`);
  await query("UPDATE innings SET state=jsonb_set(state,'{summary}',to_jsonb($3::text)) WHERE match_id=$1 AND number=$2",[matchId,innings,text]);
  broadcast(matchId,'summary',{innings,summary:text});
 }catch(e){
  console.error('Async summary failed',e);
 }
}

/**
 * Start the delivery scheduler.
 * A PostgreSQL advisory lock guarantees only one worker generates balls,
 * even if several backend instances start at once.
 */
export async function startSimulator(){
 const lock=await pool.connect();
 try{
  const {rows}=await lock.query('SELECT pg_try_advisory_lock(782347) AS locked');
  if(!rows[0].locked){
   lock.release();
   console.log('Simulator already running elsewhere; this worker stands down');
   return;
  }
  await ensureDemo();
  timer=setInterval(async()=>{
   if(ticking)return;
   ticking=true;
   try{
    const {rows}=await lock.query("SELECT id FROM matches WHERE simulator='running' AND status='live'");
    for(const m of rows)await tick(m.id);
   }catch(e){
    console.error('Simulator tick failed',e);
    await query("INSERT INTO simulator_logs(level,message) VALUES('error',$1)",[e.message]).catch(()=>{});
   }finally{
    ticking=false;
   }
  },Number(process.env.DEMO_INTERVAL_MS)||3000);
  console.log('Simulator worker acquired database lock');
 }catch(e){
  lock.release();
  throw e;
 }
}
