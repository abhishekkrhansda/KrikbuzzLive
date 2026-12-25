/**
 * Optional AI layer.
 *
 * Every function here is written so that no AI failure can ever reach the user
 * as an error, and so that a verified answer never depends on a model being
 * available. The local paths are the floor.
 */

const DEFAULT_MODEL='llama-3.3-70b-versatile';
const TIMEOUT_MS=8000;

export async function aiText(prompt,fallbackText){
 if(!process.env.AI_API_KEY)return fallbackText;
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),TIMEOUT_MS);
 try{
  const base=(process.env.AI_BASE_URL||'https://api.openrouter.ai/api/v1').replace(/\/$/,'');
  const response=await fetch(`${base}/chat/completions`,{
   method:'POST',
   signal:controller.signal,
   headers:{Authorization:`Bearer ${process.env.AI_API_KEY}`,'Content-Type':'application/json'},
   body:JSON.stringify({
    model:process.env.AI_MODEL||DEFAULT_MODEL,
    messages:[
     {role:'system',content:'Use only the supplied verified cricket facts. Never invent statistics. If the facts are insufficient, say so plainly.'},
     {role:'user',content:prompt}
    ],
    max_tokens:180
   })
  });

  // A rate limit or any other failure often returns plain text, not JSON, so the
  // body is read once as text and only then parsed. Calling response.json()
  // directly made a "Too many requests" body throw a JSON parse error, which
  // surfaced to the user as an unreadable message instead of the fallback.
  const raw=await response.text();
  if(!response.ok){
   console.warn(`AI request failed (${response.status}): ${raw.slice(0,120)}`);
   return fallbackText;
  }
  let parsed;
  try{parsed=JSON.parse(raw)}
  catch{console.warn('AI returned a non-JSON body:',raw.slice(0,120));return fallbackText}
  const text=parsed?.choices?.[0]?.message?.content;
  return typeof text==='string'&&text.trim()?text.trim():fallbackText;
 }catch(error){
  console.warn('AI request errored:',error.message);
  return fallbackText;
 }finally{
  clearTimeout(timer);
 }
}

/**
 * Answer from stored figures only. Returns null when the question is outside the
 * supported shapes — the caller then decides whether to ask a model at all.
 */
export function verifiedAnswer(question,state){
 const q=String(question||'').toLowerCase();
 const figures=Object.entries(state.battingFigures||{});
 const bowlers=Object.entries(state.bowlingFigures||{});
 const crr=((state.runs||0)/(((state.legalBalls||0)/6)||1)).toFixed(2);

 if(q.includes('top scorer')){
  const [name,f]=figures.sort((a,b)=>b[1].runs-a[1].runs)[0]||[];
  return name?`${name} is the top scorer with ${f.runs} runs from ${f.balls} balls.`:'No runs have been scored yet.';
 }
 if(q.includes('current batsman')||q.includes('striker')||q.includes('batting')){
  const f=state.battingFigures?.[state.striker];
  return f?`${state.striker} has ${f.runs} runs from ${f.balls} balls.`:'No batter is at the crease.';
 }
 if(q.includes('run rate'))return`The current run rate is ${crr}.`;
 if(q.includes('wickets'))return`${state.wickets} wickets have fallen in this innings.`;
 if(q.includes('target'))return state.target?`The target is ${state.target}. ${Math.max(0,state.target-state.runs)} runs are required.`:'There is no target in the first innings.';
 if(q.includes('required')||q.includes('need'))return state.target?`${Math.max(0,state.target-state.runs)} runs are required.`:'There is no chase target yet.';
 if(q.includes('most wickets')||q.includes('best bowler')){
  const [name,f]=bowlers.sort((a,b)=>b[1].wickets-a[1].wickets)[0]||[];
  return name?`${name} has taken the most wickets, with ${f.wickets}.`:'No wickets have fallen yet.';
 }
 if(q.includes('partnership'))return`The current partnership is ${state.partnership.runs} runs from ${state.partnership.balls} legal balls.`;
 if(q.includes('previous over')||q.includes('last over'))return'The most recent completed over is summarised in the commentary tab, which holds every delivery.';
 return null;
}
