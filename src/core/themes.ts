import type { ThemeName } from '../types/fuf';

export interface ThemePalette {
  bg: string;
  surface: string;
  surface2: string;
  border: string;
  text: string;
  accent: string;
  prose: string;
}

/** Daylight paper: ByobuInk.css light-paper palette for the pale gold theme. */
export const PAPER_LIGHT_PALETTE: ThemePalette = {
  bg: '#f2ebda',
  surface: '#fffcf4',
  surface2: '#fffaf0',
  border: '#d7cab0',
  text: '#332a20',
  accent: '#a18763',
  prose: '#6c6050',
};

export const THEMES: Record<Exclude<ThemeName, 'Default'>, ThemePalette> = {
  // FUF Space exp-tankin, with the pane surface (#161310) used as the
  // overall background instead of the near-black page background (#0b0a08).
  Byobu: {
    bg: '#161310',
    surface: '#201C16',
    surface2: '#2A241C',
    border: '#33291B',
    text: '#D9C8AA',
    accent: '#BAA27B',
    prose: '#A88D68',
  },
  'Tankin': PAPER_LIGHT_PALETTE,
  nEverforest: {
    bg: '#242A2F',
    surface: '#1D2226',
    surface2: '#2A3137',
    border: '#3A434A',
    text: '#BFBFBF',
    accent: '#C3CFAF',
    prose: '#859289',
  },
  'Zenbones': {"bg": "#F0EDEC", "surface": "#F5F3F2", "surface2": "#E7E3E1", "border": "#D4CFCC", "text": "#2C363C", "prose": "#6B7378", "accent": "#A83332"},
  'Vesper': {"bg": "#101010", "surface": "#171717", "surface2": "#1E1E1E", "border": "#2C2C2C", "text": "#D9D9D9", "prose": "#8A8A8A", "accent": "#FFC799"},
  'Miasma': {"bg": "#222222", "surface": "#282828", "surface2": "#303030", "border": "#3D3D3D", "text": "#C2C2B0", "prose": "#8A8A80", "accent": "#78824B"},
  'Bearded Ruby': {"bg": "#1C1C1C", "surface": "#232323", "surface2": "#2A2A2A", "border": "#393939", "text": "#E0E0E0", "prose": "#9A9A9A", "accent": "#CC3D3D"},
  'Duskfox': {"bg": "#232136", "surface": "#2A2840", "surface2": "#312E49", "border": "#413C5C", "text": "#E0DEF4", "prose": "#9E9AB8", "accent": "#C4A7E7"},
  'Light Owl': {"bg": "#FBFBFB", "surface": "#F2F2F2", "surface2": "#E8E5E5", "border": "#D8D6D6", "text": "#403F53", "prose": "#706F7B", "accent": "#288ED7"},
  'Lackluster': {"bg": "#141414", "surface": "#1B1B1B", "surface2": "#222222", "border": "#303030", "text": "#D4D4D4", "prose": "#7F7F7F", "accent": "#9C9C9C"},
};
const secondary: Partial<Record<ThemeName,string>> = {"Zenbones": "#286983", "Vesper": "#99FFE4", "Miasma": "#5F875F", "Bearded Ruby": "#E06C75", "Duskfox": "#EA9A97", "Light Owl": "#2AA298", "Lackluster": "#C4C4C4"};
export const THEME_ORDER: ThemeName[] = ['Byobu', 'Tankin', 'nEverforest', 'Zenbones', 'Vesper', 'Miasma', 'Bearded Ruby', 'Duskfox', 'Light Owl', 'Lackluster', 'Default'];

export function applyThemeToDocument(theme: ThemeName): void {
  const root = document.documentElement;
  const t = theme === 'Default' ? customPalette() : THEMES[theme] ?? THEMES.Byobu;
  root.style.setProperty('--fuf-bg', t.bg);
  root.style.setProperty('--fuf-surface', t.surface);
  root.style.setProperty('--fuf-surface2', t.surface2);
  root.style.setProperty('--fuf-border', t.border);
  root.style.setProperty('--fuf-text', t.text);
  root.style.setProperty('--fuf-accent', t.accent);
  root.style.setProperty('--fuf-on-accent',accentInk(t));
  root.style.setProperty('--fuf-accent2',secondary[theme] ?? t.accent);
  root.style.setProperty('--fuf-prose', t.prose);
  root.style.setProperty('--fuf-glass-bg', `${t.surface}b8`);
  root.style.setProperty('color-scheme', isLightColor(t.bg) ? 'light' : 'dark');
}

function brightness(hex:string):number {
  const value = /^#[0-9a-f]{6}$/i.test(hex) ? hex.slice(1) : '';
  if (!value) return 0;
  const channel = (offset: number) => {
    const c = parseInt(value.slice(offset, offset + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  return luminance;
}
export function isLightColor(hex:string){return brightness(hex)>=0.5;}
export function accentInk(t:ThemePalette){
 const l=brightness(t.accent)+0.05, bg=brightness(t.bg)+0.05;
 if(Math.max(l/bg,bg/l)>=4.5)return t.bg;
 return l/0.05>=4.5?'#000000':'#ffffff';
}
export function palette(raw:Partial<ThemePalette>|null){
 const colors={...THEMES.Byobu};
 for(const k of Object.keys(colors) as (keyof ThemePalette)[]){
  const v=raw?.[k];if(typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v))colors[k]=v;
 }
 return colors;
}
export function customPalette():ThemePalette{
 try{return palette(JSON.parse(localStorage.getItem('byobu.customColors')??'null'))}catch{return palette(null)}
}