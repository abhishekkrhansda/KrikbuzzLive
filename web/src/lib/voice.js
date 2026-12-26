/**
 * Voice input for Ask the Match.
 *
 * Speech recognition is only implemented in Chrome and Edge, so this is a
 * progressive enhancement: where it is unavailable every function reports a
 * reason rather than throwing, and the keyboard path is untouched.
 *
 * A secure context is required for microphone permission — localhost works, a
 * LAN address such as 192.168.x.x does not.
 */
export function speechSupported(){
 if(typeof window==='undefined')return false;
 return Boolean(window.SpeechRecognition||window.webkitSpeechRecognition);
}

export function speechUnavailableReason(){
 if(typeof window==='undefined')return 'Voice input needs a browser window.';
 if(!speechSupported())return 'Voice input works in Chrome and Edge; type your question instead.';
 if(!window.isSecureContext)return 'Voice input needs a secure connection (https or localhost).';
 return null;
}

/**
 * Start listening. Returns {stop} and reports through callbacks:
 *   onTranscript(text)  partial and final text, so the field fills as you speak
 *   onError(reason)     a readable reason, never a raw event
 *   onEnd()             fired once, whether it ended by itself or by stop()
 */
export function startListening({onTranscript,onError,onEnd}={}){
 const Ctor=typeof window!=='undefined'?(window.SpeechRecognition||window.webkitSpeechRecognition):null;
 if(!Ctor)return null;

 const recognition=new Ctor();
 recognition.lang='en-IN';
 recognition.interimResults=true;
 recognition.continuous=false;
 recognition.maxAlternatives=1;

 recognition.onresult=event=>{
  let text='';
  for(let i=0;i<event.results.length;i++)text+=event.results[i][0].transcript;
  onTranscript?.(text.trim());
 };
 recognition.onerror=event=>{
  const reasons={
   'not-allowed':'Microphone permission was denied.',
   'service-not-allowed':'Microphone permission was denied.',
   'no-speech':'No speech was detected — try again.',
   'audio-capture':'No microphone was found.',
   'network':'Speech recognition needs a network connection.',
   'aborted':'Listening stopped.'
  };
  onError?.(reasons[event.error]||'Voice input stopped unexpectedly.');
 };
 // onend fires after both a normal finish and an error, so onEnd is the single
 // place the UI can rely on to return to its idle state.
 recognition.onend=()=>onEnd?.();

 try{recognition.start()}
 catch{onError?.('Voice input could not start.');return null}

 return {
  stop(){try{recognition.stop()}catch{}}
 };
}
