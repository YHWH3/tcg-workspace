import {describe,expect,it} from 'vitest';
import {describeReview,savesNewContentOnly} from '../shared/previewImpact';
describe('plain-language review',()=>{
 it('names what is added, changed and deleted, deletions first, and hides audit rows',()=>{
  const groups=describeReview([
   {id:'a',collection:'activity',before:null,after:{verb:'created'}},
   {id:'t',collection:'tasks',before:null,after:{title:'Reply to a guest',dueDate:'2026-12-15'}},
   {id:'u',collection:'tasks',before:{title:'Old card',status:'todo'},after:{status:'done',p_x:'1'}},
   {id:'d',collection:'pages',before:{title:'Old page'},after:{deleted:true}},
   {id:'l',collection:'links',before:null,after:{fromId:'t',toId:'p'}},
  ]);
  expect(groups.map(g=>g.heading)).toEqual(['Delete 1 page','Change 1 card','Add 1 card','Add 1 link between items']);
  expect(groups[0].items[0].title).toBe('Old page');
  expect(groups[1].items[0]).toMatchObject({title:'Old card',detail:'Changes stage, a custom field'});
  expect(groups[2].items[0]).toMatchObject({title:'Reply to a guest',detail:'due 2026-12-15'});
  expect(groups[3].items).toEqual([]);
 });
 it('only plans made entirely of new rows may skip review',()=>{
  const ops=(n:number)=>Array.from({length:n},(_,i)=>({id:`r${i}`,patch:{title:'x'}}));
  const fresh=(n:number)=>new Map(ops(n).map(o=>[o.id,-1]));
  expect(savesNewContentOnly('create_records',ops(30),fresh(30))).toBe(true);
  expect(savesNewContentOnly('create_records',ops(101),fresh(101))).toBe(false);
  expect(savesNewContentOnly('create_records',ops(101),fresh(101),'id')).toBe(true);
  expect(savesNewContentOnly('create_records',ops(401),fresh(401),'id')).toBe(false);
  expect(savesNewContentOnly('create_records',ops(30),new Map([...fresh(30),['r3',7]]))).toBe(false);
  expect(savesNewContentOnly('create_records',ops(30),new Map())).toBe(false);
  expect(savesNewContentOnly('create_records',[...ops(1),{id:'z',patch:{deleted:true}}],new Map([['r0',-1],['z',-1]]))).toBe(false);
  expect(savesNewContentOnly('update_records',ops(30),fresh(30))).toBe(false);
 });
});
