import {create} from 'zustand';
import type {track} from '../core/placement';
export type Nav={rows:ReturnType<typeof track>;name:string;range:string;move:(i:number)=>void};
export const useDirectionNav=create<{nav:Nav|null;opening:boolean}>(()=>({nav:null,opening:false}));
