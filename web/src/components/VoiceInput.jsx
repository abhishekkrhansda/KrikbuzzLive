import{useEffect,useState}from'react';
import{Mic,MicOff,LoaderCircle}from'lucide-react';
import{speechSupported,speechUnavailableReason,startListening}from'../lib/voice';

/**
 * Voice capture for the Ask field.
 *
 * A thin control: it reports the transcript upward and never sends anything by
 * itself, so the question still goes through the same path as typing. Where the
 * browser has no speech API — Firefox and Safari — the button is disabled and a
 * tooltip says why, rather than offering something that cannot work.
 */
export default function VoiceInput({onTranscript,disabled=false}){
 const[state,setState]=useState('idle'); // idle | listening | error
 const[supported]=useState(()=>speechSupported());
 const[sessionRef]=useState(()=>({current:null}));
 const[mounted]=useState(()=>({current:true}));
 const[message,setMessage]=useState('');

 useEffect(()=>()=>{mounted.current=false;sessionRef.current?.stop()},[sessionRef,mounted]);

 if(!supported){
  const reason=speechUnavailableReason();
  return<span title={reason||''} aria-label={reason||'Voice input unavailable'} className="inline-flex items-center gap-1 rounded-xl border border-slate-700 px-2.5 py-2 text-xs text-slate-500">
   <MicOff size={15}/> Voice
  </span>;
 }

 const start=()=>{
  setMessage('');
  const active=startListening({
   onTranscript:text=>{if(mounted.current&&text)onTranscript?.(text)},
   onError:reason=>{if(mounted.current){setState('error');setMessage(reason)}},
   onEnd:()=>{if(mounted.current)setState(s=>s==='listening'?'idle':s);sessionRef.current=null}
  });
  if(!active){setState('error');setMessage('Voice input could not start.');return}
  sessionRef.current=active;
  setState('listening');
 };

 const stop=()=>{sessionRef.current?.stop();sessionRef.current=null;setState('idle')};

 return<div className="flex flex-col items-end gap-1">
  <button
   type="button"
   onClick={state==='listening'?stop:start}
   disabled={disabled}
   aria-label={state==='listening'?'Stop voice input':'Ask by voice'}
   aria-pressed={state==='listening'}
   className={`btn border px-3 py-2 ${state==='listening'?'border-danger/50 text-danger':'border-slate-700 text-slate-300'} hover:border-mint disabled:opacity-50`}>
   {state==='listening'?<LoaderCircle size={16} className="animate-spin"/>:<Mic size={16}/>}
   {state==='listening'?'Listening…':'Voice'}
  </button>
  {message&&<p role="alert" className="text-[11px] text-amber-300">{message}</p>}
 </div>;
}
