import { db,reply,denied } from '../../../lib/server';

const genres:Record<string,{code:string,tags:string[],label:string}>={
 comedy:{code:'4404',tags:['comedy'],label:'喜剧'},scifi:{code:'4413',tags:['scifi','fantasy'],label:'科幻与奇幻'},
 thriller:{code:'4416',tags:['thriller'],label:'惊悚'},adventure:{code:'4401',tags:['adventure'],label:'动作冒险'},
 romance:{code:'4412',tags:['romance'],label:'爱情'},animation:{code:'4402',tags:['animation'],label:'动画'},
 drama:{code:'4406',tags:['drama'],label:'剧情'},family:{code:'4410',tags:['family'],label:'家庭'},
 documentary:{code:'4405',tags:[],label:'纪录片'}
};
const validApple=(url:any,image=false)=>{try{const u=new URL(String(url));return u.protocol==='https:'&&!u.username&&!u.password&&(image?u.hostname.endsWith('.mzstatic.com'):['itunes.apple.com','tv.apple.com'].includes(u.hostname))?u.toString():null;}catch{return null;}};
async function readJson(url:string){const r=await fetch(url,{signal:AbortSignal.timeout(11000),redirect:'error'});if(!r.ok)throw new Error('实时片库暂时无法读取，已保留原有片库。');return r.json() as Promise<any>;}
export async function GET(req:Request){
 const fail=denied(req);if(fail)return fail;
 const genre=new URL(req.url).searchParams.get('genre')??'all';const g=genres[genre];
 const key='apple-chart-v1:'+(g?genre:'all'),cached=await db().prepare('SELECT data_json,updated_at FROM movie_source_cache WHERE cache_key=?').bind(key).first<{data_json:string,updated_at:string}>();
 if(cached&&Date.now()-Date.parse(cached.updated_at)<86400000)return reply({...JSON.parse(cached.data_json),cached:true});
 try{
  // Port of upstream scripts/movie_catalog.py. RSS duration is a trailer, never a film runtime.
  const feed=await readJson('https://itunes.apple.com/us/rss/topmovies/limit=100'+(g?'/genre='+g.code:'')+'/json');
  const entries=Array.isArray(feed?.feed?.entry)?feed.feed.entry:[];
  const ids=entries.map((e:any)=>String(e?.id?.attributes?.['im:id']??'')).filter((id:string)=>/^\d+$/.test(id));
  if(!ids.length)throw new Error('实时片库没有返回可核验的影片。');
  const rows:any[]=[];
  for(let start=0;start<ids.length;start+=50){const lookup=await readJson('https://itunes.apple.com/lookup?id='+ids.slice(start,start+50).join(',')+'&country=us');if(Array.isArray(lookup.results))rows.push(...lookup.results);}
  const movies=rows.filter(r=>r.kind==='feature-movie'&&r.trackId&&r.trackName&&/^\d{4}/.test(r.releaseDate??'')).map(r=>({
   id:'itunes:'+r.trackId,title:String(r.trackName).slice(0,300),originalTitle:String(r.trackName).slice(0,300),year:Number(r.releaseDate.slice(0,4)),director:String(r.artistName??'').slice(0,160),
   runtime:typeof r.trackTimeMillis==='number'&&r.trackTimeMillis>0&&r.trackTimeMillis<36000000?Math.ceil(r.trackTimeMillis/60000):null,
   genres:[g?.label??String(r.primaryGenreName??'类型待补充')],tags:g?.tags??[],mood:[],runtimeStatus:'verified',
   hook:'来自 Apple 美国区电影目录，可查看来源了解剧情。',tradeoff:'目录中的发行地区和观看渠道不代表你所在地可播放；标签较少，推荐依据有限。',
   sourceUrl:validApple(r.trackViewUrl)??'https://tv.apple.com/',sourceStatus:'live',posterUrl:validApple(r.artworkUrl100,true)?.replace('100x100bb','600x600bb')??null,
  }));
  const payload={movies,retrievedAt:new Date().toISOString(),source:'Apple iTunes US',message:`已读取 ${movies.length} 部实时电影，按片名和年份去重加入候选。`};
  await db().prepare('INSERT INTO movie_source_cache(cache_key,data_json,updated_at) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET data_json=excluded.data_json,updated_at=excluded.updated_at').bind(key,JSON.stringify(payload),new Date().toISOString()).run();
  return reply(payload);
 }catch(e){return reply({movies:[],error:e instanceof Error?e.message:'实时片库暂时不可用。'},502);}
}
