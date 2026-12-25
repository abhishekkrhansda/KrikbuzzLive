/** Pure, deterministic cricket reducer. UI never generates or mutates scores. */
export const PLAYERS_A=['Aarav Sharma','Rohan Verma','Ishan Kapoor','Kabir Singh','Dev Patel','Arjun Rao','Vivaan Mehta','Neel Joshi','Reyansh Das','Aditya Nair','Karan Malhotra'];
export const PLAYERS_B=['Ben Carter','Harry Brooks','Liam Walker','Noah Mitchell','Oliver Hayes','Jack Turner','Leo Anderson','Ethan Cooper','Mason Clarke','James Wright','Finn Morgan'];
export const overs=b=>`${Math.floor(b/6)}.${b%6}`;
export const initialState=(batting,bowling,target=null)=>({batting,bowling,playersBatting:[...PLAYERS_A],playersBowling:[...PLAYERS_B],target,runs:0,wickets:0,legalBalls:0,striker:0,nonStriker:1,nextBatter:2,bowler:10,previousBowler:null,battingFigures:Object.fromEntries(PLAYERS_A.map(p=>[p,{runs:0,balls:0,fours:0,sixes:0,out:null}])),bowlingFigures:Object.fromEntries(PLAYERS_B.map(p=>[p,{balls:0,runs:0,wickets:0,maidens:0}])),recent:[],extras:{wides:0,noBalls:0,byes:0,legByes:0},overRuns:0,partnership:{runs:0,balls:0},fallOfWickets:[],completed:false,summary:null});
const swap=s=>{[s.striker,s.nonStriker]=[s.nonStriker,s.striker]};
export function weightedOutcome(random=Math.random){const r=random();if(r<.33)return['dot',0];if(r<.60)return['run',1];if(r<.72)return['run',2];if(r<.755)return['run',3];if(r<.835)return['four',4];if(r<.895)return['six',6];if(r<.935)return['wicket',0];if(r<.956)return['wide',1];if(r<.972)return['noball',1];if(r<.986)return['bye',1];return['legbye',1]}
export function applyBall(state,kind,value=0,random=Math.random){
 if(state.completed)throw Error('Innings already complete');
 if(value===0)value=({four:4,six:6,bye:1,legbye:1})[kind]??0;
 const s=structuredClone(state), strikerName=s.playersBatting[s.striker], bowlerName=s.playersBowling[s.bowler];
 const bat=s.battingFigures[strikerName],bowl=s.bowlingFigures[bowlerName];
 const illegal=kind==='wide'||kind==='noball', extra=kind==='wide'||kind==='noball'||kind==='bye'||kind==='legbye';
 let batsmanRuns=extra?0:value,totalRuns=value+(kind==='wide'||kind==='noball'?1:0),wicket=false,wicketType=null,dismissedPlayer=null;
 if(kind==='wicket'){wicket=true;const types=['caught','bowled','lbw','run out','stumping'];wicketType=types[Math.floor(random()*types.length)];dismissedPlayer=strikerName;totalRuns=0}
 // Wides/no-balls can never be modelled as bowled/caught/LBW/stumping dismissals.
 s.runs+=totalRuns;s.overRuns+=totalRuns;if(kind==='wide')s.extras.wides+=totalRuns;if(kind==='noball')s.extras.noBalls+=totalRuns;if(kind==='bye')s.extras.byes+=totalRuns;if(kind==='legbye')s.extras.legByes+=totalRuns;bat.runs+=batsmanRuns;if(!illegal)bat.balls++;if(batsmanRuns===4)bat.fours++;if(batsmanRuns===6)bat.sixes++;
 bowl.runs+=extra&&(kind==='bye'||kind==='legbye')?0:totalRuns;
 if(wicket){s.wickets++;bat.out=`${wicketType} b ${bowlerName}`;s.fallOfWickets.push({player:strikerName,score:s.runs,over:overs(s.legalBalls)});if(wicketType!=='run out')bowl.wickets++;s.striker=s.nextBatter++;s.partnership={runs:0,balls:0}}
 s.partnership.runs+=totalRuns;if(!illegal)s.partnership.balls++;
 if(!illegal){s.legalBalls++;bowl.balls++;if(value%2===1)swap(s)}
 if(!illegal&&s.legalBalls%6===0){if(s.overRuns===0)bowl.maidens++;swap(s);s.previousBowler=s.bowler;s.bowler=(s.bowler+9)%11;if(s.bowler===s.previousBowler)s.bowler=(s.bowler+1)%11;s.overRuns=0}
 const overNumber=Math.floor(s.legalBalls/6)+(s.legalBalls%6===0&&!illegal?0:1),ballNumber=illegal?s.legalBalls%6+1:s.legalBalls%6||6;
 const label=wicket?'W':kind==='wide'?`${totalRuns}wd`:kind==='noball'?`${totalRuns}nb`:String(totalRuns);
 s.recent=[...s.recent,label].slice(-6);
 const maxBalls=s.format==='ODI'?300:120;
 const targetReached=s.target!==null&&s.runs>=s.target;
 s.completed=s.wickets>=10||s.legalBalls>=maxBalls||targetReached;
 return {state:s,ball:{innings:s.innings,overNumber,ballNumber,batsman:strikerName,bowler:bowlerName,batsmanRuns,extras:totalRuns-batsmanRuns,extraType:extra?kind:null,totalRuns,wicket,wicketType,dismissedPlayer,legalDelivery:!illegal,commentary:commentary({kind,totalRuns,wicket,wicketType,batsman:strikerName,bowler:bowlerName}),timestamp:new Date().toISOString()}};
}
export function commentary({kind,totalRuns,wicket,wicketType,batsman,bowler}){if(wicket)return `WICKET! ${batsman} is ${wicketType}; ${bowler} strikes.`;if(kind==='wide')return 'Wide called. The bowler has to reload.';if(kind==='noball')return 'No-ball! An extra run and another delivery to come.';if(kind==='four')return `FOUR! ${batsman} finds the gap with perfect timing.`;if(kind==='six')return `SIX! ${batsman} launches it into the stands.`;if(totalRuns===0)return `Dot ball. ${bowler} keeps the pressure on.`;return `${batsman} works it away for ${totalRuns} ${totalRuns===1?'run':'runs'}.`}
export function resultFor(first,second,target){if(second.runs>=target)return`${second.batting} won by ${10-second.wickets} wickets`;if(second.runs===target-1)return'Match tied';return`${first.batting} won by ${target-1-second.runs} runs`}
