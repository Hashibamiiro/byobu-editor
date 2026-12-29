import {audioExtForMime} from './audioMime.ts';
export function uuid(c:Pick<Crypto,'getRandomValues'> & Partial<Pick<Crypto,'randomUUID'>>=crypto){
  if(c.randomUUID)return c.randomUUID();
  const b=c.getRandomValues(new Uint8Array(16));
  b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
  return Array.from(b,(v,i)=>([4,6,8,10].includes(i)?'-':'')+v.toString(16).padStart(2,'0')).join('');
}
export function overLimit(keys:string[],saved:Set<string>,max:number){return new Set(keys.filter(k=>!saved.has(k))).size>max;}
export function filename(s:string){return s.replace(/(?:-voiced)*\.(charx|zip)$/i,'')+'-voiced.charx'}
export function ext(mime:string,original?:string){
  const known:Record<string,string>={'image/jpeg':'jpg','image/svg+xml':'svg'};
  const raw=mime.startsWith('audio/')?audioExtForMime(mime,original):known[mime]??(mime==='application/octet-stream'?original:mime.split('/')[1]);
  return raw&&/^[a-z0-9]{1,12}$/i.test(raw)?raw:'bin';
}
export function reason(code:number,body:string){
  let msg=body;
  try{const json=JSON.parse(body);msg=json.error?.message??json.message??''}catch{if(body.includes('<'))msg=''}
  return `HTTP ${code} ${String(msg).split('; its voices')[0].slice(0,160)}`.trim();
}
