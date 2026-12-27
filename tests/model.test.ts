import assert from "node:assert/strict";
import test from "node:test";
import {imageLines, parseEmbed, moveLine, rangeForDelete, safeDrop, adjacentDrop} from "../src/model";
test("wikilinks preserve captions and update only the size suffix",()=>{
  const x=parseEmbed("  ![[folder/image.png|Alt text|180x120]] ");
  assert.equal(x?.target,"folder/image.png");assert.equal(x?.width,180);assert.equal(x?.height,120);
  assert.equal(x?.sized(300),"  ![[folder/image.png|Alt text|300]] ");
});
test("Markdown URL spaces, parentheses, resize and relative output",()=>{
  const x=parseEmbed('![an image|200](<./My (plot).jpg> "Title")');
  assert.equal(x?.target,"./My (plot).jpg");
  assert.equal(x?.sized(420),'![an image|420](<./My (plot).jpg> "Title")');
  assert.equal(x?.retarget("../Pic #2 (edit).png"),"![an image|200](../Pic%20%232%20%28edit%29.png \"Title\")");
});
test("no caption still uses Obsidian's pipe syntax, while numeric alt text stays an alt",()=>{
  assert.equal(parseEmbed("![](./figure.png)")?.sized(300),"![|300](./figure.png)");
  assert.equal(parseEmbed("![[figure.png|200]]")?.retarget("./copy.png"),"![|200](./copy.png)");
  assert.equal(parseEmbed("![123](./figure.png)")?.alt,"123");
});
test("skips inline, indented, remote, reference, list and non-image markup",()=>{
  for(const x of ["text ![[x.png]]","    ![[x.png]]","![](https://site/x.png)","![](//site/x.png)","![foo][reference]","- ![[x.png]]","![[x.pdf]]"])assert.equal(parseEmbed(x),null,x);
});
test("CRLF offsets and code fences",()=>{
 const s="---\r\na: ![[x.png]]\r\n---\r\n~~~txt\r\n![[fake.png]]\r\n~~~\r\n![[a.png]]\r\n";
 const rows=imageLines(s);assert.equal(rows.length,1);
 assert.equal(s.slice(rows[0].from,rows[0].to),"![[a.png]]");assert.equal(rows[0].number,7);
});
test("move is one source-preserving edit and the embed stays standalone",()=>{
 const s="One\n\n![[a.png]]\n\nTwo\n\nThree",r=imageLines(s)[0];
 const changes=moveLine(s,r,s.indexOf("Three"));
 const after=changes.slice().reverse().reduce((v,c)=>v.slice(0,c.from)+c.insert+v.slice(c.to),s);
 assert.equal(after,"One\n\n\nTwo\n\n![[a.png]]\n\nThree");
 assert.deepEqual(moveLine(s,r,r.from),[]);
});
test("cut final line handles both LF and CRLF",()=>{
 for(const nl of ["\n","\r\n"]){
   const s="One"+nl+"![[a.png]]",r=imageLines(s)[0],d=rangeForDelete(s,r);
   assert.equal(s.slice(0,d.from)+s.slice(d.to),"One");
 }
});
test("drop does not target frontmatter or fenced code",()=>{
 const s="---\nkey: val\n---\nHeading\n~~~ts\nprint()\n~~~\nThe end";
 for(const i of [0,s.indexOf("key"),s.indexOf("print"),s.indexOf("Heading")+3])assert.equal(safeDrop(s,i),false);
 for(const i of [s.indexOf("Heading"),s.indexOf("The end"),s.length])assert.equal(safeDrop(s,i),true);
});

test("BOM frontmatter, Obsidian and HTML comments never become image widgets or drop targets",()=>{
 const s="\uFEFF---\nimg: ![[a.png]]\n---\n%%\n![[b.png]]\n%%\n<!--\n![[c.png]]\n-->\n![[literal%%.png]]\n![[d.png]]";
 assert.deepEqual(imageLines(s).map(r=>r.embed.target),["literal%%.png","d.png"]);
 for(const x of ["img:","![[b.png]]","![[c.png]]"])assert.equal(safeDrop(s,s.indexOf(x)),false);
 assert.equal(safeDrop(s,0),false);assert.equal(safeDrop(s,s.indexOf("![[d.png]]")),true);
});
test("arrow actions cross neighboring text blocks and not just empty lines",()=>{
 const s="first\ncontinue\n\n![[a.png]]\n\nnext\ncontinue next\n\nlast",r=imageLines(s)[0];
 assert.equal(adjacentDrop(s,r,-1),0);assert.equal(adjacentDrop(s,r,1),s.indexOf("\n\nlast")+1);
});
test("adjacent images remain separate reorder targets",()=>{
 const s="![[a.png]]\n![[b.png]]\n![[c.png]]";let [a,b,c]=imageLines(s);
 assert.equal(adjacentDrop(s,b,-1),a.from);assert.equal(adjacentDrop(s,b,1),s.length);
 assert.equal(adjacentDrop(s,c,1),null);
});
