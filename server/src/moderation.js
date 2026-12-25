/**
 * Chat moderation.
 *
 * Two layers: a local filter that always runs, and an optional LLM
 * classification when AI_API_KEY is configured. The local layer is the floor —
 * a message is never approved merely because the AI is unavailable.
 */

// Stored in collapsed form, matching normalize()'s output. A match is
// substring-based, so ordinary words must not trip the list.
const TERMS=[
 'fuc','shit','bitch','bastard','cunt','slut','whore','wanker','prick',
 'dickhed','ashole','arcehole','moron','idiot','retard','niger','niga',
 'fagot','paki','chink','spastic','kilyourself','kys','dieslowly','hangyourself'
];

const LEET={'0':'o','1':'i','3':'e','4':'a','5':'s','7':'t','@':'a','$':'s','!':'i','|':'i','+':'t'};

/**
 * Reduce text to a comparable form: strip zero-width characters, undo common
 * leet substitutions, drop everything that is not a letter, then collapse runs
 * of the same letter. Collapsing is what defeats stretched spellings such as
 * "fuuuck", which a plain term list would miss.
 */
export function normalize(text){
 const mapped=[...String(text||'')
  .replace(/[\u200B-\u200D\uFEFF]/g,'')
  .toLowerCase()]
  .map(ch=>LEET[ch]??ch)
  .join('')
  .replace(/[^a-z]/g,'');
 return mapped.replace(/(.)\1+/g,'$1');
}

/** Cheap local decision. Returns an object, never throws. */
export function localScreen(text){
 const raw=String(text||'');
 if(!raw.trim())return{allowed:false,reason:'Message is empty'};
 if(raw.length>300)return{allowed:false,reason:'Message is too long'};
 if(/(https?:\/\/|www\.)\S+/i.test(raw))return{allowed:false,reason:'Links are not allowed in match chat'};
 if(/\b\d{10}\b/.test(raw))return{allowed:false,reason:'Phone numbers are not allowed in match chat'};
 const compact=normalize(raw);
 for(const term of TERMS){
  if(compact.includes(term))return{allowed:false,reason:'Message rejected by community moderation'};
 }
 return{allowed:true,reason:null};
}

/**
 * Ask the LLM whether a message is abusive. Any failure — no key, timeout,
 * malformed output — returns null so the caller keeps the local decision
 * rather than letting an outage open the gates.
 */
export async function aiScreen(text,aiText){
 // The AI layer runs whenever a caller supplies one. aiText() itself returns
 // its fallback when no key is configured, so the guard belongs there.
 if(typeof aiText!=='function')return null;
 try{
  const verdict=await aiText(
   `Classify this cricket fan chat message. Reply with exactly one word, ALLOW or BLOCK. Block only genuine abuse, harassment, hate speech or spam. Message: ${JSON.stringify(text)}`,
   null
  );
  if(!verdict)return null;
  const word=String(verdict).trim().toUpperCase();
  if(word.includes('BLOCK'))return{allowed:false,reason:'Message rejected by community moderation'};
  if(word.includes('ALLOW'))return{allowed:true,reason:null};
  return null;
 }catch{return null}
}

/** Full decision: local filter first, then optional AI, with local as the floor. */
export async function screenMessage(text,aiText){
 const local=localScreen(text);
 if(!local.allowed)return{...local,source:'local'};
 const ai=await aiScreen(text,aiText);
 if(ai)return{...ai,source:'ai'};
 return{...local,source:'local'};
}
