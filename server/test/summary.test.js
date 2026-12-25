import test from 'node:test';
import assert from 'node:assert/strict';
import {highestScoringOver,inningsLeaders,buildInningsHighlights,fallbackSummary} from '../src/summary.js';

const balls=[
 {overNumber:1,totalRuns:4},{overNumber:1,totalRuns:1},{overNumber:1,totalRuns:0},
 {overNumber:2,totalRuns:6},{overNumber:2,totalRuns:6},{overNumber:2,totalRuns:2},
 {overNumber:3,totalRuns:1},{overNumber:3,totalRuns:0},{overNumber:3,totalRuns:1}
];

const state={
 batting:'India',runs:21,wickets:3,legalBalls:18,
 extras:{wides:1,noBalls:0,byes:0,legByes:1},
 battingFigures:{
  'Aarav Sharma':{runs:12,balls:8,fours:1,sixes:1},
  'Rohan Verma':{runs:9,balls:10,fours:1,sixes:0},
  'Ishan Kapoor':{runs:0,balls:0,fours:0,sixes:0}
 },
 bowlingFigures:{
  'Finn Morgan':{balls:12,runs:14,wickets:3,maidens:0},
  'Jack Turner':{balls:6,runs:7,wickets:0,maidens:0}
 }
};

test('the highest-scoring over is computed from the balls',()=>{
 assert.deepEqual(highestScoringOver(balls),{over:2,runs:14});
});

test('a tie for the highest over resolves to the earlier over',()=>{
 const tied=[{overNumber:1,totalRuns:5},{overNumber:2,totalRuns:5}];
 assert.deepEqual(highestScoringOver(tied),{over:1,runs:5});
});

test('leaders come from the figures, not the ball list',()=>{
 const {topScorer,bestBowler}=inningsLeaders(state);
 assert.equal(topScorer.name,'Aarav Sharma');
 assert.equal(topScorer.runs,12);
 assert.equal(bestBowler.name,'Finn Morgan');
 assert.equal(bestBowler.wickets,3);
});

test('a batter who never faced a ball is not the top scorer',()=>{
 const {topScorer}=inningsLeaders(state);
 assert.notEqual(topScorer.name,'Ishan Kapoor');
});

test('exactly three highlights are always returned',()=>{
 assert.equal(buildInningsHighlights(state,balls).length,3);
 const empty=buildInningsHighlights({batting:'A',runs:0,wickets:0,legalBalls:0,battingFigures:{},bowlingFigures:{}},[]);
 assert.equal(empty.length,3,'even an empty innings must yield three');
});

test('the highlights quote the computed figures',()=>{
 const [first,second,third]=buildInningsHighlights(state,balls);
 assert.match(first,/2nd over cost 14 runs/);
 assert.match(second,/Aarav Sharma top-scored with 12 from 8 balls/);
 assert.match(third,/Finn Morgan led the attack with 3 wickets for 14 runs/);
});

test('the fallback summary carries the total and the best over',()=>{
 const text=fallbackSummary(state,balls);
 assert.match(text,/India posted 21\/3 in 3\.0 overs/);
 assert.match(text,/Highest-scoring over: 2 \(14 runs\)/);
});

test('the fallback summary introduces no figure absent from the state',()=>{
 const text=fallbackSummary(state,balls);
 const allowed=new Set(['21','3','3.0','2','14','12','8','1','9','10','0','2nd']);
 for(const token of text.match(/\d+(?:\.\d+)?/g)||[])assert.ok(allowed.has(token),`unexpected figure ${token}`);
});
