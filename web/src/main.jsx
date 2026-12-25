import React,{createContext,useContext,useState}from'react';import{createRoot}from'react-dom/client';import{BrowserRouter}from'react-router-dom';import{QueryClient,QueryClientProvider}from'@tanstack/react-query';import App from'./App';import'./style.css';
export const Auth=createContext(null);export const useAuth=()=>useContext(Auth);const qc=new QueryClient({defaultOptions:{queries:{staleTime:15000,retry:1}}});function Root(){const[user,setUser]=useState(()=>JSON.parse(localStorage.getItem('kb_user')||'null'));const login=d=>{localStorage.setItem('kb_token',d.token);localStorage.setItem('kb_user',JSON.stringify(d.user));setUser(d.user)};const logout=()=>{localStorage.removeItem('kb_token');localStorage.removeItem('kb_user');setUser(null)};return<Auth.Provider value={{user,login,logout}}><QueryClientProvider client={qc}><BrowserRouter><App/></BrowserRouter></QueryClientProvider></Auth.Provider>}createRoot(document.getElementById('root')).render(<Root/>);
// Register the offline service worker once the page has loaded. Failing to
// register is not fatal: the app works online exactly as before.
if('serviceWorker' in navigator){
 window.addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js').catch(()=>{})});
}
