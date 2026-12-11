import {StateField} from "@codemirror/state";
export const editorInfoField=StateField.define({create:()=>globalThis.noteInfo,update:v=>v});
export const editorLivePreviewField=StateField.define({create:()=>true,update:v=>v});
export class TFile {constructor(path){this.path=path;this.name=path.split("/").pop();this.basename=this.name.replace(/\.[^.]+$/,"");this.parent={path:path.slice(0,Math.max(path.lastIndexOf("/"),0))};}}
export class Plugin {
  constructor(app){this.app=app;this.extensions=[];}
  registerEditorExtension(ex){this.extensions.push(...ex);}
  registerMarkdownPostProcessor(fn){this.post=fn;}
  register(){} registerEvent(){}
}
export class MarkdownRenderChild{constructor(el){this.containerEl=el}}
export class Notice{constructor(text){globalThis.notices.push(text)}}
export class Modal {
  constructor(app){this.app=app;this.modalEl=document.createElement("div");this.modalEl.className="modal";
    this.titleEl=document.createElement("h2");this.titleEl.setText=function(s){this.textContent=s};
    this.contentEl=document.createElement("div");this.contentEl.className="modal-content";this.contentEl.empty=function(){this.replaceChildren()};
    this.modalEl.append(this.titleEl,this.contentEl);this.scope={register(){}};}
  open(){document.body.append(this.modalEl);this.onOpen()}
  close(){this.onClose();this.modalEl.remove();}
}
export function setIcon(el,name){el.dataset.icon=name;el.textContent="•"}
export const normalizePath=s=>s;
