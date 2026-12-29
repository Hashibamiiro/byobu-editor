// Four-connected fill. Transparent pixels and non-white outlines are barriers.
export function erase(a:Uint8ClampedArray,w:number,h:number,tolerance:number,seed?:number){
 const n=w*h, queue=new Int32Array(n), min=255-Math.max(0,Math.min(40,tolerance));let head=0,end=0;
 function add(p:number){const i=p*4;if(a[i+3]&&a[i]>=min&&a[i+1]>=min&&a[i+2]>=min){a[i+3]=0;queue[end++]=p}}
 if(seed!==undefined)add(seed);else{
  for(let x=0;x<w;x++){add(x);add(n-w+x)}
  for(let y=0;y<n;y+=w){add(y);add(y+w-1)}
 }
 while(head<end){const p=queue[head++];if(p%w)add(p-1);if(p%w<w-1)add(p+1);if(p>=w)add(p-w);if(p<n-w)add(p+w)}
 return end;
}
