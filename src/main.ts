import {App, MarkdownPostProcessorContext, MarkdownRenderChild, Notice, Plugin, TFile, editorInfoField, editorLivePreviewField, normalizePath} from "obsidian";
import {EditorState, StateEffect, StateField, Text} from "@codemirror/state";
import {Decoration, DecorationSet, EditorView, ViewPlugin, WidgetType} from "@codemirror/view";
import {encodePath, imageLines, ImageLine, moveLine, rangeForDelete, safeDrop, adjacentDrop} from "./model";
import {add, button, imagePNG, ImageEditor, Source} from "./editor";
type Change={from:number;to:number;insert:string};
type Ref={note:TFile;row:ImageLine;source:Source;attachment:TFile;view?:EditorView;snapshot:()=>string;live:boolean;active:()=>boolean;repaint?:()=>void;apply:(snapshot:string,changes:Change[])=>Promise<void>};
const mounted=new WeakMap<HTMLElement,{ref:Ref;image:HTMLImageElement;dispose:()=>void}>();
function displaySize(im:HTMLImageElement,row:ImageLine){
  im.style.removeProperty("--il-width");im.style.removeProperty("--il-height");
  if(row.embed.width)im.style.setProperty("--il-width",row.embed.width+"px");
  if(row.embed.width&&row.embed.height)im.style.setProperty("--il-height",row.embed.height+"px");
}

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
  constructor(private plugin:ImageLoom,readonly row:ImageLine,readonly source:Source,readonly file:TFile,readonly attachment:TFile){super()}
  eq(old:ImageWidget){return this.row.from===old.row.from&&this.row.number===old.row.number&&this.row.text===old.row.text&&this.source.url===old.source.url&&this.file.path===old.file.path&&this.attachment.path===old.attachment.path}
  toDOM(view:EditorView){
    const doc=view.dom.ownerDocument,host=doc.createElement("div");
    host.className="il-widget";host.contentEditable="false";
    let disposed=false;
    const snapshot=()=>view.state.doc.toString();
    const ref:Ref={note:this.file,row:this.row,source:this.source,attachment:this.attachment,view,snapshot,live:true,active:()=>!disposed,apply:async(expected,changes)=>{
      if(disposed||view.state.readOnly||!view.dom.isConnected)throw new Error("This note isn't open for editing.");
      if(snapshot()!==expected||expected.slice(ref.row.from,ref.row.to)!==ref.row.text)throw new Error("The note changed. Try again from the current image block.");
      view.dispatch({changes,userEvent:"input"});
    }};
    const frame=this.plugin.frame(host,ref),im=add(frame,"img","il-image");
    im.alt=this.row.embed.alt.replace(/\\([\\\]])/g,"$1")||this.source.name;im.draggable=false;im.src=this.source.url;
    const cleanup=this.plugin.controls(frame,im,ref);
    mounted.set(host,{ref,image:im,dispose:()=>{disposed=true;cleanup()}});
    return host;
  }
  updateDOM(dom:HTMLElement,view:EditorView){
    const entry=mounted.get(dom);
    if(!entry||entry.ref.view!==view||entry.ref.note.path!==this.file.path||entry.ref.attachment.path!==this.attachment.path||entry.ref.source.url!==this.source.url)return false;
    // CodeMirror can keep keyboard focus and the existing image decoder during a width-only
    // update or a positional shift; event handlers always read the current row from ref.
    entry.ref.row=this.row;entry.image.alt=this.row.embed.alt||this.source.name;displaySize(entry.image,this.row);
    return true;
  }
  destroy(dom:HTMLElement){mounted.get(dom)?.dispose();mounted.delete(dom)}
  ignoreEvent(event:Event){return !!(event.target as HTMLElement|null)?.closest?.(".il-frame")}
}
export default class ImageLoom extends Plugin{
  private activeViews=new Set<EditorView>();
  private readingStates=new WeakMap<TFile,{text:string;rows:ImageLine[];refs:Set<Ref>}>();
  private modal?:ImageEditor;
  onload(){
    const plugin=this;
    const decorations=(state:EditorState):DecorationSet=>{
      if(!state.field(editorLivePreviewField,false))return Decoration.none;
      const file=state.field(editorInfoField,false)?.file;
      if(!(file instanceof TFile))return Decoration.none;
      const cache=new Map<string,{attachment:TFile;source:Source}|null>();
      return Decoration.set(imageLines(state.doc.toString()).flatMap(row=>{
        const target=row.embed.target;if(!cache.has(target)){const attachment=plugin.attachment(row,file);cache.set(target,attachment?{attachment,source:{url:plugin.app.vault.getResourcePath(attachment),name:attachment.name}}:null)}
        const hit=cache.get(target);if(!hit)return [];
        return [Decoration.replace({block:true,widget:new ImageWidget(plugin,row,hit.source,file,hit.attachment)}).range(row.from,row.to)];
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
    const imageEvent=(file:{path:string})=>{if(/\.(png|jpe?g|webp|gif|svg|bmp|avif|ico)$/i.test(file.path))queue()};
    this.registerEvent(this.app.vault.on("create",imageEvent));this.registerEvent(this.app.vault.on("rename",queue));this.registerEvent(this.app.vault.on("delete",imageEvent));this.registerEvent(this.app.vault.on("modify",imageEvent));
    if(this.app.metadataCache.on)this.registerEvent(this.app.metadataCache.on("resolve",file=>{if([...this.activeViews].some(v=>v.state.field(editorInfoField,false)?.file===file))queue()}));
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
    let session=this.readingStates.get(note);
    if(!session||session.text!==source){session={text:source,rows:imageLines(source),refs:new Set()};this.readingStates.set(note,session)}
    const rows=session.rows;
    const files=new Map<string,TFile|null>();const resources=new Map<string,string>();
    const attachment=(r:ImageLine)=>{const t=r.embed.target;if(!files.has(t))files.set(t,this.attachment(r,note));return files.get(t)||null};
    const prose=new Map<Element,boolean>();
    const imgs=Array.from(el.querySelectorAll<HTMLImageElement>("img")).filter(im=>{
      if(im.closest(".il-frame"))return false;
      const para=im.closest("p");if(!para)return true;
      if(!prose.has(para)){
        const walk=para.ownerDocument.createTreeWalker(para,NodeFilter.SHOW_TEXT);let found=false;
        while(walk.nextNode()){const n=walk.currentNode;if(n.textContent?.trim()&&!n.parentElement?.closest(".il-frame")){found=true;break}}
        prose.set(para,found);
      }
      return !prose.get(para);
    });
    const used=new Set<number>();
    const matching=(im:HTMLImageElement,r:ImageLine)=>{
      const f=attachment(r);if(!f)return false;
      const src=im.getAttribute("src")||"";
      if(!resources.has(f.path))resources.set(f.path,this.app.vault.getResourcePath(f));
      const local=resources.get(f.path)!;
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
      const remaining=imgs.filter(im=>!linked.has(im)),candidates=rows.filter(r=>!used.has(r.number)&&r.number-1>=sec.lineStart&&r.number-1<=sec.lineEnd&&attachment(r));
      if(remaining.length===candidates.length&&remaining.every((im,i)=>matching(im,candidates[i])))remaining.forEach((im,i)=>linked.set(im,candidates[i]));
    }
    for(const [im,row] of linked){
      if(!child.active()||!im.parentElement||im.closest(".il-frame"))continue;
      const file=attachment(row);if(!file)continue;
      const ref:Ref={live:false,note,row,attachment:file,source:{url:this.app.vault.getResourcePath(file),name:file.name},snapshot:()=>session.text,active:()=>child.active(),apply:async(expected,changes)=>{
        if(!child.active())throw new Error("The image view has closed. Reopen the note.");
        let updated:string|undefined;
        await this.app.vault.process(note,current=>{
          if(current!==expected||session.text!==expected)throw new Error("The note changed. Reopen Reading view and try again.");
          updated=applyChanges(current,changes);return updated;
        });
        if(updated!==undefined){
          const refreshed=imageLines(updated);const byOffset=new Map(refreshed.map(r=>[r.from,r]));
          for(const other of session.refs){
            // Reading view only commits a single embed replacement. Adjust sibling refs by its
            // exact offset delta; never guess when an unrelated external edit has happened.
            const delta=changes.reduce((n,c)=>n+(c.to<=other.row.from?c.insert.length-(c.to-c.from):0),0);
            const next=byOffset.get(other.row.from+delta);
            if(next&&(other===ref||next.text===other.row.text))other.row=next;
          }
          session.text=updated;session.rows=refreshed;
        }
      }};
      session.refs.add(ref);
      const parent=im.parentElement,frame=this.frame(parent,ref);parent.insertBefore(frame,im);const wasDraggable=im.getAttribute("draggable");im.draggable=false;im.classList.add("il-image");frame.appendChild(im);
      const cleanup=this.controls(frame,im,ref);
      child.onUndo(()=>{session.refs.delete(ref);cleanup();im.classList.remove("il-image");im.style.removeProperty("--il-width");im.style.removeProperty("--il-height");if(wasDraggable===null)im.removeAttribute("draggable");else im.setAttribute("draggable",wasDraggable);if(frame.parentNode)frame.replaceWith(im)});
    }
  }
  frame(host:HTMLElement,ref:Ref){
    const frame=add(host,"span","il-frame"+(ref.live?" il-live":" il-reading"));
    frame.setAttribute("role","group");frame.setAttribute("aria-label","Image block: "+ref.source.name);
    return frame;
  }
  controls(frame:HTMLElement,im:HTMLImageElement,ref:Ref){
    displaySize(im,ref.row);
    ref.repaint=()=>{if(!ref.active())return;im.src=ref.source.url;im.alt=ref.row.embed.alt||ref.source.name;frame.setAttribute("aria-label","Image block: "+ref.source.name);displaySize(im,ref.row)};
    const doc=frame.ownerDocument,win=doc.defaultView!;
    let floating:HTMLElement|undefined;
    const compact=()=>{
      const box=frame.getBoundingClientRect(),small=box.width<180||box.height<85;
      frame.classList.toggle("il-compact",small);return small;
    };
    const place=()=>{
      if(!floating)return;
      if(!frame.isConnected){setOpen(false);return}
      const box=frame.getBoundingClientRect(),w=floating.offsetWidth,h=floating.offsetHeight;
      floating.style.left=Math.max(6,Math.min(box.left,win.innerWidth-w-6))+"px";
      floating.style.top=Math.max(6,Math.min(box.bottom+h+8<win.innerHeight?box.bottom+4:box.top-h-4,win.innerHeight-h-6))+"px";
    };
    const outside=(e:PointerEvent)=>{const t=e.target as Node;if(!frame.contains(t)&&!floating?.contains(t))setOpen(false)};
    const removeFloating=()=>{
      if(!floating)return;
      frame.appendChild(tray);floating.remove();floating=undefined;
      doc.removeEventListener("pointerdown",outside,true);win.removeEventListener("resize",place);win.removeEventListener("scroll",place,true);
    };
    const menu=button(frame,"Show image tools","ellipsis",()=>setOpen(!frame.classList.contains("il-open")),"il-menu");
    const setOpen=(show:boolean)=>{
      frame.classList.toggle("il-open",show);frame.classList.toggle("il-closed",!show);menu.setAttribute("aria-expanded",String(show));
      if(show&&compact()){
        if(!floating){floating=add(doc.body,"div","il-frame il-floating il-open");floating.appendChild(tray);doc.addEventListener("pointerdown",outside,true);win.addEventListener("resize",place);win.addEventListener("scroll",place,true)}
        place();
      }else removeFloating();
    };
    frame.addEventListener("pointerenter",compact);
    im.addEventListener("load",compact);
    frame.addEventListener("pointerleave",()=>frame.classList.remove("il-closed"));
    menu.setAttribute("aria-expanded","false");
    const tray=add(frame,"span","il-tray");tray.setAttribute("role","group");tray.setAttribute("aria-label","Image editing tools");
    const escape=(e:KeyboardEvent)=>{
      if(e.key==="Escape"&&(frame.classList.contains("il-open")||frame.matches(":hover")||tray.contains(doc.activeElement))){
        e.preventDefault();e.stopPropagation();setOpen(false);menu.focus();
      }
    };
    frame.addEventListener("keydown",escape);tray.addEventListener("keydown",escape);
    for(const [action,icon,tool] of [["Crop image","crop","crop"],["Draw on image","pencil","ink"],["Add text box","type","text"]] as const){
      button(tray,action,icon,()=>{this.modal?.close();const expected=ref.snapshot();
        this.modal=new ImageEditor(this.app,ref.source,tool,image=>this.persist(ref,expected,image));this.modal.open();setOpen(false);
      });
    }
    add(tray,"span","il-divider");
    button(tray,"Copy image","copy",()=>safe(()=>this.clip(frame,ref,false)));
    let cleanupDrag=()=>{};
    if(ref.live){
      button(tray,"Cut image block","scissors",()=>safe(()=>this.clip(frame,ref,true)));
      const drag=button(tray,"Move image block (drag or use arrow keys)","grip-vertical",()=>{},"il-grip");
      cleanupDrag=this.drag(drag,ref);
    }
    const resizer=button(frame,"Resize image (hold and drag or use arrow keys)","move-diagonal-2",()=>{},"il-resize");
    const cleanupResize=this.resize(resizer,im,ref);
    return ()=>{cleanupDrag();cleanupResize();removeFloating()};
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
    if(!ref.active()||ref.snapshot()!==expected||expected.slice(ref.row.from,ref.row.to)!==ref.row.text)throw new Error("The note changed. Reopen the image editor to save.");
    const base=ref.attachment.basename.replace(/[\\/:*?"<>|#%[\]]/g,"-").slice(0,75)||"image";
    const suffix=typeof crypto.randomUUID==="function"?crypto.randomUUID().slice(0,8):crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8,"0");
    const name=base+"-loom-"+suffix+".png";
    const path=normalizePath(await this.app.fileManager.getAvailablePathForAttachment(name,ref.note.path));
    const file=await this.app.vault.createBinary(path,await blob.arrayBuffer());
    const local=relativeToNote(ref.note,file);
    try{await ref.apply(expected,[{from:ref.row.from,to:ref.row.to,insert:ref.row.embed.retarget(local)}])}
    catch(e){throw new Error("Kept the edited copy at "+file.path+". Couldn't update the note: "+errorText(e))}
    if(!ref.live&&ref.active()){
      ref.attachment=file;ref.source={url:this.app.vault.getResourcePath(file),name:file.name};ref.repaint?.();
    }
    new Notice("Edited copy saved. Original kept.");
  }
  private resize(btn:HTMLButtonElement,im:HTMLImageElement,ref:Ref){
    const win=btn.ownerDocument.defaultView!;
    const width=()=>Math.round(im.getBoundingClientRect().width);
    const clamp=(w:number)=>Math.round(Math.max(48,Math.min(8192,w)));
    let pending=false;
    async function commit(w:number,expected:string){
      const row=ref.row;
      if(!ref.active()||expected.slice(row.from,row.to)!==row.text)throw new Error("The image block moved. Try again.");
      pending=true;
      try{
        await ref.apply(expected,[{from:row.from,to:row.to,insert:row.embed.sized(clamp(w))}]);
        // Reading View may keep the same rendered node until Obsidian reprocesses it.
        if(ref.active())displaySize(im,ref.row);
      }finally{pending=false}
    }
    type ResizeDrag={id:number;x:number;y:number;start:number;next:number;base:string;ready:boolean;timer?:number};
    let dg:ResizeDrag|undefined;
    const release=(id:number)=>{if(btn.hasPointerCapture(id))btn.releasePointerCapture(id)};
    const restore=()=>displaySize(im,ref.row);
    const finish=(id:number,apply:boolean)=>{
      const d=dg;if(!d||d.id!==id)return;dg=undefined;win.clearTimeout(d.timer);btn.classList.remove("il-resizing");release(id);
      if(apply&&d.ready&&Math.abs(d.next-d.start)>=2)safe(async()=>{try{await commit(d.next,d.base)}catch(e){restore();throw e}});
      else restore();
    };
    btn.addEventListener("pointerdown",e=>{
      if(e.button!==0||dg||pending||!width()||!ref.active()||ref.view?.state.readOnly)return;e.preventDefault();e.stopPropagation();btn.setPointerCapture(e.pointerId);
      const start=width();
      const d:ResizeDrag={id:e.pointerId,x:e.clientX,y:e.clientY,start,next:start,base:ref.snapshot(),ready:e.pointerType!=="touch"};
      dg=d;if(!d.ready)d.timer=win.setTimeout(()=>{if(dg===d){d.ready=true;btn.classList.add("il-resizing")}},175);else btn.classList.add("il-resizing");
    });
    const update=(e:PointerEvent)=>{
      const d=dg;if(!d||e.pointerId!==d.id)return;
      const dx=e.clientX-d.x,dy=e.clientY-d.y;
      if(!d.ready){if(Math.hypot(dx,dy)>12)finish(e.pointerId,false);return}
      const ratio=im.naturalHeight?im.naturalWidth/im.naturalHeight:1;
      d.next=clamp(d.start+(Math.abs(dx)>Math.abs(dy)?dx:dy*Math.min(ratio,3)));
      im.style.setProperty("--il-height","auto");im.style.setProperty("--il-width",d.next+"px");
    };
    btn.addEventListener("pointermove",update);
    btn.addEventListener("pointerup",e=>{update(e);finish(e.pointerId,true)});btn.addEventListener("pointercancel",e=>finish(e.pointerId,false));btn.addEventListener("lostpointercapture",e=>finish(e.pointerId,false));
    btn.addEventListener("keydown",e=>{
      if(e.key==="Escape"&&dg){e.preventDefault();e.stopPropagation();finish(dg.id,false);return}
      if(!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;
      e.preventDefault();e.stopPropagation();if(pending||dg||ref.view?.state.readOnly)return;
      const d=["ArrowRight","ArrowDown"].includes(e.key)?1:-1;
      safe(()=>commit((ref.row.embed.width||width())+d*(e.shiftKey?48:12),ref.snapshot()));
    });
    return ()=>{if(dg)finish(dg.id,false)};
  }
  private drag(btn:HTMLButtonElement,ref:Ref){
    const view=ref.view!;const win=btn.ownerDocument.defaultView!;
    let d:{id:number;line:HTMLElement;snapshot:string;document:Text;y:number;x:number;at:number|null;raf:number;lastAt?:number;valid?:boolean}|undefined;
    const attempt=(snapshot:string,at:number)=>safe(async()=>{if(!safeDrop(snapshot,at))return;const changes=moveLine(snapshot,ref.row,at);if(changes.length)await ref.apply(snapshot,changes)});
    const update=()=>{
      if(!d)return;if(!ref.active()||!btn.isConnected||view.state.doc!==d.document){cancel();return}const {x,y,line}=d;const box=view.scrollDOM.getBoundingClientRect();
      const scroll=y<box.top+42?-11:y>box.bottom-42?11:0;if(scroll)view.scrollDOM.scrollTop+=scroll;
      const yy=Math.max(box.top+2,Math.min(box.bottom-2,y));
      const p=view.posAtCoords({x:Math.max(box.left+10,Math.min(box.right-12,x)),y:yy},false);
      if(p!=null){
        const logical=view.state.doc.lineAt(p),block=view.lineBlockAt(p),top=view.documentTop;
        const after=yy>top+(block.top+block.bottom)/2;
        const at=after?(logical.number<view.state.doc.lines?view.state.doc.line(logical.number+1).from:view.state.doc.length):logical.from;
        if(d.lastAt!==at){d.lastAt=at;d.valid=safeDrop(d.snapshot,at)}
        d.at=d.valid?at:null;
        line.hidden=d.at===null;line.style.top=Math.max(box.top,Math.min(box.bottom-2,top+(after?block.bottom:block.top)))+"px";line.style.left=box.left+12+"px";line.style.width=Math.max(0,box.width-24)+"px";
      }else{d.at=null;line.hidden=true}
      if(d)d.raf=win.requestAnimationFrame(update);
    };
    btn.addEventListener("pointerdown",e=>{
      if(e.button!==0||d||view.state.readOnly)return;e.preventDefault();e.stopPropagation();
      btn.setPointerCapture(e.pointerId);
      const line=add(btn.ownerDocument.body,"div","il-drop-indicator");line.hidden=true;
      d={id:e.pointerId,line,snapshot:ref.snapshot(),document:view.state.doc,x:e.clientX,y:e.clientY,at:null,raf:0};update();
    });
    btn.addEventListener("pointermove",e=>{if(!d||d.id!==e.pointerId)return;d.y=e.clientY;d.x=e.clientX});
    const cancel=(go=false)=>{
      const active=d;if(!active)return;d=undefined;win.cancelAnimationFrame(active.raf);active.line.remove();
      if(btn.hasPointerCapture(active.id))btn.releasePointerCapture(active.id);
      if(go&&active.at!==null)attempt(active.snapshot,active.at);
    };
    const end=(e:PointerEvent,go:boolean)=>{
      if(!d||d.id!==e.pointerId)return;
      if(go){d.y=e.clientY;d.x=e.clientX;win.cancelAnimationFrame(d.raf);update()}
      cancel(go);
    };
    btn.addEventListener("pointerup",e=>end(e,true));btn.addEventListener("pointercancel",e=>end(e,false));btn.addEventListener("lostpointercapture",e=>end(e,false));
    btn.addEventListener("keydown",e=>{
      if(e.key==="Escape"&&d){e.preventDefault();e.stopPropagation();cancel();return}
      if(!["ArrowUp","ArrowDown"].includes(e.key))return;
      e.preventDefault();e.stopPropagation();const snapshot=ref.snapshot();const at=adjacentDrop(snapshot,ref.row,e.key==="ArrowUp"?-1:1);
      if(at!==null)attempt(snapshot,at);
    });
    return ()=>cancel();
  }
}
function relativeToNote(note:TFile,file:TFile){
  const a=note.path.split("/").slice(0,-1),b=file.path.split("/");
  while(a.length&&b.length&&a[0]===b[0]){a.shift();b.shift()}
  return ((a.length?"../".repeat(a.length):"./")+b.join("/"));
}
