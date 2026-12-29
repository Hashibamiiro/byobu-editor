export const OPENING_CG: Record<string, string> = {
  '-1': 'opening_honzan',
  '0': 'opening_alley',
  '1': 'opening_sanctum',
  '2': 'opening_sliceoflife',
  '3': 'opening_festival',
  '4': 'opening_mommy',
  '5': 'opening_backtoschool',
  '6': 'opening_pool',
  '7': 'opening_hongdae',
  '8': 'opening_gangnam',
};

export const OPENING_META: Record<string, { time: string; date: string; loc: string; area: string }> = {
  '-1': { time: '18:20', date: '5月12日（水）・春', loc: '本山', area: '江南' },
  '0': { time: '20:40', date: '5月12日（水）・春', loc: '集合住宅', area: '麻浦' },
  '1': { time: '21:00', date: '5月12日（水）・春', loc: '本山 6階', area: '江南' },
  '2': { time: '23:40', date: '5月12日（水）・春', loc: 'コンビニ', area: '麻浦' },
  '3': { time: '19:00', date: '5月20日（木）・春', loc: '本山 3階', area: '江南' },
  '4': { time: '23:40', date: '5月24日（月）・春', loc: 'ラウンジVIP', area: '江南' },
  '5': { time: '22:45', date: '5月24日（月）・春', loc: 'ベルベットVIP', area: '弘大' },
  '6': { time: '23:25', date: '5月24日（月）・春', loc: '貸切ナイトプール', area: '弘大' },
  '7': { time: '23:10', date: '5月24日（月）・春', loc: 'ベルベットVIP', area: '弘大' },
  '8': { time: '22:30', date: '5月24日（月）・春', loc: 'ラウンジVIP', area: '江南' },
};

export const RANK_ROBE_IMG: Record<string, string> = {
  '0': 'taehyun_suit_standing',
  '1': 'taehyun_white_standing',
  '2': 'taehyun_gold_standing',
  '3': 'taehyun_red_standing',
  '4': 'taehyun_black_standing',
  '5': 'taehyun_robe_standing',
  '6': 'taehyun_council_standing',
};

export const SW_BUTTONS: Array<[string, string]> = [
  ['auto', '自動'],
  ['robe', '法衣'],
  ['private', '私服'],
  ['nude', '全裸'],
  ['collar', '首輪'],
  ['bitch', '娼婦'],
  ['wedding', '花嫁'],
  ['wedding_estrus', '白濁'],
  ['school', '制服'],
  ['swimsuit', '水着'],
  ['micro', '極小'],
  ['babydoll', '薄衣'],
];

export function openingImage(index:number){return OPENING_CG[String(index)]||'opening_honzan'}
export function legacyOutfitAllowed(key:string,vars:Record<string,string>){return (key!=='wedding'||vars.fuf_swpartner==='1')&&(key!=='wedding_estrus'||vars.fuf_swest==='1')}
