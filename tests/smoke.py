import os
import pathlib
from playwright.sync_api import sync_playwright, expect
root=pathlib.Path(__file__).parent
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),args=["--no-sandbox","--disable-dev-shm-usage"])
    page=b.new_page(viewport={"width":1000,"height":850})
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    page.goto((root/"fixture.html").as_uri())
    widget=page.locator("#live .il-frame")
    expect(widget).to_have_count(1)
    img=widget.locator("img")
    expect(img).to_have_css("width","240px")
    widget.get_by_role("button",name="Show image tools").click()
    widget.get_by_role("button",name="Crop image").click()
    modal=page.locator(".il-modal")
    expect(modal.get_by_role("button",name="Save edited copy")).to_be_enabled()
    cn=modal.locator("canvas").bounding_box()
    def drag(x,y,x2,y2):
        page.mouse.move(cn["x"]+x,cn["y"]+y);page.mouse.down();page.mouse.move(cn["x"]+x2,cn["y"]+y2,steps=12);page.mouse.up()
    drag(40,30,330,190)
    modal.get_by_role("button",name="Draw",exact=True).click()
    drag(43,38,175,93)
    modal.get_by_role("button",name="Add text",exact=True).click()
    page.mouse.click(cn["x"]+85,cn["y"]+55)
    modal.get_by_role("textbox",name="Text annotation").fill("Sample note")
    modal.get_by_role("button",name="Apply text").click()
    modal.get_by_role("button",name="Undo",exact=True).click()
    modal.get_by_role("button",name="Redo",exact=True).click()
    modal.get_by_role("button",name="Save edited copy").click()
    expect(modal).to_have_count(0)
    assert "original-loom-" in page.evaluate("noteText()")
    assert len(page.evaluate("files()"))==2 and "original.png" in page.evaluate("files()")
    saved=page.evaluate("savedImage()")
    assert saved["w"]==290 and saved["h"]==160, saved
    assert saved["pixel"][:3]!=[18,85,153], saved
    resize=widget.get_by_role("button",name="Resize image",exact=False)
    rb=resize.bounding_box()
    page.mouse.move(rb["x"]+12,rb["y"]+12);page.mouse.down();page.mouse.move(rb["x"]+72,rb["y"]+12,steps=6);page.mouse.up()
    expect(img).to_have_css("width","300px")
    assert "|300]" in page.evaluate("noteText()"), (page.evaluate("noteText()"),page.evaluate("notices"),errors)
    reading=page.locator("#reading .il-frame")
    expect(reading).to_have_count(1)
    resize=reading.get_by_role("button",name="Resize image",exact=False)
    resize.focus();resize.press("ArrowLeft")
    assert "|228]]" in page.evaluate("readText()")
    widget.get_by_role("button",name="Show image tools").click()
    grip=widget.get_by_role("button",name="Move image block",exact=False)
    # Keyboard reorder by one line, then use pointer drag past the Tail heading.
    grip.press("ArrowUp")
    assert page.evaluate("noteText()").index("original-loom-") < page.evaluate("noteText()").index("Paragraph follows")
    widget.get_by_role("button",name="Show image tools").click()
    gp=widget.get_by_role("button",name="Move image block",exact=False).bounding_box()
    tail=page.get_by_text("## Tail",exact=True).bounding_box()
    page.mouse.move(gp["x"]+gp["width"]/2,gp["y"]+gp["height"]/2);page.mouse.down()
    page.mouse.move(tail["x"]+25,tail["y"]+tail["height"]-2,steps=16)
    expect(page.locator(".il-drop-indicator")).to_be_visible()
    page.mouse.up()
    assert page.evaluate("noteText()").index("original-loom-") > page.evaluate("noteText()").index("## Tail")
    page.evaluate("""() => {
      Object.defineProperty(navigator, 'clipboard', {configurable:true,value:{
        write:async(items)=>{const blob=await items[0].getType("image/png");window.clipBytes=blob.size;},
        writeText:async(s)=>{window.copiedText=s;}
      }});
    }""")
    widget.get_by_role("button",name="Show image tools").click()
    widget.get_by_role("button",name="Copy image",exact=True).click()
    page.wait_for_function("window.clipBytes > 0")
    assert "original-loom-" in page.evaluate("noteText()")
    widget.get_by_role("button",name="Cut image block").click()
    expect(widget).to_have_count(0)
    assert "original-loom-" not in page.evaluate("noteText()") and len(page.evaluate("files()"))==2
    assert not errors,errors
    print("Chromium harness: crop, ink, text undo/redo, original preserved, Live Preview and Reading resize, reorder, and copy/cut passed.")
