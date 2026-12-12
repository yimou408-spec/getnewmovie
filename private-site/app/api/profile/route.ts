import { db,reply,identify,denied,readProfile,validState } from '../../../lib/server';
export async function GET(req:Request){const fail=denied(req);if(fail)return fail;return reply(await readProfile(identify(req)!));}
export async function PUT(req:Request){
 const fail=denied(req,true);if(fail)return fail;
 const text=await req.text();if(text.length>1700000)return reply({error:'这次导入过大，请拆成较小的文件。'},413);
 let body:any;try{body=JSON.parse(text);}catch{return reply({error:'数据格式不正确。'},400);}
 if(!validState(body.state)||!Number.isInteger(body.revision)||body.revision<0)return reply({error:'保存的数据有无效字段。'},400);
 const user=identify(req)!,now=new Date().toISOString(),value=JSON.stringify(body.state);
 if(body.revision===0){
  const result=await db().prepare('INSERT OR IGNORE INTO movie_profiles(user_id,data_json,revision,updated_at) VALUES(?,?,1,?)').bind(user,value,now).run();
  if(result.meta.changes)return reply({revision:1,updatedAt:now});
 }
 const result=await db().prepare('UPDATE movie_profiles SET data_json=?,revision=revision+1,updated_at=? WHERE user_id=? AND revision=?').bind(value,now,user,body.revision).run();
 if(!result.meta.changes)return reply({error:'另一台设备刚更新了记录。已取回新版本，请再试这次操作。',...(await readProfile(user))},409);
 if(!body.state.feedback.length&&!body.state.imports.length&&!body.state.douban.userId)await db().prepare('DELETE FROM movie_source_cache WHERE cache_key LIKE ?').bind('douban:'+user+':%').run();
 return reply({revision:body.revision+1,updatedAt:now});
}
export async function DELETE(req:Request){
 const fail=denied(req,true);if(fail)return fail;
 const user=identify(req)!,now=new Date().toISOString();
 const state={feedback:[],imports:[],catalogueExtensions:[],context:{mood:'any',maxMinutes:null,query:''},seedTags:[],douban:{userId:'',state:'not-connected'}};
 // Retain an empty profile so the first-use import cannot resurrect erased records.
 await db().batch([db().prepare('INSERT INTO movie_profiles(user_id,data_json,revision,updated_at) VALUES(?,?,1,?) ON CONFLICT(user_id) DO UPDATE SET data_json=excluded.data_json,revision=movie_profiles.revision+1,updated_at=excluded.updated_at').bind(user,JSON.stringify(state),now),db().prepare('DELETE FROM movie_source_cache WHERE cache_key LIKE ?').bind('douban:'+user+':%')]);
 return reply({deleted:true,...(await readProfile(user))});
}
