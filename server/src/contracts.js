/** Request/response compatibility helpers shared by HTTP, WebSocket and tests. */
export function normalizeBucket(value){
 if(Number.isInteger(value)&&value>=0&&value<=2)return value;
 if(typeof value!=='string')return value;
 const key=value.trim().toLowerCase().replace(/[–—]/g,'-').replace(/\s+/g,'');
 if(key==='0'||key==='0-5')return 0;
 if(key==='1'||key==='6-10')return 1;
 if(key==='2'||key==='11+')return 2;
 return value;
}
export function normalizePredictionBody(body={}){
 return {innings:body.innings,overNumber:body.over??body.overNumber,bucket:normalizeBucket(body.bucket)};
}
export function normalizeChatBody(body={}){return{body:body.text??body.body}}
export function ballMessage(matchId,data){
 const ball={...data,matchId,seq:data.seq};
 return {...ball,type:'ball',matchId,seq:data.seq,data:ball};
}
export function chatMessage(row){return{...row,text:row.body}}
