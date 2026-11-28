import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const ids=x=>/^\d{3,32}$/.test(String(x));
const fbid=x=>/^\d{3,32}(?:_\d{3,32})?$/.test(String(x));
const scalar=(v)=>typeof v==='string'&&v.length>0;
const hash=x=>createHash('sha256').update(x).digest('hex');
const identityKeys={instagram:['IG_API_USER_ID','IG_ACCOUNT_USERNAME','IG_ACCESS_TOKEN'],facebook:['FB_PAGE_ID','FB_PAGE_NAME','FB_PAGE_ACCESS_TOKEN'],threads:['THREADS_USER_ID','THREADS_ACCOUNT_USERNAME','THREADS_ACCESS_TOKEN']};
const hosts={instagram:'graph.instagram.com',facebook:'graph.facebook.com',threads:'graph.threads.net'};
const supported={instagram:['photo','carousel','reel','story'],facebook:['text','link','photo','album','story','reel'],threads:['text','photo','carousel','video']};
const video=f=>['reel','video'].includes(f);
export function check(p){
 assert.ok(p&&Object.hasOwn(supported,p.platform)&&supported[p.platform].includes(p.format),'Unsupported platform or format');
 assert.equal(p.language,'en');assert.match(p.key,/^[a-z0-9][a-z0-9-]{4,95}$/);assert.ok(scalar(p.account)&&p.account.length<120);
 assert.ok(scalar(p.body)&&[...p.body].length<=(p.platform==='threads'?500:2000)&&!/[А-Яа-яЁё]/u.test(p.body),'Missing English copy or exceeds limit');
 assert.ok(Array.isArray(p.assets));
 const many=['carousel','album'].includes(p.format),zero=['text','link'].includes(p.format);
 assert.ok(many?p.assets.length>=2&&p.assets.length<=10:zero?p.assets.length===0:p.assets.length===1,'Wrong asset count');
 for(const a of p.assets){const u=new URL(a.url);assert.ok(u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&!u.hash,'Not an HTTPS public media URL');assert.ok(scalar(a.alt)&&a.alt.length<1000&&/^[a-f0-9]{64}$/.test(a.sha256),'Missing exact asset hash or alt');
 assert.equal(a.kind,video(p.format)?'video':'image');}
 assert.ok(new Set(p.assets.map(x=>x.sha256)).size===p.assets.length,'Duplicated carousel member');
 if(p.format==='link')assert.ok(/^https:\/\//.test(p.link)&&p.body.includes(p.link));
 assert.equal(p.reviewHash,hash(JSON.stringify([p.platform,p.account,p.format,p.body,p.link||'',p.assets])),'Content differs from the reviewed version');
 return p;
}
export function credentials(platform,env){
 assert.ok(Object.hasOwn(identityKeys,platform));const keys=identityKeys[platform],missing=keys.filter(k=>!scalar(env[k]));
 if(missing.length)throw Error('Provision via owning integration: '+missing.join(', '));const [id,account,token]=keys.map(k=>env[k]);assert.ok(ids(id),'Missing bound numeric account ID');
 const version=platform==='threads'?'v1.0':platform==='instagram'?env.IG_GRAPH_API_VERSION:env.FB_GRAPH_VERSION||env.META_GRAPH_VERSION;assert.match(version,/^v\d{1,2}\.\d$/);
 return {id,account,version,token,platform};
}
function errorCode(prefix,res,j){const err=Error(prefix+' HTTP '+res.status+'; provider code '+(Number(j?.error?.code)||0)+'/'+(Number(j?.error?.error_subcode)||0));err.http=res.status;return err;}
function confirmUrl(p,raw){
 if(typeof raw!=='string')return null;let u;try{u=p==='facebook'&&/^\/(?!\/)/.test(raw)?new URL(raw,'https://www.facebook.com'):new URL(raw);}catch{return null;}
 const allowed={instagram:['instagram.com','www.instagram.com'],facebook:['facebook.com','www.facebook.com','fb.watch','www.fb.me'],threads:['threads.net','www.threads.net','threads.com','www.threads.com']};
 return u.protocol==='https:'&&allowed[p].includes(u.hostname)&&!u.username&&!u.password&&u.pathname!=='/'?u.href:null;
}
export function checkPageAttachments(p,packet){
 const items=packet?.data;assert.ok(Array.isArray(items)&&!packet?.paging?.next,'Incomplete Page attachment readback');
 const type=a=>String(a?.media_type||a?.type||'').toLowerCase(),photos=a=>type(a)==='photo'&&ids(String(a.target?.id||''));
 if(p.format==='text')return assert.equal(items.length,0,'Unexpected attachment on text post');
 if(p.format==='photo')return assert.ok(items.length===1&&photos(items[0]),'Expected one native Page photo');
 if(p.format==='album'){
  let all=items;if(items.length===1&&items[0].subattachments){assert.ok(!items[0].subattachments.paging?.next);all=items[0].subattachments.data;}
  return assert.ok(Array.isArray(all)&&all.length===p.assets.length&&all.every(photos)&&new Set(all.map(x=>String(x.target.id))).size===p.assets.length,'Page album does not match the reviewed image count');
 }
 assert.ok(p.format==='link'&&items.length===1&&!photos(items[0]));
 const destination=raw=>{try{let u=new URL(raw);if(u.protocol==='https:'&&['l.facebook.com','lm.facebook.com','www.facebook.com'].includes(u.hostname)&&u.pathname==='/l.php')u=new URL(u.searchParams.get('u'));return u.href;}catch{return null;}};
 assert.ok([items[0].url,items[0].target?.url].some(s=>destination(s)===p.link),'Page link readback does not point to reviewed destination');
}
export function transport(c,request=fetch,delay=ms=>new Promise(r=>setTimeout(r,ms))){
 const base='https://'+hosts[c.platform]+'/'+c.version;
 async function api(route,body){
  assert.ok(/^\/(me|\d+(?:_\d+)?)(?:[/?]|$)/.test(route));
  const res=await request(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+c.token},...(body?{body:new URLSearchParams(body)}:{}),redirect:'error',signal:AbortSignal.timeout(45000)});
  let j;try{j=await res.json();}catch{throw Error('Non-JSON response; reconcile before a new send');}if(!res.ok||j.error)throw errorCode(c.platform,res,j);return j;
 }
 async function identity(){
  const j=await api('/me?fields='+({instagram:'id,user_id,username',facebook:'id,name',threads:'id,username'}[c.platform]));
  assert.ok([j.id,j.user_id].includes(c.id)&&(j.username||j.name)===c.account,'Owned account identity mismatch');return {id:c.id,account:c.account};
 }
 async function ready(id){assert.ok(ids(id));const ig=c.platform==='instagram';for(let i=0;i<36;i++){const j=await api('/'+id+'?fields=id,'+(ig?'status_code':'status'));assert.equal(j.id,id);const s=ig?j.status_code:j.status;
  if(s==='FINISHED')return;if(s!=='IN_PROGRESS')throw Error('Unpublished container not ready: '+String(s).slice(0,25));await delay(3500);}
  throw Error('Unpublished processing still pending; inspect existing container');
 }
 async function post(p,stage){
  const platform=c.platform,ig=platform==='instagram',fb=platform==='facebook',root='/'+c.id;
  if(!fb){const edge=ig?'/media':'/threads',final=ig?'/media_publish':'/threads_publish';const caption=ig?'caption':'text';const fields={};
   if(p.format!=='story')fields[caption]=p.body;const children=[];
   if(p.format==='carousel'){for(const a of p.assets){const child=await api(root+edge,{is_carousel_item:'true',...(ig?{}:{media_type:'IMAGE'}),image_url:a.url,alt_text:a.alt});assert.ok(ids(child.id));children.push(child.id);await stage({phase:'preparing',children:[...children]});await ready(child.id);}
    fields.media_type='CAROUSEL';fields.children=children.join(',');
   }else if(p.format==='text'){fields.media_type='TEXT';}else{
    const a=p.assets[0];if(p.format==='reel')Object.assign(fields,{media_type:'REELS',share_to_feed:'true'});else if(p.format==='story')fields.media_type='STORIES';else if(!ig)fields.media_type=video(p.format)?'VIDEO':'IMAGE';
    fields[a.kind==='video'?'video_url':'image_url']=a.url;if(a.kind==='image'&&p.format!=='story')fields.alt_text=a.alt;
   }
   const j=await api(root+edge,fields);assert.ok(ids(j.id));await stage({phase:'prepared',container:j.id});await ready(j.id);
   await stage({phase:'public_attempt',container:j.id});const result=await api(root+final,{creation_id:j.id});assert.ok(ids(result.id));return {id:result.id};
  }
  if(p.format==='reel'){const edge=root+'/video_reels',v=await api(edge,{upload_phase:'start'});assert.ok(ids(v.video_id));
   const u=new URL(v.upload_url);assert.equal(u.origin,'https://rupload.facebook.com');assert.ok(!u.search&&!u.hash&&u.pathname.split('/').at(-1)===v.video_id,'Foreign upload endpoint');await stage({phase:'prepared',container:v.video_id});
   const r=await request(u,{method:'POST',headers:{Authorization:'OAuth '+c.token,file_url:p.assets[0].url},redirect:'error',signal:AbortSignal.timeout(60000)});const j=await r.json();if(!r.ok||j.success!==true)throw errorCode('Facebook reel upload',r,j);
   await stage({phase:'public_attempt',container:v.video_id});const result=await api(edge,{upload_phase:'finish',video_id:v.video_id,video_state:'PUBLISHED',description:p.body});assert.equal(result.success,true);return {id:v.video_id};
  }
  if(p.format==='photo'){await stage({phase:'public_attempt'});const r=await api(root+'/photos',{published:'true',url:p.assets[0].url,message:p.body,alt_text_custom:p.assets[0].alt});assert.ok(fbid(r.post_id));return {id:r.post_id};}
  const args={message:p.body,...(p.format==='link'?{link:p.link}:{})},child=[];
  if(['album','story'].includes(p.format)){for(const a of p.assets){const r=await api(root+'/photos',{published:'false',url:a.url,alt_text_custom:a.alt});assert.ok(ids(r.id));child.push(r.id);await stage({phase:'preparing',children:[...child]});}
   if(p.format==='story'){await stage({phase:'public_attempt',children:child});const r=await api(root+'/photo_stories',{photo_id:child[0]});assert.ok(fbid(r.post_id));return {id:r.post_id};}
   child.forEach((id,i)=>{args['attached_media['+i+']']=JSON.stringify({media_fbid:id});});
  }
  await stage({phase:'public_attempt'});const result=await api(root+'/feed',args);assert.ok(fbid(result.id));return {id:result.id};
 }
 async function read(p,id){
  assert.ok(fbid(id));const kind=c.platform;
  if(kind==='facebook'){
   if(p.format==='story'){
    const s=await api('/'+c.id+'/stories?fields=id,post_id,url&limit=50');const j=(s.data||[]).find(v=>v.id===id||v.post_id===id);assert.ok(j,'Story not found on this Page');
    return {id,permalink:confirmUrl(kind,j.url),native_surface:'page_stories'};
   }
   const reel=p.format==='reel',j=await api('/'+id+'?fields='+(reel?'id,from,permalink_url,status,description':'id,from,permalink_url,message,is_published'));assert.equal(j.id,id);assert.equal(j.from?.id,c.id);assert.ok(reel?j.status?.video_status==='ready'&&j.description===p.body:j.is_published===true&&j.message===p.body);
   if(!reel)checkPageAttachments(p,await api('/'+id+'/attachments?fields=type,media_type,url,target,subattachments.limit(12){type,media_type,target}&limit=12'));
   const permalink=confirmUrl(kind,j.permalink_url);assert.ok(permalink,'No native permalink');return {id,permalink};
  }
  const ig=kind==='instagram';const j=await api('/'+id+'?fields='+(ig?'id,username,media_type,media_product_type,permalink,caption':'id,username,media_type,permalink,text'));assert.equal(j.id,id);assert.equal(j.username,c.account);
  if(p.format!=='story')assert.equal(ig?j.caption:j.text,p.body);
  const types={photo:['IMAGE'],carousel:['CAROUSEL_ALBUM','CAROUSEL'],reel:['VIDEO'],video:['VIDEO'],story:['IMAGE'],text:['TEXT_POST','TEXT']};assert.ok(types[p.format]?.includes(j.media_type),'Wrong published type');if(ig&&p.format==='reel')assert.equal(j.media_product_type,'REELS');if(ig&&p.format==='story')assert.equal(j.media_product_type,'STORY');
  const permalink=confirmUrl(kind,j.permalink);assert.ok(permalink||p.format==='story','No native permalink');return {id,permalink,media_type:j.media_type,native_surface:p.format};
 }
 async function finishPrepared(p,id,stage){
  assert.ok(c.platform==='instagram'&&p.format==='reel'&&ids(id));await ready(id);
  await stage({phase:'public_attempt',container:id});
  const result=await api('/'+c.id+'/media_publish',{creation_id:id});assert.ok(ids(result.id));return {id:result.id};
 }
 return {identity,post,read,finishPrepared};
}
export async function execute({p,c,root,allowed,apply,resume=false,api=transport(c),fetchAsset=fetch}){
 check(p);assert.equal(p.platform,c.platform);assert.equal(p.account,c.account);await api.identity();
 assert.ok(path.isAbsolute(root)&&Array.isArray(allowed)&&allowed.length);const scope=path.join(root,p.platform,c.id);await fs.mkdir(scope,{recursive:true,mode:0o700});
 const file=path.join(scope,p.key+'.json');let memo;try{memo=JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 async function record(obj,first=false){memo={...memo,...obj,at:new Date().toISOString()};const n=first?file:file+'.'+randomUUID();const h=await fs.open(n,'wx',0o600);try{await h.writeFile(JSON.stringify(memo));await h.sync();}finally{await h.close();}if(!first)await fs.rename(n,file);const d=await fs.open(scope,'r');try{await d.sync();}finally{await d.close();}}
 async function mark(obj){if(obj.phase==='public_attempt'){const lock=await fs.open(file+'.public-attempt','wx',0o600);try{await lock.writeFile(p.reviewHash);await lock.sync();}finally{await lock.close();}}await record(obj);}
 if(memo){assert.equal(memo.hash,p.reviewHash,'Intent key already bound to another artifact');if(memo.phase==='verified')return memo;
  if(resume){assert.ok(memo.phase==='prepared'&&memo.detail&&ids(memo.container)&&!memo.id&&!apply,'Only an exited, never-submitted existing container may be resumed');
   const result=await api.finishPrepared(p,memo.container,mark);await record({phase:'published_unverified',id:result.id});}
  if(!memo.id)return {phase:'held_existing_'+memo.phase,container:memo.container||null};
  const r=await api.read(p,memo.id);await record({phase:'verified',...r});return memo;
 }
 if(!apply)return {phase:'preflight',account:c.account,publications:0};
 for(const a of p.assets){const url=new URL(a.url);assert.ok(allowed.some(s=>{const base=new URL(s);return base.origin===url.origin&&url.pathname.startsWith(base.pathname);}), 'Asset outside approved owned prefix');
  const r=await fetchAsset(url,{redirect:'error',signal:AbortSignal.timeout(60000)});assert.ok(r.ok&&r.headers.get('content-type')?.startsWith(a.kind==='image'?'image/jpeg':'video/mp4'),'Asset MIME/availability mismatch');const len=Number(r.headers.get('content-length'));assert.ok(len>0&&len<32e6,'Asset size missing or excessive');
  const bytes=await r.arrayBuffer();assert.ok(bytes.byteLength===len&&hash(Buffer.from(bytes))===a.sha256,'Hosted bytes differ from reviewed file');}
 await record({phase:'claimed',hash:p.reviewHash,platform:p.platform,account:c.account,format:p.format,key:p.key},true);
 try{const result=await api.post(p,mark);await record({phase:'published_unverified',id:result.id});const v=await api.read(p,result.id);await record({phase:'verified',...v});return memo;}
 catch(e){await record({detail:String(e.message).slice(0,180)});throw e;}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{const [mode,platform]=process.argv.slice(2);assert.ok(['identity','apply','reconcile','resume-prepared'].includes(mode));process.loadEnvFile('.env');const c=credentials(platform,process.env);const t=transport(c);
 if(mode==='identity')console.log(JSON.stringify(await t.identity()));
 else{let s='';for await(const part of process.stdin){s+=part;assert.ok(s.length<40000);}const p=JSON.parse(s);const cfg=JSON.parse(await fs.readFile('.private/operations/meta-publication-config.json','utf8'));
 const report=await execute({p,c,root:cfg.state_dir,allowed:cfg.media_prefixes,apply:mode==='apply',resume:mode==='resume-prepared',api:t});console.log(JSON.stringify(report));}
 }catch(e){console.error(String(e.message).slice(0,220));process.exitCode=1;}
}
