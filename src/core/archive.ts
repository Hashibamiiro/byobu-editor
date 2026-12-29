import {Zip,ZipPassThrough} from 'fflate';
export function archive(){
  const parts:Blob[]=[];
  let done=false;
  const zip=new Zip((err,data,last)=>{
    if(err)throw err;
    if(data.length)parts.push(new Blob([data]));
    done=last;
  });
  return {
    add(path:string,data:Uint8Array){
      const item=new ZipPassThrough(path);zip.add(item);item.push(data,true);
    },
    finish(){zip.end();if(!done)throw Error('ZIP作成が完了しませんでした。');return new Blob(parts,{type:'application/zip'});}
  };
}