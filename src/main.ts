import {App, MarkdownPostProcessorContext, MarkdownRenderChild, Notice, Plugin, TFile, editorInfoField, editorLivePreviewField, normalizePath} from "obsidian";
import {EditorState, StateEffect, StateField} from "@codemirror/state";
import {Decoration, DecorationSet, EditorView, ViewPlugin, WidgetType} from "@codemirror/view";
import {encodePath, imageLines, ImageLine, moveLine, rangeForDelete, safeDrop} from "./model";
import {add, button, imagePNG, ImageEditor, Source} from "./editor";
type Change={from:number;to:number;insert:string};
type Ref={note:TFile;row:ImageLine;source:Source;attachment:TFile;view?:EditorView;snapshot:()=>string;live:boolean;apply:(snapshot:string,changes:Change[])=>Promise<void>};

class ReadingChild extends MarkdownRenderChild{
  private disposed=false;private resets:(()=>void)[]=[];
  constructor(el:HTMLElement,private mount:(child:ReadingChild)=>Promise<void>){super(el)}
  onload(){void this.mount(this).catch(e=>console.warn("Image Loom reading view:",e))}
  active(){return !this.disposed}
  onUndo(fn:()=>void){if(this.disposed)fn();else this.resets.push(fn)}
  onunload(){this.disposed=true;for(const undo of this.resets.reverse())undo();this.resets=[]}
}
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);
const safe=(f:()=>Promise<void>)=>{void f().catch(e=>new Notice("Image Loom: "+errorText(e)))};
function applyChanges(doc:string,changes:Change[]){
  return changes.slice().reverse().reduce((value,c)=>value.slice(0,c.from)+c.insert+value.slice(c.to),doc);
}
const refresh=StateEffect.define<void>();
class ImageWidget extends WidgetType{
  constructor(private plugin:ImageLoom,readonly row:ImageLine,readonly source:Source,readonly file:TFile){super()}
  eq(old:ImageWidget){return this.row.from===old.row.from&&this.row.text===old.row.text&&this.source.url===old.source.url&&this.file.path===old.file.path}
  toDOM(view:EditorView){
    const doc=view.dom.ownerDocument,host=doc.createElement("div");
    host.className="il-widget";host.contentEditable="false";
    const snapshot=()=>view.state.doc.toString();
    const ref:Ref={note:this.file,row:this.row,source:this.source,attachment:this.plugin.attachment(this.row,this.file)!,view,snapshot,live:true,apply:async(expected,changes)=>{
      if(view.state.readOnly||!view.dom.isConnected)throw new Error("This note isn't open for editing.");
      if(snapshot()!==expected||expected.slice(this.row.from,this.row.to)!==this.row.text)throw new Error("The note changed. Try again from the current image block.");
      view.dispatch({changes,userEvent:"input"});
    }};
    const frame=this.plugin.frame(host,ref),im=add(frame,"img","il-image");
    im.alt=this.row.embed.alt.replace(/\\([\\\]])/g,"$1")||this.source.name;im.draggable=false;im.src=this.source.url;
    this.plugin.controls(frame,im,ref);return host;
  }
  ignoreEvent(event:Event){return !event.type.startsWith("keydown")||((event.target as HTMLElement|null)?.tagName==="BUTTON")}
}
export default class ImageLoom extends Plugin{
  private activeViews=new Set<EditorView>();
  private modal?:ImageEditor;
  onload(){
    const plugin=this;
    const decorations=(state:EditorState):DecorationSet=>{
      if(!state.field(editorLivePreviewField,false))return Decoration.none;
      const file=state.field(editorInfoField,false)?.file;
      if(!(file instanceof TFile))return Decoration.none;
      return Decoration.set(imageLines(state.doc.toString()).flatMap(row=>{
        const attachment=plugin.attachment(row,file);if(!attachment)return [];
        return [Decoration.replace({block:true,widget:new ImageWidget(plugin,row,{url:plugin.app.vault.getResourcePath(attachment),name:attachment.name},file)}).range(row.from,row.to)];
      }),true);
    };
    const field=StateField.define<DecorationSet>({
      create:decorations,
      update(value,tr){
        return tr.docChanged||tr.effects.some(e=>e.is(refresh))||
          tr.startState.field(editorLivePreviewField,false)!==tr.state.field(editorLivePreviewField,false)||
          tr.startState.field(editorInfoField,false)?.file!==tr.state.field(editorInfoField,false)?.file?decorations(tr.state):value;
      },
      provide:f=>[EditorView.decorations.from(f), EditorView.atomicRanges.of(view=>view.state.field(f))],
    });
    // Keep inserted, renamed and removed attachments in sync even when the note text does not change.
    let timer:number|undefined;
    const queue=()=>{
      if(timer!==undefined)return;timer=window.setTimeout(()=>{timer=undefined;for(const v of this.activeViews)if(v.dom.isConnected)v.dispatch({effects:refresh.of()})},100);
    };
    this.register(()=>{if(timer!==undefined)window.clearTimeout(timer);this.activeViews.clear()});
    this.registerEditorExtension([field,ViewPlugin.define(view=>{
      plugin.activeViews.add(view);queue();return {destroy:()=>plugin.activeViews.delete(view)};
    })]);
    this.registerEvent(this.app.vault.on("create",queue));this.registerEvent(this.app.vault.on("rename",queue));this.registerEvent(this.app.vault.on("delete",queue));
    this.registerMarkdownPostProcessor((el,ctx)=>{if(el.querySelector("img"))ctx.addChild(new ReadingChild(el,c=>this.reading(el,ctx,c)))});
  }
  onunload(){this.modal?.close()}
  attachment(row:ImageLine,note:TFile){
    const t=row.embed.target;
    let direct:TFile|null=null;
    if(t.startsWith("./")||t.startsWith("../")){
      const stack=(note.parent?.path||"").split("/").filter(Boolean);
      for(const chunk of t.split("/")){if(chunk===".."){if(!stack.length)return null;stack.pop()}else if(chunk&&chunk!==".")stack.push(chunk)}
      direct=this.app.vault.getFileByPath(stack.join("/"));
      return direct;
    }
    return this.app.metadataCache.getFirstLinkpathDest(t.replace(/^\//,""),note.path);
  }
  private async reading(el:HTMLElement,ctx:MarkdownPostProcessorContext,child:ReadingChild){
    const note=this.app.vault.getFileByPath(ctx.sourcePath);if(!note)return;
    const source=await this.app.vault.cachedRead(note);if(!child.active()||!el.isConnected)return;
    const rows=imageLines(source);
    const imgs=Array.from(el.querySelectorAll<HTMLImageElement>("img")).filter(im=>!im.closest(".il-frame"));
    const used=new Set<number>();
    const matching=(im:HTMLImageElement,r:ImageLine)=>{
      const f=this.attachment(r,note);if(!f)return false;
      const src=im.getAttribute("src")||"";
      const local=this.app.vault.getResourcePath(f);
      if(src.split("?")[0]===local.split("?")[0])return true;
      // Obsidian's native wiki renderer supplies the link text on its wrapper.
      const embed=im.closest(".internal-embed")?.getAttribute("src");
      return !!embed&&this.app.metadataCache.getFirstLinkpathDest(embed.split("|")[0],note.path)?.path===f.path;
    };
    const linked=new Map<HTMLImageElement,ImageLine>();
    // First use individual section information when it identifies a unique exact match.
    for(const im of imgs){
      const s=ctx.getSectionInfo(im.closest(".internal-embed") as HTMLElement||im)||ctx.getSectionInfo(el);
      if(!s)continue;
      const a=rows.filter(r=>r.number-1>=s.lineStart&&r.number-1<=s.lineEnd&&matching(im,r));
      const rivals=imgs.filter(other=>other!==im&&a.some(r=>matching(other,r)));
      if(a.length===1&&!rivals.length&&!used.has(a[0].number)){linked.set(im,a[0]);used.add(a[0].number)}
    }
    // Repeated identical embeds are safe when the section's image order and count align.
    const sec=ctx.getSectionInfo(el);
    if(sec){
      const remaining=imgs.filter(im=>!linked.has(im)),candidates=rows.filter(r=>!used.has(r.number)&&r.number-1>=sec.lineStart&&r.number-1<=sec.lineEnd&&this.attachment(r,note));
      if(remaining.length===candidates.length&&remaining.every((im,i)=>matching(im,candidates[i])))remaining.forEach((im,i)=>linked.set(im,candidates[i]));
    }
    for(const [im,row] of linked){
      if(!child.active()||!im.parentElement||im.closest(".il-frame"))continue;
      const file=this.attachment(row,note);if(!file)continue;
      const ref:Ref={live:false,note,row,attachment:file,source:{url:this.app.vault.getResourcePath(file),name:file.name},snapshot:()=>source,apply:async(expected,changes)=>{
        await this.app.vault.process(note,current=>{
          if(current!==expected)throw new Error("The note changed. Reopen Reading view and try again.");
          return applyChanges(current,changes);
        });
      }};
      const parent=im.parentElement,frame=this.frame(parent,ref);parent.insertBefore(frame,im);const wasDraggable=im.getAttribute("draggable");im.draggable=false;im.classList.add("il-image");frame.appendChild(im);
      this.controls(frame,im,ref);
      child.onUndo(()=>{im.classList.remove("il-image");im.style.removeProperty("--il-width");if(wasDraggable===null)im.removeAttribute("draggable");else im.setAttribute("draggable",wasDraggable);if(frame.parentNode)frame.replaceWith(im)});
    }
  }
  frame(host:HTMLElement,ref:Ref){
    const frame=add(host,"span","il-frame"+(ref.live?" il-live":" il-reading"));
    frame.setAttribute("role","group");frame.setAttribute("aria-label","Image block: "+ref.source.name);
    return frame;
  }
  controls(frame:HTMLElement,im:HTMLImageElement,ref:Ref){
    const {row}=ref;
    if(row.embed.width)im.style.setProperty("--il-width",row.embed.width+"px");
    if(ref.live&&row.embed.width&&row.embed.height)im.style.setProperty("--il-height",row.embed.height+"px");
    const menu=button(frame,"Show image tools","ellipsis",()=>setOpen(!frame.classList.contains("il-open")),"il-menu");
    const setOpen=(show:boolean)=>{frame.classList.toggle("il-open",show);menu.setAttribute("aria-expanded",String(show))};
    menu.setAttribute("aria-expanded","false");
    const tray=add(frame,"span","il-tray");tray.setAttribute("role","group");tray.setAttribute("aria-label","Image editing tools");
    frame.addEventListener("keydown",e=>{
      if(e.key==="Escape"&&(frame.classList.contains("il-open")||tray.contains(frame.ownerDocument.activeElement))){
        e.preventDefault();e.stopPropagation();setOpen(false);menu.focus();
      }
    });
    for(const [action,icon,tool] of [["Crop image","crop","crop"],["Draw on image","pencil","ink"],["Add text box","type","text"]] as const){
      button(tray,action,icon,()=>{this.modal?.close();const expected=ref.snapshot();
        this.modal=new ImageEditor(this.app,ref.source,tool,image=>this.persist(ref,expected,image));this.modal.open();setOpen(false);
      });
    }
    add(tray,"span","il-divider");
    button(tray,"Copy image","copy",()=>safe(()=>this.clip(frame,ref,false)));
    if(ref.live){
      button(tray,"Cut image block","scissors",()=>safe(()=>this.clip(frame,ref,true)));
      const drag=button(tray,"Move image block (drag or use arrow keys)","grip-vertical",()=>{},"il-grip");
      this.drag(drag,ref);
    }
    const resizer=button(frame,"Resize image (hold and drag or use arrow keys)","move-diagonal-2",()=>{},"il-resize");
    this.resize(resizer,im,ref);
  }
  private async clip(host:HTMLElement,ref:Ref,cut:boolean){
    const win=host.ownerDocument.defaultView!,clipboard=win.navigator.clipboard;
    const expected=ref.snapshot();
    let type="image";
    if(!clipboard)throw new Error("Clipboard is not available on this device. The note wasn't changed.");
    try{
      if(!win.ClipboardItem)throw new Error("Image clipboard unsupported");
      await clipboard.write([new win.ClipboardItem({"image/png":imagePNG(host.ownerDocument,ref.source)})]);
    }catch{
      type="Markdown image link";await clipboard.writeText(ref.row.text);
    }
    if(cut)await ref.apply(expected,[{...rangeForDelete(expected,ref.row),insert:""}]);
    new Notice(cut?"Cut block; copied "+type+". The attachment was kept.":"Copied "+type+".");
  }
  private async persist(ref:Ref,expected:string,blob:Blob){
    if(ref.snapshot()!==expected||expected.slice(ref.row.from,ref.row.to)!==ref.row.text)throw new Error("The note changed. Reopen the image editor to save.");
    const base=ref.attachment.basename.replace(/[\\/:*?"<>|#%[\]]/g,"-").slice(0,75)||"image";
    const name=base+"-loom-"+crypto.randomUUID().slice(0,8)+".png";
    const path=normalizePath(await this.app.fileManager.getAvailablePathForAttachment(name,ref.note.path));
    const file=await this.app.vault.createBinary(path,await blob.arrayBuffer());
    const local=relativeToNote(ref.note,file);
    try{await ref.apply(expected,[{from:ref.row.from,to:ref.row.to,insert:ref.row.embed.retarget(local)}])}
    catch(e){throw new Error("Kept the edited copy at "+file.path+". Couldn't update the note: "+errorText(e))}
    new Notice("Edited copy saved. Original kept.");
  }
  private resize(btn:HTMLButtonElement,im:HTMLImageElement,ref:Ref){
    const win=btn.ownerDocument.defaultView!;
    const row=ref.row;
    const width=()=>Math.round(im.getBoundingClientRect().width);
    const clamp=(w:number)=>Math.round(Math.max(48,Math.min(8192,w)));
    function commit(w:number,expected:string){
      if(expected.slice(row.from,row.to)!==row.text)throw new Error("The image block moved. Try again.");
      return ref.apply(expected,[{from:row.from,to:row.to,insert:row.embed.sized(clamp(w))}]);
    }
    type ResizeDrag={id:number;x:number;y:number;start:number;next:number;base:string;ready:boolean;timer?:number;prev:string;prevHeight:string};
    let dg:ResizeDrag|undefined;
    const finish=(e:PointerEvent,apply:boolean)=>{
      const d=dg;if(!d||d.id!==e.pointerId)return;dg=undefined;win.clearTimeout(d.timer);btn.classList.remove("il-resizing");
      if(apply&&d.ready&&Math.abs(d.next-d.start)>=2)safe(async()=>{try{await commit(d.next,d.base)}catch(e){restore(d);throw e}});
      else restore(d);
    };
    const restore=(d:ResizeDrag)=>{im.style.setProperty("--il-width",d.prev);im.style.setProperty("--il-height",d.prevHeight)};
    btn.addEventListener("pointerdown",e=>{
      if(e.button!==0||dg||!width())return;e.preventDefault();e.stopPropagation();btn.setPointerCapture(e.pointerId);
      const d:ResizeDrag={id:e.pointerId,x:e.clientX,y:e.clientY,start:width(),next:width(),base:ref.snapshot(),ready:e.pointerType!=="touch",prev:im.style.getPropertyValue("--il-width"),prevHeight:im.style.getPropertyValue("--il-height")};
      dg=d;if(!d.ready)d.timer=win.setTimeout(()=>{if(dg===d){d.ready=true;btn.classList.add("il-resizing")}},175);else btn.classList.add("il-resizing");
    });
    btn.addEventListener("pointermove",e=>{
      const d=dg;if(!d||e.pointerId!==d.id)return;
      const dx=e.clientX-d.x,dy=e.clientY-d.y;
      if(!d.ready){if(Math.hypot(dx,dy)>12)finish(e,false);return}
      const ratio=im.naturalHeight?im.naturalWidth/im.naturalHeight:1;
      d.next=clamp(d.start+(Math.abs(dx)>Math.abs(dy)?dx:dy*Math.min(ratio,3)));
      im.style.setProperty("--il-height","auto");im.style.setProperty("--il-width",d.next+"px");
    });
    btn.addEventListener("pointerup",e=>finish(e,true));btn.addEventListener("pointercancel",e=>finish(e,false));btn.addEventListener("lostpointercapture",e=>finish(e,false));
    btn.addEventListener("keydown",e=>{
      if(!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;
      e.preventDefault();e.stopPropagation();
      const d=["ArrowRight","ArrowDown"].includes(e.key)?1:-1;
      safe(()=>commit((row.embed.width||width())+d*(e.shiftKey?48:12),ref.snapshot()));
    });
  }
  private drag(btn:HTMLButtonElement,ref:Ref){
    const view=ref.view!;const win=btn.ownerDocument.defaultView!;
    let d:{id:number;line:HTMLElement;snapshot:string;y:number;x:number;at:number|null;raf:number}|undefined;
    const attempt=(snapshot:string,at:number)=>safe(async()=>{if(!safeDrop(snapshot,at))return;const changes=moveLine(snapshot,ref.row,at);if(changes.length)await ref.apply(snapshot,changes)});
    const update=()=>{
      if(!d)return;const {x,y,line}=d;const box=view.scrollDOM.getBoundingClientRect();
      const scroll=y<box.top+42?-11:y>box.bottom-42?11:0;if(scroll)view.scrollDOM.scrollTop+=scroll;
      const yy=Math.max(box.top+2,Math.min(box.bottom-2,y));
      const p=view.posAtCoords({x:Math.max(box.left+10,Math.min(box.right-12,x)),y:yy},false);
      if(p!=null){
        const logical=view.state.doc.lineAt(p),block=view.lineBlockAt(p),editor=view.contentDOM.getBoundingClientRect();
        const after=yy>editor.top+(block.top+block.bottom)/2;
        const at=after?(logical.number<view.state.doc.lines?view.state.doc.line(logical.number+1).from:view.state.doc.length):logical.from;
        d.at=safeDrop(d.snapshot,at)?at:null;
        line.hidden=d.at===null;line.style.top=Math.max(box.top,Math.min(box.bottom-2,editor.top+(after?block.bottom:block.top)))+"px";line.style.left=box.left+12+"px";line.style.width=Math.max(0,box.width-24)+"px";
      }
      d.raf=win.requestAnimationFrame(update);
    };
    btn.addEventListener("pointerdown",e=>{
      if(e.button!==0||d||view.state.readOnly)return;e.preventDefault();e.stopPropagation();
      btn.setPointerCapture(e.pointerId);
      const line=add(btn.ownerDocument.body,"div","il-drop-indicator");line.hidden=true;
      d={id:e.pointerId,line,snapshot:ref.snapshot(),x:e.clientX,y:e.clientY,at:null,raf:0};d.raf=win.requestAnimationFrame(update);
    });
    btn.addEventListener("pointermove",e=>{if(!d||d.id!==e.pointerId)return;d.y=e.clientY;d.x=e.clientX});
    const end=(e:PointerEvent,go:boolean)=>{
      const active=d;if(!active||active.id!==e.pointerId)return;d=undefined;win.cancelAnimationFrame(active.raf);active.line.remove();
      if(go&&active.at!==null)attempt(active.snapshot,active.at);
    };
    btn.addEventListener("pointerup",e=>end(e,true));btn.addEventListener("pointercancel",e=>end(e,false));btn.addEventListener("lostpointercapture",e=>end(e,false));
    btn.addEventListener("keydown",e=>{
      if(!["ArrowUp","ArrowDown"].includes(e.key))return;
      e.preventDefault();e.stopPropagation();const doc=view.state.doc;const n=ref.row.number+(e.key==="ArrowUp"?-1:2);
      if(n<1||n>doc.lines+1)return;attempt(ref.snapshot(),n>doc.lines?doc.length:doc.line(n).from);
    });
  }
}
function relativeToNote(note:TFile,file:TFile){
  const a=note.path.split("/").slice(0,-1),b=file.path.split("/");
  while(a.length&&b.length&&a[0]===b[0]){a.shift();b.shift()}
  return ((a.length?"../".repeat(a.length):"./")+b.join("/"));
}
