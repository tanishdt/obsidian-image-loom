import {App, Modal, Notice, setIcon} from "obsidian";
export const add=<K extends keyof HTMLElementTagNameMap>(parent:HTMLElement,tag:K,cls="",text=""):HTMLElementTagNameMap[K]=>{
  const el=parent.ownerDocument.createElement(tag);el.className=cls;if(text)el.textContent=text;parent.appendChild(el);return el;
};
export function button(parent:HTMLElement,label:string,icon:string,fn:()=>void,cls=""){
  const b=add(parent,"button","il-btn "+cls);b.type="button";b.title=label;b.setAttribute("aria-label",label);setIcon(b,icon);b.addEventListener("click",e=>{e.stopPropagation();fn()});return b;
}
type Point={x:number;y:number};
type Rect=Point&{w:number;h:number};
type Mark={kind:"ink"; pts:Point[]; color:string; size:number}|{kind:"text"; p:Point; text:string; color:string; size:number};
type Model={marks:Mark[];crop?:Rect};
type Tool="select"|"crop"|"ink"|"text";
export type Source={url:string;name:string};
export const loadImage=(doc:Document,url:string)=>new Promise<HTMLImageElement>((res,rej)=>{
  const im=doc.createElement("img");im.onload=()=>res(im);im.onerror=()=>rej(new Error("Could not open this attachment."));im.src=url;
});
const encode=(canvas:HTMLCanvasElement)=>new Promise<Blob>((res,rej)=>canvas.toBlob(b=>b?res(b):rej(new Error("Could not encode the image.")),"image/png"));
export function outputSize(w:number,h:number){
  if(!(w>0&&h>0&&Number.isFinite(w)&&Number.isFinite(h)))throw new Error("Invalid image dimensions.");
  const s=Math.min(1,8192/w,8192/h,Math.sqrt(20_000_000/w/h));return {w:Math.max(1,Math.floor(w*s)),h:Math.max(1,Math.floor(h*s))};
}
function canvasFor(doc:Document,w:number,h:number){
  const cv=doc.createElement("canvas"),s=outputSize(w,h);cv.width=s.w;cv.height=s.h;
  const ctx=cv.getContext("2d");if(!ctx)throw new Error("Canvas is unavailable.");
  ctx.scale(s.w/w,s.h/h);return {cv,ctx};
}
export async function imagePNG(doc:Document,src:Source){
  const im=await loadImage(doc,src.url),{cv,ctx}=canvasFor(doc,im.naturalWidth,im.naturalHeight);
  ctx.drawImage(im,0,0);return encode(cv);
}
// Marks are treated as immutable except for the active gesture, which owns its new
// mark or a cloned text mark. History can therefore share finished geometry safely.
const clone=(m:Model):Model=>({marks:m.marks.slice(),crop:m.crop&&{...m.crop}});
function sameModel(a:Model,b:Model){
  if(a.marks.length!==b.marks.length)return false;
  const ar=a.crop,br=b.crop;if(!!ar!==!!br||ar&&br&&(ar.x!==br.x||ar.y!==br.y||ar.w!==br.w||ar.h!==br.h))return false;
  return a.marks.every((m,i)=>{const n=b.marks[i];return m===n||m.kind==="text"&&n.kind==="text"&&m.text===n.text&&m.color===n.color&&m.size===n.size&&m.p.x===n.p.x&&m.p.y===n.p.y})
}
const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(max,n));
const rect=(a:Point,b:Point):Rect=>({x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(a.x-b.x),h:Math.abs(a.y-b.y)});
function font(ctx:CanvasRenderingContext2D,size:number){ctx.font=size+"px system-ui, sans-serif";ctx.textBaseline="top"}
function markBounds(ctx:CanvasRenderingContext2D,m:Extract<Mark,{kind:"text"}>):Rect{
  font(ctx,m.size); const lines=m.text.split("\n");
  return {...m.p,w:Math.max(m.size,...lines.map(l=>ctx.measureText(l).width)),h:lines.length*m.size*1.25};
}
function inside(r:Rect,p:Point,pad=0){return p.x>=r.x-pad&&p.x<=r.x+r.w+pad&&p.y>=r.y-pad&&p.y<=r.y+r.h+pad}
function drawMarks(ctx:CanvasRenderingContext2D,marks:Mark[]){
  for(const m of marks){
    ctx.fillStyle=m.color;ctx.strokeStyle=m.color;
    if(m.kind==="text"){
      font(ctx,m.size);m.text.split("\n").forEach((s,i)=>ctx.fillText(s,m.p.x,m.p.y+i*m.size*1.25));
    }else{
      if(!m.pts.length)continue;
      ctx.lineWidth=m.size;ctx.lineCap="round";ctx.lineJoin="round";ctx.beginPath();
      const [f,...rest]=m.pts;if(!rest.length){ctx.arc(f.x,f.y,m.size/2,0,Math.PI*2);ctx.fill()}
      else{ctx.moveTo(f.x,f.y);for(const p of rest)ctx.lineTo(p.x,p.y);ctx.stroke()}
    }
  }
}
export class ImageEditor extends Modal{
  private im?:HTMLImageElement;private canvas!:HTMLCanvasElement;private stage!:HTMLElement;private panel!:HTMLElement;
  private field!:HTMLTextAreaElement;private status!:HTMLElement;private color!:HTMLInputElement;private size!:HTMLInputElement;
  private undo!:HTMLButtonElement;private redo!:HTMLButtonElement;private save!:HTMLButtonElement;
  private tools=new Map<Tool,HTMLButtonElement>();private mode:Tool;private model:Model={marks:[]};
  private past:Model[]=[];private future:Model[]=[];private selected=-1;private pending?:Point;
  private down?:{point:Point;before:Model;id:number;offset?:Point;corner?:string};private tentative?:Rect;
  private observer?:ResizeObserver;private isClosed=false;private busy=false;private previewScale=1;
  private background?:HTMLCanvasElement;private drawFrame?:number;private selectedSize?:number;private selectedSlider?:string;
  constructor(app:App,private src:Source,initial:Tool,private persist:(image:Blob)=>Promise<void>){super(app);this.mode=initial}
  onOpen(){
    this.modalEl.classList.add("il-modal");this.titleEl.setText("Image Loom");
    const base=this.contentEl, bar=add(base,"div","il-editor-tools");
    const tools:[Tool,string,string][]=[["select","Select / move text","mouse-pointer-2"],["crop","Crop","crop"],["ink","Draw","pencil"],["text","Add text","type"]];
    for(const [k,label,icon]of tools)this.tools.set(k,button(bar,label,icon,()=>this.selectTool(k)));
    add(bar,"span","il-divider");
    const col=add(bar,"label","il-input-label");add(col,"span","","Color");this.color=add(col,"input");this.color.type="color";this.color.value="#ed3d75";
    const sz=add(bar,"label","il-input-label");add(sz,"span","","Size");this.size=add(sz,"input");this.size.type="range";this.size.min="1";this.size.max="72";this.size.value="7";this.size.setAttribute("aria-label","Stroke thickness or text size");
    this.undo=button(bar,"Undo","undo-2",()=>this.history(this.past,this.future));this.redo=button(bar,"Redo","redo-2",()=>this.history(this.future,this.past));
    button(bar,"Clear crop","scan",()=>{if(this.busy||this.down||!this.model.crop)return;this.checkpoint();delete this.model.crop;this.draw()});
    this.stage=add(base,"div","il-stage");this.canvas=add(this.stage,"canvas");this.canvas.setAttribute("aria-label","Image workspace");
    this.canvas.addEventListener("pointerdown",e=>this.pointerDown(e));this.canvas.addEventListener("pointermove",e=>this.move(e));
    this.canvas.addEventListener("pointerup",e=>this.up(e));this.canvas.addEventListener("pointercancel",e=>{if(this.down?.id===e.pointerId)this.cancelGesture()});this.canvas.addEventListener("lostpointercapture",e=>{if(this.down?.id===e.pointerId)this.cancelGesture()});
    this.panel=add(base,"div","il-text-panel");this.panel.hidden=true;this.field=add(this.panel,"textarea");this.field.placeholder="Type your annotation…";this.field.setAttribute("aria-label","Text annotation");this.field.maxLength=500;
    const panelButtons=add(this.panel,"div","il-panel-buttons");
    const apply=add(panelButtons,"button","","Apply text");apply.type="button";apply.addEventListener("click",()=>this.applyText());
    button(panelButtons,"Remove selected text","trash-2",()=>{if(this.busy||this.down||this.selected<0)return;this.checkpoint();this.model.marks.splice(this.selected,1);this.selected=-1;this.pending=undefined;this.panel.hidden=true;this.draw()});
    button(panelButtons,"Close text controls","x",()=>{if(this.busy||this.down)return;this.selected=-1;this.pending=undefined;this.panel.hidden=true;this.draw()});
    const footer=add(base,"div","il-footer");this.status=add(footer,"span","il-status","Loading attachment…");this.status.setAttribute("role","status");
    this.save=add(footer,"button","mod-cta","Save edited copy");this.save.type="button";this.save.disabled=true;
    this.save.addEventListener("click",()=>void this.saveCopy());
    this.scope.register(["Mod"],"z",e=>{if(e.target===this.field)return;this.history(this.past,this.future);return false});
    this.scope.register(["Mod","Shift"],"z",e=>{if(e.target===this.field)return;this.history(this.future,this.past);return false});
    const doc=base.ownerDocument;
    void loadImage(doc,this.src.url).then(im=>{if(this.isClosed)return;this.im=im;this.save.disabled=false;this.selectTool(this.mode);this.observer=new ResizeObserver(()=>this.fit());this.observer.observe(this.stage);this.fit()}).catch(e=>{if(!this.isClosed)this.status.textContent=e.message});
  }
  onClose(){
    this.isClosed=true;this.observer?.disconnect();this.cancelDraw();this.background=undefined;this.im=undefined;this.down=undefined;this.contentEl.empty();
  }
  private selectTool(mode:Tool){
    if(this.busy||this.down)return;
    // Preserve a text draft when deliberately switching tools; Close text controls is discard.
    this.flushText();
    this.mode=mode;this.selected=-1;this.pending=undefined;this.panel.hidden=true;this.canvas.dataset.tool=mode;
    this.tools.forEach((b,k)=>b.setAttribute("aria-pressed",String(k===mode)));
    this.status.textContent=({select:"Tap a text box to edit it, or drag it to move it.",crop:"Drag a crop rectangle, or adjust a corner. The shaded area will be trimmed.",ink:"Drag to draw. Use Color and Size to change your brush.",text:"Tap the image to place a text box, then enter your text."})[mode];
    if(mode==="text")this.size.value="24";
    if(mode==="ink")this.size.value="7";
    this.draw();
  }
  private fit(){
    if(!this.im)return;
    const ww=this.stage.clientWidth-12,wh=Math.min((this.stage.ownerDocument.defaultView?.innerHeight||800)*.54,660);
    if(ww<=0)return;
    this.previewScale=Math.min(1,ww/this.im.naturalWidth,wh/this.im.naturalHeight);
    const cssW=Math.max(1,Math.round(this.im.naturalWidth*this.previewScale)),cssH=Math.max(1,Math.round(this.im.naturalHeight*this.previewScale));
    const dpi=Math.min(2,this.stage.ownerDocument.defaultView?.devicePixelRatio||1);
    const w=Math.round(cssW*dpi),h=Math.round(cssH*dpi);
    if(this.canvas.style.width===cssW+"px"&&this.canvas.style.height===cssH+"px"&&this.canvas.width===w&&this.canvas.height===h&&this.background)return;
    this.canvas.style.width=cssW+"px";this.canvas.style.height=cssH+"px";
    this.canvas.width=w;this.canvas.height=h;
    // Decode/scale the source once per preview size rather than every pointer event.
    this.background=this.canvas.ownerDocument.createElement("canvas");this.background.width=w;this.background.height=h;
    this.background.getContext("2d")?.drawImage(this.im,0,0,w,h);this.draw();
  }
  private cancelDraw(){const win=this.canvas?.ownerDocument.defaultView;if(this.drawFrame!==undefined)win?.cancelAnimationFrame(this.drawFrame);this.drawFrame=undefined}
  private scheduleDraw(){
    if(this.drawFrame!==undefined||this.isClosed)return;
    this.drawFrame=this.canvas.ownerDocument.defaultView!.requestAnimationFrame(()=>{this.drawFrame=undefined;this.draw()});
  }
  private draw(){
    this.cancelDraw();
    if(this.isClosed)return;
    this.undo.disabled=!this.past.length;this.redo.disabled=!this.future.length;
    if(!this.im)return;const ctx=this.canvas.getContext("2d");if(!ctx)return;
    ctx.setTransform(this.canvas.width/this.im.naturalWidth,0,0,this.canvas.height/this.im.naturalHeight,0,0);
    ctx.clearRect(0,0,this.im.naturalWidth,this.im.naturalHeight);
    ctx.drawImage(this.background||this.im,0,0,this.im.naturalWidth,this.im.naturalHeight);drawMarks(ctx,this.model.marks);
    const crop=this.tentative||this.model.crop,unit=1/this.previewScale;
    if(crop){
      ctx.fillStyle="#0008";ctx.beginPath();ctx.rect(0,0,this.im.naturalWidth,this.im.naturalHeight);ctx.rect(crop.x,crop.y,crop.w,crop.h);ctx.fill("evenodd");
      ctx.strokeStyle="#fff";ctx.lineWidth=unit;ctx.strokeRect(crop.x,crop.y,crop.w,crop.h);
      if(this.mode==="crop")for(const k of this.corners(crop)){ctx.fillStyle="#fff";ctx.fillRect(k.x-4*unit,k.y-4*unit,8*unit,8*unit)}
    }
    const sel=this.model.marks[this.selected];
    if(sel?.kind==="text"){const r=markBounds(ctx,sel);ctx.save();ctx.strokeStyle="#74adff";ctx.lineWidth=unit;ctx.setLineDash([4*unit,3*unit]);ctx.strokeRect(r.x,r.y,r.w,r.h);ctx.restore()}
  }
  private corners(r:Rect){return [{x:r.x,y:r.y,k:"nw"},{x:r.x+r.w,y:r.y,k:"ne"},{x:r.x,y:r.y+r.h,k:"sw"},{x:r.x+r.w,y:r.y+r.h,k:"se"}]}
  private point(e:PointerEvent):Point{
    const r=this.canvas.getBoundingClientRect(),im=this.im!;
    return {x:clamp((e.clientX-r.left)*im.naturalWidth/r.width,0,im.naturalWidth),y:clamp((e.clientY-r.top)*im.naturalHeight/r.height,0,im.naturalHeight)};
  }
  private pointerDown(e:PointerEvent){
    if(!this.im||this.busy||this.down||e.button!==0||!this.canvas.clientWidth||!this.canvas.clientHeight)return;e.preventDefault();
    const p=this.point(e);
    if(this.mode==="text"){
      this.flushText();this.selected=-1;this.pending=p;this.selectedSize=undefined;this.selectedSlider=undefined;this.field.value="";this.panel.hidden=false;this.field.focus();this.draw();return;
    }
    this.down={point:p,before:clone(this.model),id:e.pointerId};this.canvas.setPointerCapture(e.pointerId);
    if(this.mode==="crop"&&this.model.crop){
      const old=this.model.crop,hit=this.corners(old).find(k=>Math.hypot(k.x-p.x,k.y-p.y)<15/this.previewScale);
      if(hit){this.down.corner=hit.k;this.down.point={x:hit.k.endsWith("w")?old.x+old.w:old.x,y:hit.k.startsWith("n")?old.y+old.h:old.y}}
    }
    if(this.mode==="ink")this.model.marks.push({kind:"ink",pts:[p],color:this.color.value,size:this.markSize()});
    if(this.mode==="select"){
      this.flushText();
      // A draft commit may change the marks after the pointer-down checkpoint.
      this.down.before=clone(this.model);
      this.selected=-1;this.pending=undefined;this.panel.hidden=true;
      const ctx=this.canvas.getContext("2d")!;
      for(let i=this.model.marks.length-1;i>=0;i--){
        const m=this.model.marks[i];if(m.kind!=="text"||!inside(markBounds(ctx,m),p,6/this.previewScale))continue;
        this.selected=i;this.down.offset={x:p.x-m.p.x,y:p.y-m.p.y};this.field.value=m.text;this.color.value=m.color;
        this.size.value=String(clamp(Math.round(m.size*this.previewScale),1,72));this.selectedSlider=this.size.value;this.selectedSize=m.size;
        // Own this mark before moving it; undo snapshots share completed marks.
        this.model.marks[i]={...m,p:{...m.p}};this.panel.hidden=false;break;
      }
    }
    this.draw();
  }
  private move(e:PointerEvent){
    if(!this.down||this.down.id!==e.pointerId)return;
    const p=this.point(e),a=this.down.point;
    if(this.mode==="crop")this.tentative=rect(a,p);
    else if(this.mode==="ink"){this.inkPoint(p)}
    else if(this.mode==="select"&&this.down.offset){
      const m=this.model.marks[this.selected];if(m?.kind==="text")m.p={x:clamp(p.x-this.down.offset.x,0,this.im!.naturalWidth-1),y:clamp(p.y-this.down.offset.y,0,this.im!.naturalHeight-1)};
    }
    this.scheduleDraw();
  }
  private inkPoint(p:Point,final=false){
    const m=this.model.marks[this.model.marks.length-1];if(m?.kind!=="ink")return;
    const last=m.pts[m.pts.length-1];
    if(last&&Math.hypot(p.x-last.x,p.y-last.y)<(final?0.1:0.6)/this.previewScale)return;
    if(m.pts.length>=20000)m.pts=m.pts.filter((_,i)=>i%2===0||i===m.pts.length-1);
    m.pts.push(p);
  }
  private up(e:PointerEvent){
    if(!this.down||e.pointerId!==this.down.id)return;
    const before=this.down.before;
    if(this.mode==="ink")this.inkPoint(this.point(e),true);
    if(this.mode==="select"&&this.down.offset)this.move(e);
    if(this.mode==="crop"){
      const r=rect(this.down.point,this.point(e));
      if(r.w>=2&&r.h>=2&&r.w*this.previewScale>=4&&r.h*this.previewScale>=4)this.model.crop=r;
    }
    this.down=undefined;this.tentative=undefined;
    if(this.canvas.hasPointerCapture(e.pointerId))this.canvas.releasePointerCapture(e.pointerId);
    if(!sameModel(before,this.model))this.checkpoint(before);this.draw();
  }
  private cancelGesture(){
    if(this.down){const id=this.down.id;this.model=this.down.before;this.down=undefined;if(this.canvas.hasPointerCapture(id))this.canvas.releasePointerCapture(id)}
    this.tentative=undefined;this.selected=-1;this.pending=undefined;this.panel.hidden=true;this.draw();
  }
  private markSize(){return Number(this.size.value)/this.previewScale}
  private flushText(){
    if(!this.panel.hidden&&(this.field.value.trim()||this.model.marks[this.selected]?.kind==="text"))this.applyText();
  }
  private applyText(){
    if(this.busy)return;
    const text=this.field.value.trim(),old=this.model.marks[this.selected];
    if(!text){if(old?.kind==="text"){this.checkpoint();this.model.marks.splice(this.selected,1);this.selected=-1;this.pending=undefined;this.panel.hidden=true;this.draw()}return}
    if(!this.pending&&old?.kind!=="text")return;
    const size=old?.kind==="text"&&this.selectedSlider===this.size.value&&this.selectedSize!==undefined?this.selectedSize:this.markSize();
    const m:Mark={kind:"text",p:old?.kind==="text"?old.p:this.pending!,text,size,color:this.color.value};
    if(old?.kind!=="text"||old.text!==m.text||old.color!==m.color||old.size!==m.size){this.checkpoint();
      if(old?.kind==="text")this.model.marks[this.selected]=m;else{this.selected=this.model.marks.length;this.model.marks.push(m)}
    }
    this.pending=undefined;this.panel.hidden=true;this.mode="select";this.canvas.dataset.tool=this.mode;this.tools.forEach((b,k)=>b.setAttribute("aria-pressed",String(k===this.mode)));this.status.textContent="Text added. Drag to reposition it.";this.draw();
  }
  private checkpoint(base=clone(this.model)){this.past.push(base);if(this.past.length>30)this.past.shift();this.future=[]}
  private history(a:Model[],b:Model[]){
    if(this.busy||this.down||!a.length)return;b.push(clone(this.model));this.model=a.pop()!;this.selected=-1;this.pending=undefined;this.panel.hidden=true;this.draw();
  }
  private async saveCopy(){
    if(!this.im||this.busy||this.down)return;
    this.flushText();
    this.busy=true;const controls=[...this.contentEl.querySelectorAll<HTMLInputElement|HTMLButtonElement|HTMLTextAreaElement>("button,input,textarea")];const wasDisabled=controls.map(c=>c.disabled);controls.forEach(c=>c.disabled=true);this.status.textContent="Saving a new attachment…";
    try{
      const crop=this.model.crop;
      const r=crop?{x:Math.round(crop.x),y:Math.round(crop.y),w:Math.max(1,Math.round(crop.x+crop.w)-Math.round(crop.x)),h:Math.max(1,Math.round(crop.y+crop.h)-Math.round(crop.y))}:{x:0,y:0,w:this.im.naturalWidth,h:this.im.naturalHeight};
      const {cv,ctx}=canvasFor(this.canvas.ownerDocument,r.w,r.h);ctx.translate(-r.x,-r.y);
      ctx.drawImage(this.im,0,0);drawMarks(ctx,this.model.marks);
      await this.persist(await encode(cv));if(!this.isClosed)this.close();
    }catch(e){const msg=e instanceof Error?e.message:String(e);if(!this.isClosed){this.status.textContent=msg;this.save.disabled=false}new Notice(msg)}
    finally{this.busy=false;if(!this.isClosed){controls.forEach((c,i)=>c.disabled=wasDisabled[i]);this.draw()}}
  }
}
