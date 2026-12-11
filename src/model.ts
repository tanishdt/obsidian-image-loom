export type Embed = {raw:string; target:string; alt:string; width?:number; height?:number; sized:(width:number)=>string; retarget:(path:string)=>string};
const dim=/^\d{1,5}(?:x\d{1,5})?$/i;
const img=/\.(png|jpe?g|webp|gif|svg|bmp|avif|ico)$/i;
export function encodePath(path:string){return path.split("/").map(s=>encodeURIComponent(s).replace(/[()]/g,c=>c==="("?"%28":"%29")).join("/")}
function dims(parts:string[]) {
  const end=parts[parts.length-1];
  if(end && dim.test(end)){parts.pop(); const [w,h]=end.toLowerCase().split("x").map(Number);return {width:w||undefined,height:h||undefined}}
  return {};
}
export function parseEmbed(line:string):Embed|null {
  // Indentation of four spaces or a tab is a Markdown code block.
  if (/^( {4}|\t)/.test(line))return null;
  const ws=line.match(/^( {0,3})(.*?)([ \t]*)$/);
  if(!ws)return null;
  const [,left,raw,right]=ws;
  const wiki=raw.match(/^!\[\[([^\r\n[\]]+)\]\]$/);
  const md=raw.match(/^!\[((?:\\.|[^\]\\])*)\]\(\s*(<[^<>\r\n]+>|(?:\\.|[^()\s\\]|\((?:\\.|[^()\\])*\))+)(\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)$/);
  if(!wiki&&!md)return null;
  const fields=wiki?wiki[1].split("|"):md![1].split("|");
  const dest=wiki?fields.shift()!:md![2];
  if(!dest)return null;
  const bare=dest.replace(/^<|>$/g,"").replace(/\\([() ])/g,"$1");
  let target=bare;
  if(!wiki)try{target=decodeURIComponent(bare)}catch{/* preserve literal destination */}
  // HTTP, data and protocol-relative images remain native: no fetch/upload initiated by the plugin.
  if(!img.test(target)||/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target))return null;
  const size=wiki||fields.length>1?dims(fields):{}, alt=fields.join("|");
  return {raw,target,alt,...size,sized:(w)=>wiki?left+"![["+[dest,...fields,String(w)].join("|")+"]]"+right:left+"!["+alt+"|"+w+"]("+dest+(md![3]||"")+")"+right,
    retarget:(p)=>left+"!["+alt.replace(/(^|[^\\])\]/g,"$1\\]")+(size.width?"|"+size.width+(size.height?"x"+size.height:""):"")+"]("+encodePath(p)+")"+right};
}
export type ImageLine={number:number; text:string; from:number; to:number; embed:Embed};
export function imageLines(doc:string):ImageLine[]{
  const out:ImageLine[]=[];let from=0,fence:{char:string; n:number}|undefined,front=false;
  doc.split("\n").forEach((text,i)=>{
    const start=from;from+=text.length+1;const line=text.replace(/\r$/,"");
    if(i===0&&line.trim()==="---"){front=true;return}
    if(front){if(/^(---|\.\.\.)\s*$/.test(line))front=false;return}
    const f=line.match(/^ {0,3}(\x60{3,}|~{3,})(.*)$/);
    if(fence){if(f&&f[1][0]===fence.char&&f[1].length>=fence.n&&!f[2].trim())fence=undefined;return}
    if(f){fence={char:f[1][0],n:f[1].length};return}
    const embed=parseEmbed(line);if(embed)out.push({number:i+1,text:line,from:start,to:start+line.length,embed});
  });
  return out;
}
export function rangeForDelete(doc:string,row:ImageLine):{from:number;to:number}{
  if(doc[row.to]==="\r"&&doc[row.to+1]==="\n")return {from:row.from,to:row.to+2};
  if(doc[row.to]==="\n")return {from:row.from,to:row.to+1};
  if(row.from>0)return {from:row.from-(doc[row.from-2]==="\r"?2:1),to:row.to};
  return {from:row.from,to:row.to};
}
export function moveLine(doc:string,row:ImageLine,insertAt:number):{from:number;to:number;insert:string}[] {
  const del=rangeForDelete(doc,row), newline=doc.includes("\r\n")?"\r\n":"\n";
  if(insertAt>=del.from&&insertAt<=del.to)return [];
  const before=doc.slice(0,insertAt),after=doc.slice(insertAt);
  const prior=before.replace(/\r?\n$/,"").split("\n").pop()?.trim();
  const next=after.split("\n")[0].trim();
  const lead=before&&!before.endsWith("\n")?newline:(prior?newline:"");
  const trail=insertAt===doc.length&&!doc.endsWith("\n")?"":newline+(next?newline:"");
  return [
    {...del,insert:""},
    {from:insertAt,to:insertAt,insert:lead+row.text+trail},
  ].sort((a,b)=>a.from-b.from);
}
export function safeDrop(doc:string,at:number){
  if(at<0||at>doc.length||(at!==0&&at!==doc.length&&doc[at-1]!=="\n"))return false;
  const lines=doc.slice(0,at).split("\n");
  if(at!==doc.length||doc.endsWith("\n"))lines.pop();
  let front=false,block:{c:string;n:number}|undefined;
  for(const [i,line] of lines.entries()){
    if(i===0&&line.trim()==="---"){front=true;continue}
    if(front){if(/^(---|\.\.\.)\s*$/.test(line))front=false;continue}
    const f=line.match(/^ {0,3}(\x60{3,}|~{3,})(.*)$/);if(!f)continue;
    if(block){if(f[1][0]===block.c&&f[1].length>=block.n&&!f[2].trim())block=undefined}
    else block={c:f[1][0],n:f[1].length};
  }
  return !front&&!block&&!(at===0&&/^---[ \t]*\r?\n/.test(doc));
}
