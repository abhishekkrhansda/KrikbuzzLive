const base=import.meta.env.VITE_API_URL||'';
/** The API origin, shared with the push helper so absolute requests can be built
 *  without duplicating the env lookup. Empty in local dev, where the Vite proxy
 *  forwards /api to the API. */
export const API_BASE=base;
export const api=async(path,options={})=>{const token=localStorage.getItem('kb_token');const r=await fetch(base+'/api'+path,{...options,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{}) ,...options.headers},body:options.body&&typeof options.body!=='string'?JSON.stringify(options.body):options.body});const d=await r.json();if(!r.ok)throw Error(d.error||'Request failed');return d};
