import test from 'node:test';
import assert from 'node:assert/strict';
import { matchImported, mergeImported, effectiveFeedback } from '../lib/state.ts';

const movies = [
 {id:'a',title:'某电影',originalTitle:'Film',year:1998,doubanId:'12345'},
 {id:'b',title:'某电影',originalTitle:'Film',year:2020,doubanId:null},
];
test('imports never guess a same-title remake without a year',()=>{
 const result=matchImported({title:'某电影',status:'seen',rating:null,source:'douban-import'},movies as any);
 assert.equal(result.matchedId,undefined);
});
test('explicit subject id or unique title plus year are matchable',()=>{
 assert.equal(matchImported({externalId:'12345',title:'不同译名',status:'seen',rating:5,source:'douban-import'},movies as any).matchedId,'a');
 assert.equal(matchImported({title:'某电影',year:2020,status:'seen',rating:null,source:'douban-import'},movies as any).matchedId,'b');
});
test('repeat import is idempotent and changed personal rating updates',()=>{
 const a={externalId:'12345',title:'某电影',year:1998,status:'seen',rating:5,source:'douban-import'} as any;
 const one=mergeImported([], [a],movies as any);
 const two=mergeImported(one.records,[{...a,rating:2}],movies as any);
 assert.equal(two.records.length,1); assert.equal(two.records[0].rating,2); assert.equal(two.updated,1);
});
test('unmatched histories never silently become catalogue feedback',()=>{
 const state={feedback:[],imports:[{key:'x',title:'Unknown',status:'seen',rating:5,source:'douban-import'}]} as any;
 assert.deepEqual(effectiveFeedback(state),[]);
});
