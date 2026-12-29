import {useLayoutEffect,useRef} from 'react';
import {create} from 'zustand';

type Controls={stage:(()=>boolean)|null;sound:(()=>boolean)|null;take:(()=>boolean)|null};
export const useEditorControls=create<Controls>(()=>({stage:null,sound:null,take:null}));

// Keep the mounted editor in charge of guarding its own unsaved changes.
export function useEditorControl(key:keyof Controls, action:(()=>boolean)|null){
  const current=useRef(action);
  useLayoutEffect(()=>{current.current=action});
  const enabled=!!action;
  useLayoutEffect(()=>{
    if(!enabled)return;
    useEditorControls.setState({[key]:()=>current.current?.()??false});
    return ()=>useEditorControls.setState({[key]:null});
  },[enabled,key]);
}
