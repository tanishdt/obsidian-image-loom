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
let readText=text,lastBlob=null;
const app={
  metadataCache:{getFirstLinkpathDest:target=>stored.get(target)?.file},
  vault:{getResourcePath:f=>stored.get(f.path)?.url,getFileByPath:p=>p===note.path?note:stored.get(p)?.file,
    createBinary:async(path,bytes)=>{const f=new TFile(path);lastBlob=new Blob([bytes],{type:"image/png"});stored.set(path,{file:f,url:URL.createObjectURL(lastBlob)});return f;},
    on(){},cachedRead:async()=>readText,process:async(_,fn)=>{readText=fn(readText)}},
  fileManager:{getAvailablePathForAttachment:async name=>name}
};
const plugin=new ImageLoom(app);plugin.onload();
const editor=new EditorView({state:EditorState.create({doc:text,extensions:[editorInfoField,editorLivePreviewField,...plugin.extensions]}),parent:document.querySelector("#live")});
window.noteText=()=>editor.state.doc.toString();
window.savedImage=async()=>{const im=await createImageBitmap(lastBlob);const cv=document.createElement("canvas");cv.width=im.width;cv.height=im.height;const c=cv.getContext("2d");c.drawImage(im,0,0);return {w:im.width,h:im.height,pixel:[...c.getImageData(8,8,1,1).data]}};
window.files=()=>Array.from(stored.keys());
window.readText=()=>readText;
window.renderReading=()=>{
 const host=document.querySelector("#reading");
 host.replaceChildren();
 const p=document.createElement("p"),im=document.createElement("img");im.src=stored.get("original.png").url;p.append(im);host.append(p);
 plugin.post(p,{sourcePath:note.path,getSectionInfo:()=>({lineStart:2,lineEnd:2,text:readText}),addChild:c=>c.onload()});
};
window.renderReading();
