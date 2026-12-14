/** Presentation-only accounting. Audit rows remain part of the frozen plan. */
export interface ImpactCounts { create:number; update:number; delete:number }
export interface PreviewImpact extends ImpactCounts {
 content?:ImpactCounts;
 audit?:ImpactCounts;
}
export function partitionPreviewImpact(
 ops:readonly {id:string;collection:string;patch:Record<string,unknown>}[],
 exists:(id:string)=>boolean,
):{content:ImpactCounts;audit:ImpactCounts} {
 const count=(rows:typeof ops):ImpactCounts=>({
  create:rows.filter(o=>!exists(o.id)).length,
  update:rows.filter(o=>exists(o.id)&&!o.patch.deleted).length,
  delete:rows.filter(o=>o.patch.deleted===true).length,
 });
 return {content:count(ops.filter(o=>o.collection!=='activity')),audit:count(ops.filter(o=>o.collection==='activity'))};
}
const counts=(c:ImpactCounts)=>`${c.create} create · ${c.update} update · ${c.delete} delete`;
/** Old persisted previews lack the split: label their total explicitly. */
export function previewImpactText(impact:PreviewImpact):string[] {
 return [
  ...(impact.content&&impact.audit?[`Content items: ${counts(impact.content)}`,`Activity/audit rows: ${counts(impact.audit)}`]:[]),
  `Total planned operations: ${counts(impact)}${impact.content?'':' (includes content and activity/audit rows)'}`,
 ];
}

/** Tools whose only job is adding new content the person asked for in chat. */
const ADDITIVE_TOOLS:ReadonlySet<string>=new Set(['create_records','create_tasks','create_page']);
/** Above this, a direct save needs a request id so an interrupted one resumes instead of duplicating. */
export const DURABLE_ADD_OPS=100;
/** Four save batches: the most one request can finish inside its database budget. */
const MAX_DIRECT_ADD_OPS=400;
/** A plan that only adds brand-new rows may save directly: nothing existing is
 * touched and undo removes it. Anything that edits or deletes keeps its review. */
export function savesNewContentOnly(tool:string,ops:readonly {id:string;patch:Record<string,unknown>}[],revisions:ReadonlyMap<string,number>,requestId?:string):boolean {
 return ADDITIVE_TOOLS.has(tool)&&ops.length>0&&ops.length<=MAX_DIRECT_ADD_OPS&&(ops.length<=DURABLE_ADD_OPS||!!requestId)
  &&ops.every(o=>revisions.get(o.id)===-1&&o.patch.deleted!==true);
}

export interface ReviewChange {id:string;collection:string;before:unknown;after:unknown}
export interface ReviewGroup {heading:string;items:{id:string;title:string;detail:string}[]}
const NOUNS:Record<string,[string,string]>={tasks:['card','cards'],pages:['page','pages'],boards:['board','boards'],views:['view','views'],comments:['comment','comments'],files:['attachment','attachments'],moodboards:['moodboard','moodboards'],mooditems:['moodboard item','moodboard items'],blocks:['piece of text','pieces of text'],links:['link between items','links between items']};
const ORDER=['pages','tasks','boards','views','files','comments','moodboards','mooditems','blocks','links'];
const FIELD_LABELS:Record<string,string>={title:'title',name:'name',text:'text',status:'stage',dueDate:'due date',priority:'priority',assigneeId:'assigned person',description:'description',order:'position',parentId:'where it sits',columns:'stages',fields:'fields',archived:'archived'};
const row=(v:unknown)=>(v&&typeof v==='object'&&!Array.isArray(v)?v:{}) as Record<string,unknown>;
const clip=(s:string)=>{const chars=[...s.replace(/\s+/g,' ').trim()];return chars.length>120?`${chars.slice(0,119).join('')}…`:chars.join('');};
/** Plain-language version of a frozen plan. Presentation only: the exact rows stay available beside it. */
export function describeReview(changes:readonly ReviewChange[]):ReviewGroup[] {
 const groups=new Map<string,{verb:string;collection:string;items:ReviewGroup['items']}>();
 for(const c of changes){
  if(c.collection==='activity')continue;
  const before=row(c.before),after=row(c.after),verb=after.deleted===true?'Delete':c.before==null?'Add':'Change';
  const name=[after.title,after.name,before.title,before.name,after.text,before.text,after.body,before.body].find(v=>typeof v==='string'&&v.trim()) as string|undefined;
  const changed=verb==='Change'?[...new Set(Object.keys(after).map(k=>FIELD_LABELS[k]??(k.startsWith('p_')?'a custom field':'other details')))].join(', '):'';
  const due=verb==='Add'&&typeof after.dueDate==='string'?`due ${after.dueDate}`:'';
  const key=`${verb}:${c.collection}`,group=groups.get(key)??{verb,collection:c.collection,items:[]};
  group.items.push({id:c.id,title:name?clip(name):'Untitled',detail:changed?`Changes ${changed}`:due});groups.set(key,group);
 }
 const verbs=['Delete','Change','Add'],at=(c:string)=>ORDER.includes(c)?ORDER.indexOf(c):ORDER.length;
 return [...groups.values()].sort((a,b)=>verbs.indexOf(a.verb)-verbs.indexOf(b.verb)||at(a.collection)-at(b.collection)).map(g=>{
  const noun=NOUNS[g.collection]??['item','items'];
  return {heading:`${g.verb} ${g.items.length} ${noun[g.items.length===1?0:1]}`,items:g.collection==='links'?[]:g.items};
 });
}
