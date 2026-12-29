import {useSyncExternalStore} from 'react';
import {stacked} from '../core/layout';
export const defaults={mode:'auto',reverse:false,art:true,text:true,audio:true,fit:false,seamless:false};
let prefs={...defaults};
try{prefs={...defaults,...JSON.parse(localStorage.getItem('byobu.layout')||'{}')}}catch{/* private browsing */}
const listeners=new Set<()=>void>();
function subscribe(fn:()=>void){listeners.add(fn);window.addEventListener('resize',fn);return ()=>{listeners.delete(fn);window.removeEventListener('resize',fn)}}
export function changeLayout(change:Partial<typeof defaults>){
 prefs={...prefs,...change};
 try{localStorage.setItem('byobu.layout',JSON.stringify(prefs))}catch{/* session only */}
 listeners.forEach(f=>f());
}
export function useLayout(){return useSyncExternalStore(subscribe,()=>prefs)}
export function useIsMobile(){return useSyncExternalStore(subscribe,()=>stacked(prefs.mode,innerWidth,innerHeight))}
