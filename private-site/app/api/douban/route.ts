import { db,reply,denied,identify } from '../../../lib/server';
import { extractDoubanUser,parseDoubanFeed,parseDoubanCollection } from '../../../lib/douban';

export async function POST(req:Request){
 const fail=denied(req,true);if(fail)return fail;
 let body:any;try{body=await req.json();}catch{return reply({error:'请填写豆瓣主页或 ID。'},400);}
 const user=extractDoubanUser(String(body.userInput??''));
 if(!user)return reply({error:'请输入豆瓣个人主页，或主页上的数字 ID。'},400);
 const mode=body.mode==='recent'?'recent':body.mode==='wish'?'wish':'collect';
 const start=Number(body.start??0);if(!Number.isInteger(start)||start<0||start>6000||start%15!==0)return reply({error:'无效的片单分页。'},400);
 const key='douban:'+identify(req)+':'+user+':'+mode+':'+start;
 const cached=await db().prepare('SELECT data_json,updated_at FROM movie_source_cache WHERE cache_key=?').bind(key).first<{data_json:string,updated_at:string}>();
 if(cached&&Date.now()-Date.parse(cached.updated_at)<300000)return reply({...JSON.parse(cached.data_json),cached:true});
 const source=mode==='recent'?`https://www.douban.com/feed/people/${user}/interests`:`https://movie.douban.com/people/${user}/${mode}?start=${start}&sort=time&rating=all&filter=all&mode=grid`;
 let payload:any;
 try{
  const upstream=await fetch(source,{redirect:'manual',signal:AbortSignal.timeout(12000),headers:{Accept:mode==='recent'?'application/rss+xml, application/xml, text/xml':'text/html'}});
  if([301,302,303,307,308,401,403,418,429].includes(upstream.status)){
   payload={status:'blocked',records:[],message:'豆瓣限制了自动读取。可以导入你自己的片单文件，或粘贴“看过”页面的文字。未读取到完整观影史。',sourceUrl:source};
  }else if(!upstream.ok){payload={status:'unavailable',records:[],message:'豆瓣暂时没有返回可读取的片单，请稍后再试或导入文件。',sourceUrl:source};}
  else{
   const html=await upstream.text();if(html.length>2000000)throw new Error('片单页面过大，请改用文件导入。');
   if(/sec\.douban|安全验证|验证码|异常请求|检测到有异常请求|请先登录/.test(html))payload={status:'blocked',records:[],message:'豆瓣要求登录或安全验证，自动读取已停止。请用片单文件或页面文字导入。',sourceUrl:source};
   else{
    const records=mode==='recent'?parseDoubanFeed(html):parseDoubanCollection(html,mode==='wish'?'wish':'seen');
    const hasMore=mode!=='recent'&&(/rel=["']next["']/.test(html)||html.includes('start='+String(start+15)));
    payload={status:'ok',records,sourceUrl:source,scope:mode==='recent'?'recent':'page',hasMore,nextStart:hasMore?start+15:null,retrievedAt:new Date().toISOString(),message:mode==='recent'?`读取到 ${records.length} 条近期电影标记；近期订阅不包含全部历史。`:`读取到本页 ${records.length} 条${mode==='wish'?'想看':'看过'}记录${hasMore?'，还有后续页面。':'。'}`};
   }
  }
 }catch(error){payload={status:'unavailable',records:[],message:error instanceof Error?error.message:'豆瓣资料源暂时无法连接。',sourceUrl:source};}
 await db().prepare('INSERT INTO movie_source_cache(cache_key,data_json,updated_at) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET data_json=excluded.data_json,updated_at=excluded.updated_at').bind(key,JSON.stringify(payload),new Date().toISOString()).run();
 return reply(payload);
}
