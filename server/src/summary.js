/**
 * Innings summary facts.
 *
 * Every figure here is computed from stored deliveries, so the model can be
 * asked to phrase them and can never introduce a number of its own. The three
 * highlights are fixed in count: the caller always gets exactly three, whatever
 * the model returns.
 */

/** Highest-scoring over, from the balls themselves. */
export function highestScoringOver(balls){
 const byOver=new Map();
 for(const b of balls){
  const over=b?.overNumber;
  if(!Number.isFinite(over))continue;
  byOver.set(over,(byOver.get(over)||0)+(b.totalRuns||0));
 }
 const ranked=[...byOver.entries()].sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
 return ranked.length?{over:ranked[0][0],runs:ranked[0][1]}:null;
}

/** Top scorer and best bowler, from the innings figures. */
export function inningsLeaders(state){
 const batters=Object.entries(state.battingFigures||{})
  .filter(([,f])=>f.balls>0||f.runs>0)
  .sort((a,b)=>b[1].runs-a[1].runs);
 const bowlers=Object.entries(state.bowlingFigures||{})
  .filter(([,f])=>f.balls>0)
  .sort((a,b)=>b[1].wickets-a[1].wickets||a[1].runs-b[1].runs);
 return {
  topScorer:batters.length?{name:batters[0][0],...batters[0][1]}:null,
  bestBowler:bowlers.length?{name:bowlers[0][0],...bowlers[0][1]}:null
 };
}

/**
 * Exactly three highlights, derived from the deliveries. This is the local
 * floor: if the model is unavailable or returns nonsense, these paragraphs are
 * the summary, and they contain no invented figure.
 */
export function buildInningsHighlights(state,balls){
 const over=highestScoringOver(balls);
 const {topScorer,bestBowler}=inningsLeaders(state);
 const highlights=[];
 if(over)highlights.push(`The ${over.over}${ordinal(over.over)} over cost ${over.runs} runs, the most of the innings.`);
 if(topScorer)highlights.push(`${topScorer.name} top-scored with ${topScorer.runs} from ${topScorer.balls} balls, including ${topScorer.fours} fours and ${topScorer.sixes} sixes.`);
 if(bestBowler)highlights.push(`${bestBowler.name} led the attack with ${bestBowler.wickets} wicket${bestBowler.wickets===1?'':'s'} for ${bestBowler.runs} runs from ${Math.floor(bestBowler.balls/6)}.${bestBowler.balls%6} overs.`);
 while(highlights.length<3)highlights.push(shortHighlight(state,highlights.length));
 return highlights.slice(0,3);
}

function shortHighlight(state,n){
 const total=`${state.batting} finished on ${state.runs}/${state.wickets} in ${Math.floor((state.legalBalls||0)/6)}.${(state.legalBalls||0)%6} overs.`;
 const extras=state.extras?`Extras contributed ${(state.extras.wides||0)+(state.extras.noBalls||0)+(state.extras.byes||0)+(state.extras.legByes||0)} runs.`:'`${state.wickets} wicket${state.wickets===1?'':'s'} fell.`;
 const wickets=`${state.wickets} wicket${state.wickets===1?'':'s'} fell.`;
 return [total,extras,wickets][n]||total;
}

function ordinal(n){const s=['th','st','nd','rd'],v=n%100;return s[(v-20)%10]||s[v]||s[0]}

/** The deterministic summary used when no model is available. */
export function fallbackSummary(state,balls){
 const over=highestScoringOver(balls);
 const head=`${state.batting} posted ${state.runs}/${state.wickets} in ${Math.floor((state.legalBalls||0)/6)}.${(state.legalBalls||0)%6} overs.`;
 const best=over?` Highest-scoring over: ${over.over} (${over.runs} runs).`:'  ';
 return head+best+' '+buildInningsHighlights(state,balls).join(' ');
}
