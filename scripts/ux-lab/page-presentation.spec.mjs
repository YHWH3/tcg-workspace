import {test,expect,open,health,request,readRecord} from './support.mjs';

test('Page presentation: formatted text, one row of numbers, no repeated list values',async({page},info)=>{
 const s=info.project.name.replaceAll('-','')+Date.now(),root='present-'+s,child='presentchild-'+s,db='presentdb-'+s,view='presentview-'+s,task='presenttask-'+s;
 const today=new Date().toISOString().slice(0,10);
 const write=async changes=>expect((await request('/api/sync/push',{protocol:3,changes:changes.map(row=>({...row,ts:Date.now()}))})).rejectedItems).toEqual([]);
 const block=(n,patch)=>({id:`present${n}-${s}`,collection:'blocks',patch:{pageId:root,order:'a'+n,text:'',...patch}});
 const title='A long synthetic task title that must wrap rather than be cut off in the task panel';
 await write([
  {id:db,collection:'boards',patch:{name:'Presentation tasks',kind:'tasks',columns:[{id:'todo',name:'To do',color:'gray'},{id:'done',name:'Done',color:'green'}],fields:[],order:'z1'}},
  {id:view,collection:'views',patch:{databaseId:db,name:'Now',type:'list',order:'a0',config:{visible:['dueDate','priority']}}},
  {id:task,collection:'tasks',patch:{boardId:db,title,status:'todo',priority:'high',dueDate:today,order:'a0'}},
  {id:'presentbody-'+s,collection:'blocks',patch:{pageId:task,type:'p',text:'**Suggested reply**',order:'a0'}},
  {id:root,collection:'pages',patch:{title:'Presentation review',icon:'🏠'}},{id:child,collection:'pages',patch:{title:'Inner page',icon:'💬',parentId:root}},
  block(0,{type:'p',text:`Look at **Do now** and \`done\`, then @[page:${child}].`}),
  block(1,{type:'p',text:'[unsafe](javascript:alert(1)) and [plan](https://example.org/plan)'}),
  ...[2,3,4].map(n=>block(n,{type:'metric',databaseId:db,agg:'count',label:'Count '+n})),
  block(5,{type:'view',databaseId:db,viewId:view,heading:'Do now'}),
 ]);
 const ids=[[db,'boards'],[view,'views'],[task,'tasks'],['presentbody-'+s,'blocks'],[root,'pages'],[child,'pages'],...[0,1,2,3,4,5].map(n=>[`present${n}-${s}`,'blocks'])];
 try{
  await open(page,{id:'page-presentation',path:'/pages/'+root,ready:{placeholder:'Untitled'}});
  const editor=page.locator(`[data-block-id="present0-${s}"] [contenteditable=true]`);
  await expect(editor.locator('strong')).toHaveText('**Do now**');
  expect(await editor.evaluate(el=>el.innerText)).not.toContain('*');
  await expect(page.locator(`[data-block-id="present1-${s}"] a`)).toHaveCount(1);
  const tiles=page.getByTestId('metric-total');await expect(tiles).toHaveCount(3);
  const boxes=await Promise.all([0,1,2].map(i=>tiles.nth(i).boundingBox()));
  expect(Math.abs(boxes[0].y-boxes[1].y)).toBeLessThan(2);
  const row=page.locator('.dashboard-view button').filter({hasText:title});
  await expect(row.getByText('Today',{exact:true})).toHaveCount(1);
  expect(await row.getByText('High',{exact:true}).count()).toBeLessThan(2);
  await health(page,'Page presentation',info);
  // Like Notion, markers show only around the formatted text the caret is in.
  const caretIn=sel=>editor.evaluate((el,sel)=>{const t=sel?el.querySelector(sel).lastChild.previousSibling:el.firstChild;const r=document.createRange();r.setStart(t.nodeType===3?t:t.firstChild,1);r.collapse(true);const s=getSelection();s.removeAllRanges();s.addRange(r);},sel);
  await editor.focus();await caretIn(null);
  await expect(editor.locator('.md-mark').first()).toBeHidden();
  expect(await editor.evaluate(el=>el.innerText)).not.toContain('*');
  await caretIn('strong');await expect(editor.locator('strong .md-mark').first()).toBeVisible();
  // End scrolls instead of moving the caret on macOS, so place it directly.
  await editor.evaluate(el=>{const r=document.createRange();r.selectNodeContents(el);r.collapse(false);const sel=getSelection();sel.removeAllRanges();sel.addRange(r);});
  await editor.pressSequentially(' Then **rest**');await editor.press('Tab');
  await expect.poll(async()=>(await readRecord('present0-'+s))?.data.text).toBe(`Look at **Do now** and \`done\`, then @[page:${child}]. Then **rest**`);
  await expect(editor.locator('strong')).toHaveCount(2);await expect(editor.locator('.md-mark').first()).toBeHidden();
  await editor.locator('.mention').click();await expect(page).toHaveURL(new RegExp('/pages/'+child+'$'));
  await open(page,{id:'page-presentation-task',path:`/boards/${db}/tasks/${task}`,ready:{role:'textbox',name:'Task title'}});
  const heading=page.getByRole('textbox',{name:'Task title',exact:true});
  expect(await heading.evaluate(el=>el.scrollHeight<=el.clientHeight+1&&el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await expect(page.locator(`[data-block-id="presentbody-${s}"] strong`)).toBeVisible();
  await health(page,'Task panel presentation',info);
 }finally{await write(ids.map(([id,collection])=>({id,collection,patch:{deleted:true}})));}
});
