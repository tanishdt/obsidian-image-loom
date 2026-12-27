"""Regression coverage for bugs found in the 0.1.1 audit. Uses real CodeMirror,
Chromium pointer/keyboard events/canvas, and a disposable in-memory Obsidian fixture."""
import os
import pathlib
from playwright.sync_api import sync_playwright, expect
root=pathlib.Path(__file__).parent
url=(root/"fixture.html").as_uri()
passed=[]
def check(name):
    passed.append(name)
    print("PASS",name,flush=True)
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),args=["--no-sandbox","--disable-dev-shm-usage"])
    page=b.new_page(viewport={"width":1000,"height":850})
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    def load():
        page.goto(url)
        expect(page.locator("#live .il-frame")).to_have_count(1)
        expect(page.locator("#reading .il-frame")).to_have_count(1)
    def modal_from(frame,name):
        frame.locator("img").hover()
        frame.get_by_role("button",name=name,exact=True).click()
        expect(page.locator(".il-modal").get_by_role("button",name="Save edited copy")).to_be_enabled()
        return page.locator(".il-modal")
    def click_canvas(modal,x,y):
        r=modal.locator("canvas").bounding_box()
        page.mouse.click(r["x"]+x,r["y"]+y)
    def drag_canvas(modal,x,y,tx,ty,steps=10):
        r=modal.locator("canvas").bounding_box()
        page.mouse.move(r["x"]+x,r["y"]+y)
        page.mouse.down()
        page.mouse.move(r["x"]+tx,r["y"]+ty,steps=steps)
        page.mouse.up()
    load()
    reading=page.locator("#reading .il-frame")
    resize=reading.get_by_role("button",name="Resize image",exact=False)
    resize.focus()
    resize.press("ArrowRight")
    expect(reading.locator("img")).to_have_css("width","252px")
    resize.press("ArrowRight")
    expect(reading.locator("img")).to_have_css("width","264px")
    assert "|264]]" in page.evaluate("readText()")
    check("Reading View repeated resize updates visible image and underlying note without refresh")

    # Both repeated embeds in independent rendered sections remain correctly mapped.
    page.evaluate("setReadText('# Heading\\n\\n![[original.png|180]]\\n\\nSome paragraph.\\n\\n![[original.png|230]]')")
    frames=page.locator("#reading .il-frame")
    expect(frames).to_have_count(2)
    first,second=frames.nth(0),frames.nth(1)
    first.get_by_role("button",name="Resize image",exact=False).press("ArrowLeft")
    second.get_by_role("button",name="Resize image",exact=False).press("ArrowRight")
    expect(first.locator("img")).to_have_css("width","168px")
    expect(second.locator("img")).to_have_css("width","242px")
    assert "|168]]" in page.evaluate("readText()") and "|242]]" in page.evaluate("readText()")
    check("Reading siblings share exact committed offsets; duplicate image refs are independent")

    # A second edit on the same mounted Reading image must start from the newly saved image.
    load()
    reading=page.locator("#reading .il-frame")
    modal=modal_from(reading,"Crop image")
    drag_canvas(modal,20,20,220,140)
    modal.get_by_role("button",name="Save edited copy").click()
    expect(modal).to_have_count(0)
    expect(reading.locator("img")).to_have_js_property("naturalWidth",200)
    modal=modal_from(reading,"Crop image")
    drag_canvas(modal,10,10,110,90)
    modal.get_by_role("button",name="Save edited copy").click()
    expect(modal).to_have_count(0)
    assert page.evaluate("savedImage()")["w"]==100
    assert page.evaluate("fileCount()")==3 and "original.png" in page.evaluate("files()")
    check("Reading image reloads newly edited copy, not old source; originals intact")

    # An external edit is never overwritten by a stale Reading widget.
    load()
    reading=page.locator("#reading .il-frame")
    page.evaluate("externalReadEdit(readText()+'\\nExternal edit')")
    reading.get_by_role("button",name="Resize image",exact=False).press("ArrowRight")
    page.wait_for_function("notices.some(n=>n.includes('note changed'))")
    assert "|240]]" in page.evaluate("readText()") and "External edit" in page.evaluate("readText()")
    check("Reading concurrent write conflict preserves external content")

    load()
    live=page.locator("#live .il-frame")
    r=live.get_by_role("button",name="Resize image",exact=False)
    r.focus()
    r.press("ArrowRight")
    expect(live.locator("img")).to_have_css("width","252px")
    r.press("ArrowRight")
    expect(live.locator("img")).to_have_css("width","264px")
    assert "|264]]" in page.evaluate("noteText()")
    page.evaluate("insertPrefix('Before the embed\\n\\n')")
    r.press("ArrowLeft")
    expect(live.locator("img")).to_have_css("width","252px")
    assert "Before the embed" in page.evaluate("noteText()") and "|252]]" in page.evaluate("noteText()")
    check("Live Preview repeated keyboard resizing survives preceding text offset shifts")

    # Explicit close must beat CSS hover/focus.
    menu=live.get_by_role("button",name="Show image tools")
    tray=live.locator(".il-tray")
    menu.click()
    expect(tray).to_be_visible()
    menu.click()
    expect(tray).to_be_hidden()
    menu.click()
    expect(tray).to_be_visible()
    menu.press("Escape")
    expect(tray).to_be_hidden()
    check("Explicit toolbar close and Escape override hover/focus")

    # Cancel in-progress resize without leaving document or visual width altered.
    start=page.evaluate("noteText()")
    r=live.get_by_role("button",name="Resize image",exact=False)
    rb=r.bounding_box()
    page.mouse.move(rb["x"]+10,rb["y"]+10);page.mouse.down()
    page.mouse.move(rb["x"]+80,rb["y"]+10,steps=10)
    r.dispatch_event("pointercancel",{"pointerId":1,"pointerType":"mouse","bubbles":True})
    page.mouse.up()
    expect(live.locator("img")).to_have_css("width","252px")
    assert page.evaluate("noteText()")==start
    check("Canceled resize restores the original visual width and source")

    # Existing annotations typed into the panel must be saved even if Apply wasn't clicked.
    load()
    live=page.locator("#live .il-frame")
    modal=modal_from(live,"Add text box")
    click_canvas(modal,90,55)
    field=modal.get_by_role("textbox",name="Text annotation")
    field.fill("A")
    modal.get_by_role("button",name="Apply text").click()
    click_canvas(modal,93,59)
    field.fill("LLLLLLLL")
    modal.get_by_role("button",name="Save edited copy").click()
    expect(modal).to_have_count(0)
    assert page.evaluate("savedColorCount(135,50,100,40)")>10
    check("Save edited copy commits pending changes to an existing text annotation")

    # Drafts also survive switching tools without an explicit second apply.
    load();live=page.locator("#live .il-frame")
    modal=modal_from(live,"Add text box")
    click_canvas(modal,50,60)
    modal.get_by_role("textbox",name="Text annotation").fill("Draft")
    modal.get_by_role("button",name="Draw",exact=True).click()
    drag_canvas(modal,20,150,100,150)
    modal.get_by_role("button",name="Undo",exact=True).click()
    modal.get_by_role("button",name="Save edited copy").click()
    expect(modal).to_have_count(0)
    assert page.evaluate("savedColorCount(45,55,80,40)")>10
    assert page.evaluate("savedColorCount(10,145,120,15)")==0
    check("Switching tools retains annotation draft; undo removes only the last brush stroke")

    # Moving a text mark is copy-on-write: undo must restore the original position.
    load();live=page.locator("#live .il-frame")
    modal=modal_from(live,"Add text box")
    click_canvas(modal,40,35)
    modal.get_by_role("textbox",name="Text annotation").fill("Move")
    modal.get_by_role("button",name="Apply text").click()
    drag_canvas(modal,45,40,195,135)
    modal.get_by_role("button",name="Undo",exact=True).click()
    modal.get_by_role("button",name="Save edited copy").click()
    expect(modal).to_have_count(0)
    assert page.evaluate("savedColorCount(30,30,90,40)")>10
    assert page.evaluate("savedColorCount(180,115,100,55)")==0
    check("Moving an annotation cannot mutate an undo-history snapshot")

    # A note mutation during an open image editor must not save over that note.
    load();live=page.locator("#live .il-frame")
    modal=modal_from(live,"Crop image")
    drag_canvas(modal,10,10,210,100)
    page.evaluate("insertPrefix('Concurrent edit\\n')")
    modal.get_by_role("button",name="Save edited copy").click()
    expect(modal.get_by_role("status")).to_contain_text("note changed")
    assert page.evaluate("fileCount()")==1 and "Concurrent edit" in page.evaluate("noteText()")
    check("Stale modal never overwrites the concurrently edited source or creates an attachment")

    # No per-frame DOM/autoscroll leak after widget destruction mid-drag.
    load();live=page.locator("#live .il-frame");live.locator("img").hover()
    grip=live.get_by_role("button",name="Move image block",exact=False)
    g=grip.bounding_box()
    page.mouse.move(g["x"]+10,g["y"]+10);page.mouse.down()
    page.wait_for_timeout(100)
    expect(page.locator(".il-drop-indicator")).to_have_count(1)
    page.evaluate("destroyLive()")
    page.mouse.up()
    expect(page.locator(".il-drop-indicator")).to_have_count(0)
    check("Destroying a Live Preview widget mid-drag cleans its indicator and animation")

    # Small images in clipped Obsidian embed containers must still expose every tool.
    load()
    page.evaluate("setLiveText('![[original.png|70]]')")
    page.add_style_tag(content="#live .il-widget{overflow:hidden}")
    live=page.locator("#live .il-frame")
    live.get_by_role("button",name="Show image tools").click()
    floating=page.locator(".il-floating")
    expect(floating).to_have_count(1)
    for label in ["Crop image","Draw on image","Add text box","Copy image","Cut image block","Move image block (drag or use arrow keys)"]:
        expect(floating.get_by_role("button",name=label)).to_be_visible()
    floating.get_by_role("button",name="Crop image").click()
    expect(page.locator(".il-modal").get_by_role("button",name="Save edited copy")).to_be_enabled()
    expect(floating).to_have_count(0)
    check("Compact image menu escapes clipping, exposes all six controls, and cleans up")

    # A large note with many duplicate images should resolve each attachment once per scan.
    load()
    count_before=page.evaluate("resolveCalls()")
    page.evaluate("setLiveText(Array(160).fill('![[original.png|120]]\\n').join('\\n'))")
    page.wait_for_timeout(300)
    delta=page.evaluate("resolveCalls()")-count_before
    assert delta<25,delta
    check("Large repeated-image note avoids per-occurrence link resolution")
    # High resolution: preview scales the source once and coalesces rapid pointer updates.
    load()
    page.evaluate("addFixtureImage('large.png',3200,2400);setLiveText('![[large.png|280]]')")
    live=page.locator("#live .il-frame")
    modal=modal_from(live,"Draw on image")
    page.evaluate("""() => {window.previewSourceDraws=0;window.previewCanvasDraws=0;
      const original=CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage=function(source,...args){
        if(this.canvas.closest('.il-stage')){
          if(source instanceof HTMLImageElement)window.previewSourceDraws++;else window.previewCanvasDraws++;
        } return original.call(this,source,...args);
      };
    }""")
    box=modal.locator("canvas").bounding_box()
    page.mouse.move(box["x"]+20,box["y"]+20);page.mouse.down()
    page.evaluate("""() => {const canvas=document.querySelector('.il-stage canvas');const r=canvas.getBoundingClientRect();
      for(let i=0;i<180;i++)canvas.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:1,pointerType:'mouse',clientX:r.left+25+i,clientY:r.top+25+i/2,buttons:1}));
    }""")
    page.wait_for_timeout(45)
    page.mouse.up()
    assert page.evaluate("previewSourceDraws")==0, page.evaluate("previewSourceDraws")
    assert page.evaluate("previewCanvasDraws")<10,page.evaluate("previewCanvasDraws")
    modal.get_by_role("button",name="Save edited copy").click()
    expect(modal).to_have_count(0)
    saved=page.evaluate("savedImage()")
    assert (saved["w"],saved["h"])==(3200,2400),saved
    check("High-resolution 3200×2400 export is preserved; 180 rapid pointer events avoid repeated source redraws")

    mobile=b.new_page(viewport={"width":390,"height":850},has_touch=True,is_mobile=True)
    mobile.on("pageerror",lambda error:errors.append(str(error)))
    mobile.goto(url)
    expect(mobile.locator("#live .il-frame")).to_have_count(1)
    mobile.evaluate("setLiveText('![[original.png|65]]')")
    mobile.locator("#live .il-frame").get_by_role("button",name="Show image tools").tap()
    compact=mobile.locator(".il-floating")
    expect(compact).to_have_count(1)
    compact.get_by_role("button",name="Draw on image").tap()
    expect(mobile.locator(".il-modal canvas")).to_have_attribute("data-tool","ink")
    expect(compact).to_have_count(0)
    check("Compact image controls also work with mobile touch")
    mobile.close()
    assert not errors,errors
    b.close()
print(f"{len(passed)} browser regression scenarios passed")
