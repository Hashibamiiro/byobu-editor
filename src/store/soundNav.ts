import {create} from 'zustand';

type PreviewState={line:number;active:boolean;paused:boolean;continuous:boolean};
export const useSoundNav=create<{line:number|null;preview:PreviewState|null}>(()=>({line:null,preview:null}));

export function stopPreview(){window.dispatchEvent(new CustomEvent('byobu-preview-stop'))}
export function pausePreview(){window.dispatchEvent(new CustomEvent('byobu-preview-pause'))}

// Only manual navigation interrupts the mix. Engine progress goes straight to the cursor.
export function setSoundLine(line:number|null){
  if(useSoundNav.getState().line!==null)stopPreview();
  useSoundNav.setState({line,preview:null});
}
export function requestPreview(line:number,continuous:boolean){
  useSoundNav.setState({line});
  window.dispatchEvent(new CustomEvent('byobu-preview-request',{detail:{line,continuous}}));
}
export function followPreview(){
  const update=(event:Event)=>{
    const state=(event as CustomEvent<PreviewState>).detail;
    if(useSoundNav.getState().line===null)return;
    useSoundNav.setState(state.active?{line:state.line,preview:state}:{preview:null});
  };
  window.addEventListener('byobu-preview-state',update);
  return ()=>window.removeEventListener('byobu-preview-state',update);
}
