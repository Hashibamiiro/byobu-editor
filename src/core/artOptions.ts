export type StandingBg = 'none' | 'white' | 'transparent' | 'cutout';
export const isNaiAlphaModel = (model:string) => /^nai-diffusion-5(?:$|[-.])/i.test(model.trim());
const alpha = /(?:^|[,\n])\s*(?:[\[\]{(]|[\d.]+::)*\s*transparent[ _]+background\s*(?:::|[\]})])*\s*(?=,|\n|$)/i;
/** Keep the author's prompt intact. Only add a tag to the outgoing V5 base prompt. */
export function naiArtPrompt(prompt:string,model:string,enabled:boolean) {
  if (!enabled || !isNaiAlphaModel(model) || !prompt.trim() || alpha.test(prompt)) return prompt;
  return prompt.replace(/[,\s]+$/,'')+', transparent background';
}
export function conflictingBackground(text:string, mode:StandingBg) {
  if (mode==='transparent') return /white[ _]+background|白背景|白色背景|흰색\s*배경/i.test(text);
  if (mode==='white') return /transparent[ _]+background|透[明過]\s*背景|투명\s*배경/i.test(text);
  return false;
}
