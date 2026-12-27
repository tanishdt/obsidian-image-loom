import {EditorState} from "@codemirror/state";
import {EditorView} from "@codemirror/view";
import ImageLoom from "../src/main";
import {TFile,editorInfoField,editorLivePreviewField} from "obsidian";
window.notices=[];
const stored=new Map();
const note=new TFile("Note.md"), image=new TFile("original.png");
const cv=document.createElement("canvas");cv.width=400;cv.height=240;
const ctx=cv.getContext("2d");ctx.fillStyle="#eff5ff";ctx.fillRect(0,0,400,240);
ctx.fillStyle="#125599";ctx.fillRect(40,30,280,150);
stored.set("original.png",{file:image,url:cv.toDataURL()});
window.noteInfo={file:note};const text="# Test\n\n![[original.png|240]]\n\nParagraph follows.\n\n## Tail\n";
let readText=text,lastBlob=null;let resolveCalls=0;let children=[];
const app={
  metadataCache:{getFirstLinkpathDest:target=>{resolveCalls++;return stored.get(target)?.file}},
  vault:{getResourcePath:f=>stored.get(f.path)?.url,getFileByPath:p=>p===note.path?note:stored.get(p)?.file,
    createBinary:async(path,bytes)=>{const f=new TFile(path);lastBlob=new Blob([bytes],{type:"image/png"});stored.set(path,{file:f,url:URL.createObjectURL(lastBlob)});return f;},
    on(){},cachedRead:async()=>readText,process:async(_,fn)=>{readText=fn(readText)}},
  fileManager:{getAvailablePathForAttachment:async name=>name}
};
const plugin=new ImageLoom(app);plugin.onload();
const editor=new EditorView({state:EditorState.create({doc:text,extensions:[editorInfoField,editorLivePreviewField,...plugin.extensions]}),parent:document.querySelector("#live")});
window.noteText=()=>editor.state.doc.toString();
window.setLiveText=s=>editor.dispatch({changes:{from:0,to:editor.state.doc.length,insert:s}});
window.setReadText=s=>{readText=s;window.renderReading()};
window.externalReadEdit=s=>{readText=s};
window.resolveCalls=()=>resolveCalls;
window.savedColorCount=async(x,y,w,h)=>{const im=await createImageBitmap(lastBlob),c=document.createElement("canvas");c.width=im.width;c.height=im.height;const ctx=c.getContext("2d");ctx.drawImage(im,0,0);const p=ctx.getImageData(x,y,w,h).data;let n=0;for(let i=0;i<p.length;i+=4)if(p[i]>190&&p[i+1]<120&&p[i+2]>65&&p[i+2]<170)n++;return n};
window.fileCount=()=>stored.size;
window.liveImageWidth=()=>document.querySelector("#live .il-frame img")?.getBoundingClientRect().width;
window.insertPrefix=s=>editor.dispatch({changes:{from:0,to:0,insert:s}});
window.unmountReading=()=>{for(const c of children)c.onunload();children=[];document.querySelector("#reading").replaceChildren()};
window.destroyLive=()=>editor.destroy();
window.addFixtureImage=(name,w,h)=>{const c=document.createElement("canvas");c.width=w;c.height=h;const ctx=c.getContext("2d");ctx.fillStyle="#125599";ctx.fillRect(0,0,w,h);stored.set(name,{file:new TFile(name),url:c.toDataURL()});};
window.savedImage=async()=>{const im=await createImageBitmap(lastBlob);const cv=document.createElement("canvas");cv.width=im.width;cv.height=im.height;const c=cv.getContext("2d");c.drawImage(im,0,0);return {w:im.width,h:im.height,pixel:[...c.getImageData(8,8,1,1).data]}};
window.files=()=>Array.from(stored.keys());
window.readText=()=>readText;
window.renderReading=()=>{
 const host=document.querySelector("#reading");
 for(const child of children)child.onunload?.();children=[];host.replaceChildren();
 const lines=readText.split("\n");
 lines.forEach((line,index)=>{
   const target=line.match(/^!\[\[([^|\]]+)/)?.[1]||line.match(/^!\[.*?\]\((?:\.\/)?([^ )]+)/)?.[1];if(!target)return;
   const f=stored.get(decodeURIComponent(target));if(!f)return;
   const p=document.createElement("p"),im=document.createElement("img");im.src=f.url;p.append(im);host.append(p);
   plugin.post(p,{sourcePath:note.path,getSectionInfo:()=>({lineStart:index,lineEnd:index,text:readText}),addChild:c=>{children.push(c);c.onload()}});
 });
};
window.renderReading();
