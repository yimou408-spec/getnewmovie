import { env } from 'cloudflare:workers';
import { personalBootstrap } from './personal-bootstrap';
import type { MovieState } from './state';
import { matchImported } from './state';
import catalogue from './catalogue.json';
import type { ImportedMovie } from './douban';
import type { Movie } from './recommender';

export const db=()=>env.DB;
export function reply(data:unknown,status=200){return Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});}
export function identify(req:Request):string|null{return req.headers.get('oai-authenticated-user-id');}
export function denied(req:Request,write=false):Response|null{
 if(!identify(req))return reply({error:'请用你的 ChatGPT 账号登录。',code:'AUTH_REQUIRED'},401);
 if(write){const origin=req.headers.get('origin');if(origin&&origin!==new URL(req.url).origin)return reply({error:'请求来源不符。'},403);}
 return null;
}
export function initialState(): MovieState {
  return {
    feedback: [],
    imports: [],
    catalogueExtensions: [],
    context: { mood: 'any', maxMinutes: null, query: '' },
    seedTags: [...personalBootstrap.seedTags],
    douban: { userId: personalBootstrap.doubanUser, state: 'not-connected' },
  };
}
export async function readProfile(user:string){
 const row=await db().prepare('SELECT data_json, revision, updated_at FROM movie_profiles WHERE user_id = ?').bind(user).first<{data_json:string,revision:number,updated_at:string}>();
 if(row)return {state:JSON.parse(row.data_json) as MovieState,revision:row.revision,updatedAt:row.updated_at};
 const initial=initialState(),now=new Date().toISOString();
 await db().prepare('INSERT OR IGNORE INTO movie_profiles(user_id,data_json,revision,updated_at) VALUES(?,?,1,?)').bind(user,JSON.stringify(initial),now).run();
 const saved=await db().prepare('SELECT data_json,revision,updated_at FROM movie_profiles WHERE user_id=?').bind(user).first<{data_json:string,revision:number,updated_at:string}>();
 if(!saved)throw new Error('私人片单暂时无法保存。');
 return {state:JSON.parse(saved.data_json) as MovieState,revision:saved.revision,updatedAt:saved.updated_at};
}
export function validState(s:unknown):s is MovieState{
 if(!s||typeof s!=='object')return false;const x=s as MovieState;
 if(!Array.isArray(x.feedback)||x.feedback.length>6000||!Array.isArray(x.imports)||x.imports.length>6000||!Array.isArray(x.seedTags)||x.seedTags.length>30||!x.douban||!x.context)return false;
 if(!x.seedTags.every(t=>typeof t==='string'&&t.length<60))return false;
 if(typeof x.douban.userId!=='string'||x.douban.userId.length>300||typeof x.douban.state!=='string'||x.douban.state.length>80)return false;
 if(x.context.mood!==undefined&&(typeof x.context.mood!=='string'||x.context.mood.length>50))return false;
 if(x.context.query!==undefined&&(typeof x.context.query!=='string'||x.context.query.length>500))return false;
 if(x.context.maxMinutes!=null&&(!Number.isInteger(x.context.maxMinutes)||x.context.maxMinutes<1||x.context.maxMinutes>1000))return false;
 if(x.context.excludeTags!==undefined&&(!Array.isArray(x.context.excludeTags)||x.context.excludeTags.length>50||!x.context.excludeTags.every(t=>typeof t==='string'&&t.length<100)))return false;
 if(x.catalogueExtensions!==undefined){
  if(!Array.isArray(x.catalogueExtensions)||x.catalogueExtensions.length>1200)return false;
  const short=(v:unknown,n=500)=>typeof v==='string'&&v.length<=n;
  const list=(v:unknown)=>Array.isArray(v)&&v.length<=40&&v.every(t=>short(t,100));
  if(!x.catalogueExtensions.every(m=>m&&short(m.id,150)&&short(m.title,300)&&Number.isInteger(m.year)&&m.year>=1880&&m.year<=2200&&(m.runtime==null||(Number.isFinite(m.runtime)&&m.runtime>0&&m.runtime<=1000))&&list(m.genres)&&list(m.tags)&&list(m.mood)&&short(m.hook,2000)&&short(m.tradeoff,2000)&&short(m.sourceUrl,2000)))return false;
 }
 if(!x.feedback.every(f=>f&&typeof f.movieId==='string'&&f.movieId.length<150&&['seen','wish','nope'].includes(f.status)&&(f.rating==null||(Number.isInteger(f.rating)&&f.rating>=1&&f.rating<=5))))return false;
 if(!x.imports.every(r=>r&&typeof r.title==='string'&&r.title.length<=500&&typeof r.key==='string'&&r.key.length<=650&&['seen','wish','watching'].includes(r.status)&&(r.rating==null||(Number.isInteger(r.rating)&&r.rating>=1&&r.rating<=5))&&(r.matchedId==null||(typeof r.matchedId==='string'&&r.matchedId.length<150))))return false;
 return true;
}
