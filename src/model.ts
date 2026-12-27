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
  if(!ws||!ws[2].startsWith("!["))return null;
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
    retarget:(p)=>left+"!["+alt.replace(/(^|[^\\])\]/g,"$1\\]")+(size.width?"|"+size.width+(size.height?"x"+size.height:""):"")+"]("+encodePath(p)+(md?.[3]||"")+")"+right};
}
export type ImageLine={number:number; text:string; from:number; to:number; embed:Embed};
type BlockState={front:boolean;fence?:{char:string;n:number};comment?:"html"|"obsidian"};
function inHiddenBlock(line:string,i:number,state:BlockState){
  // BOM is legal immediately before YAML frontmatter. Preserve exact offsets in the note.
  if(i===0&&line.replace(/^\uFEFF/,"").trim()==="---"){state.front=true;return true}
  if(state.front){if(/^(---|\.\.\.)\s*$/.test(line))state.front=false;return true}
  const f=line.match(/^ {0,3}(\x60{3,}|~{3,})(.*)$/);
  if(state.fence){if(f&&f[1][0]===state.fence.char&&f[1].length>=state.fence.n&&!f[2].trim())state.fence=undefined;return true}
  if(f&&!state.comment){state.fence={char:f[1][0],n:f[1].length};return true}
  if(!state.comment&&/<!--|%%/.test(line)&&line.includes("![")&&parseEmbed(line))return false;
  let rest=line,hidden=!!state.comment;
  const open=/<!--|%%/;
  while(rest){
    if(state.comment){
      const end=state.comment==="html"?"-->":"%%",at=rest.indexOf(end);
      if(at<0)break;rest=rest.slice(at+end.length);state.comment=undefined;
    }else{
      const match=open.exec(rest);if(!match)break;
      hidden=true;state.comment=match[0]==="<!--"?"html":"obsidian";rest=rest.slice(match.index+match[0].length);
    }
  }
  return hidden;
}
export function imageLines(doc:string):ImageLine[]{
  const out:ImageLine[]=[];let from=0;
  const state:BlockState={front:false};
  doc.split("\n").forEach((text,i)=>{
    const start=from;from+=text.length+1;const line=text.replace(/\r$/,"");
    if(inHiddenBlock(line,i,state)||!line.includes("!["))return;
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
  const state:BlockState={front:false};
  for(const [i,line] of lines.entries())inHiddenBlock(line.replace(/\r$/,""),i,state);
  return !state.front&&!state.fence&&!state.comment&&!(at===0&&/^(?:\uFEFF)?---[ \t]*\r?\n/.test(doc));
}

// Arrow-key reordering skips blank padding and moves across a neighboring text block,
// rather than appearing to do nothing by shuffling only whitespace.
export function adjacentDrop(doc:string,row:ImageLine,direction:-1|1):number|null{
  const lines=doc.split("\n");const starts:number[]=[];let from=0;for(const line of lines){starts.push(from);from+=line.length+1}
  let i=row.number-1+direction;while(i>=0&&i<lines.length&&!lines[i].trim())i+=direction;
  if(i<0||i>=lines.length)return null;
  const isImage=!!parseEmbed(lines[i]);
  if(direction<0){if(!isImage)while(i>0&&lines[i-1].trim()&&!parseEmbed(lines[i-1]))i--;}
  else{if(!isImage)while(i+1<lines.length&&lines[i+1].trim()&&!parseEmbed(lines[i+1]))i++;i++}
  const at=i<starts.length?starts[i]:doc.length;return safeDrop(doc,at)?at:null;
}
