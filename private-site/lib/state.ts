import type { ImportedMovie } from './douban';
import type { Movie, Feedback, Context } from './recommender';

export type ImportRecord = ImportedMovie & {key:string;matchedId?:string;matchStatus:'matched'|'pending'};
export type MovieState = {
  feedback: Feedback[];
  imports: ImportRecord[];
  context: Context;
  seedTags: string[];
  catalogueExtensions?: Movie[];
  douban: {userId:string;lastSyncAt?:string;state:string;message?:string};
};
export function normalizedTitle(s:string){return s.normalize('NFKC').toLowerCase().replace(/[\s·•:：,，。.!！?？'"“”‘’()（）\-—_《》]/g,'');}
export function importKey(r:ImportedMovie){return r.externalId?'douban:'+r.externalId:'title:'+normalizedTitle(r.title)+':'+(r.year??'unknown');}
export function matchImported(r:ImportedMovie, catalogue:Movie[]):ImportRecord {
  const exact=r.externalId?catalogue.filter(m=>m.doubanId===r.externalId):[];
  let match=exact.length===1?exact[0]:undefined;
  if(!match&&r.year){
    const names=[r.title,r.originalTitle??''].filter(Boolean).flatMap(t=>[t,...t.split(/\s+\/\s+/)]).map(normalizedTitle);
    const possible=catalogue.filter(m=>m.year===r.year&&[m.title,m.originalTitle??''].some(t=>names.includes(normalizedTitle(t))));
    if(possible.length===1)match=possible[0];
  }
  return {...r,key:importKey(r),matchedId:match?.id,matchStatus:match?'matched':'pending'};
}
export function mergeImported(existing:ImportRecord[], incoming:ImportedMovie[], catalogue:Movie[]){
  const map=new Map(existing.map(r=>[r.key,r]));let added=0,updated=0;
  for(const row of incoming){
    const r=matchImported(row,catalogue),old=map.get(r.key);
    if(old){
      const next={...old,...r,matchedId:r.matchedId??old.matchedId,matchStatus:(r.matchedId??old.matchedId)?'matched':'pending'} as ImportRecord;
      if(JSON.stringify(old)!==JSON.stringify(next))updated++;
      map.set(r.key,next);
    }else{map.set(r.key,r);added++;}
  }
  const records=Array.from(map.values());
  return {records,added,updated,matched:records.filter(r=>r.matchedId).length,pending:records.filter(r=>!r.matchedId).length};
}
export function effectiveFeedback(state:Pick<MovieState,'feedback'|'imports'>):Feedback[]{
  const map=new Map<string,Feedback>();
  for(const r of state.imports){if(r.matchedId)map.set(r.matchedId,{movieId:r.matchedId,status:r.status==='wish'?'wish':'seen',rating:r.status==='seen'?r.rating:null,updatedAt:r.date});}
  for(const f of state.feedback)map.set(f.movieId,f);
  return Array.from(map.values());
}
