import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {check,credentials,transport,execute,checkPageAttachments} from '../scripts/meta-owned-publish.mjs';
import {eligible,cards,selectPublicCard,replyOnce} from '../scripts/threads-public-replies.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const gate=p=>({...p,reviewHash:hash(JSON.stringify([p.platform,p.account,p.format,p.body,p.link||'',p.assets]))});
const bytes=Buffer.from('image fixture'),image={url:'https://static.example/art/a.jpg',alt:'Fixture',kind:'image',sha256:hash(bytes)};
const item=gate({platform:'instagram',format:'photo',key:'fixture-post',account:'studio',language:'en',body:'One actual controlled finish.',assets:[image]});
const c={id:'123',account:'studio',platform:'instagram',version:'v25.0',token:'not-a-secret'};
test('Page formats cannot be enabled by a matching caption and wrong native attachment',()=>{
 const a={type:'photo',target:{id:'321'}},b={type:'photo',target:{id:'322'}},dest='https://example.org/field/';
 checkPageAttachments({format:'text'},{data:[]});assert.throws(()=>checkPageAttachments({format:'text'},{data:[a]}));
 checkPageAttachments({format:'photo'},{data:[a]});assert.throws(()=>checkPageAttachments({format:'photo'},{data:[{type:'link'}]}));
 const album={format:'album',assets:[{},{}]};checkPageAttachments(album,{data:[{type:'album',subattachments:{data:[a,b]}}]});
 for(const data of [[a],[a,a],[{subattachments:{data:[a,b],paging:{next:'later'}}}]])assert.throws(()=>checkPageAttachments(album,{data}));
 checkPageAttachments({format:'link',link:dest},{data:[{type:'share',url:'https://l.facebook.com/l.php?u='+encodeURIComponent(dest)}]});
 assert.throws(()=>checkPageAttachments({format:'link',link:dest},{data:[{type:'share',url:dest+'different'}]}));
});
test('reject changed caption, language and repeated album member',()=>{assert.throws(()=>check({...item,body:'different'}));assert.throws(()=>check({...item,language:'ru'}));assert.throws(()=>check(gate({...item,format:'carousel',assets:[image,image]})));});
test('an Instagram grant is not a Page or Threads grant',()=>{for(const p of ['facebook','threads'])assert.throws(()=>credentials(p,{IG_ACCESS_TOKEN:'fixture'}),/Provision/);});
async function dir(t){const a=await fs.mkdtemp(path.join(os.tmpdir(),'owned-poster-'));t.after(()=>fs.rm(a,{recursive:true,force:true}));return a;}
const apiBase={identity:async()=>{},read:async(p,id)=>({id,permalink:'https://www.instagram.com/p/fixture/'})};
const media=()=>new Response(bytes,{headers:{'content-type':'image/jpeg','content-length':String(bytes.length)}});
test('exact local receipt; duplicate cannot cross a public boundary',async t=>{let n=0;const args={p:item,c,root:await dir(t),allowed:['https://static.example/art/'],apply:true,fetchAsset:media,api:{...apiBase,post:async(p,mark)=>{await mark({phase:'public_attempt'});n++;return {id:'710'};}}};
 assert.equal((await execute(args)).phase,'verified');assert.equal((await execute(args)).phase,'verified');assert.equal(n,1);
 await assert.rejects(execute({...args,p:gate({...item,body:'Another caption'})}),/bound/);});
test('unknown after publish: no retry or resume',async t=>{let n=0;const args={p:item,c,root:await dir(t),allowed:['https://static.example/art/'],apply:true,fetchAsset:media,api:{...apiBase,post:async(p,mark)=>{await mark({phase:'public_attempt'});n++;throw Error('lost receipt');}}};await assert.rejects(execute(args));assert.equal((await execute(args)).phase,'held_existing_public_attempt');await assert.rejects(execute({...args,apply:false,resume:true}));assert.equal(n,1);});
test('before publish: reconcile already ready original container, no second create',async t=>{let created=0,published=0;const p=gate({...item,format:'reel',assets:[{...image,kind:'video'}]});const args={p,c,root:await dir(t),allowed:['https://static.example/art/'],apply:true,fetchAsset:()=>new Response(bytes,{headers:{'content-length':String(bytes.length),'content-type':'video/mp4'}}),api:{...apiBase,post:async(p,mark)=>{created++;await mark({phase:'prepared',container:'712'});throw Error('temporarily not ready');},finishPrepared:async(p,id,mark)=>{assert.equal(id,'712');await mark({phase:'public_attempt'});published++;return {id:'713'};}}};await assert.rejects(execute(args));assert.equal((await execute({...args,apply:false,resume:true})).id,'713');assert.equal(created,1);assert.equal(published,1);});
test('foreign CDN or changed served bytes cannot be claimed or sent',async t=>{const root=await dir(t);const args={p:item,c,root,api:apiBase,apply:true,fetchAsset:media};await assert.rejects(execute({...args,allowed:['https://other.example/art/']}),/owned prefix/);await assert.rejects(execute({...args,allowed:['https://static.example/art/'],p:gate({...item,assets:[{...image,sha256:'a'.repeat(64)}]})}),/differ/);});
for(const [platform,format] of Object.entries({instagram:['photo','carousel','story','reel'],threads:['text','photo','carousel','video'],facebook:['text','link','photo','album','story','reel']}))for(const f of format){
 test(platform+' '+f+' native transport sequence (offline)',async()=>{let counter=200,publics=0;const routes=[];const credential={...c,platform};const isFB=platform==='facebook';
  const api=transport(credential,async(url,opt)=>{const u=new URL(url);assert.ok([({instagram:'graph.instagram.com',threads:'graph.threads.net',facebook:'graph.facebook.com'})[platform],'rupload.facebook.com'].includes(u.hostname));const edge=u.pathname.split('/').at(-1);const v=opt.body?Object.fromEntries(opt.body):{};routes.push([edge,v]);
   if(opt.method==='GET')return Response.json({id:edge,status:'FINISHED',status_code:'FINISHED'});if(u.hostname==='rupload.facebook.com')return Response.json({success:true});
   if(edge==='video_reels')return Response.json(v.upload_phase==='start'?{video_id:'321',upload_url:'https://rupload.facebook.com/video-upload/321'}:{success:true});
   if(edge==='photo_stories')return Response.json({post_id:'123_456'});if(edge==='photos')return Response.json({id:String(++counter),post_id:'123_456'});
   return Response.json({id:String(++counter)});
  },async()=>{});
  const v=['video','reel'].includes(f);const p={...item,platform,format:f,link:'https://example.org',assets:['photo','story','reel','video'].includes(f)?[{...image,kind:v?'video':'image'}]:['carousel','album'].includes(f)?[image,{...image,url:'https://static.example/art/b.jpg'}]:[]};const r=await api.post(p,async s=>{if(s.phase==='public_attempt')publics++;});assert.ok(r.id);assert.equal(publics,1);assert.ok(routes.length>0);
  if(f==='carousel')assert.equal(routes.filter(([e,x])=>x.is_carousel_item==='true').length,2);if(isFB&&f==='album')assert.equal(routes.filter(([e,x])=>x.published==='false').length,2);});
}
const now=new Date('2026-11-28T12:00:00Z'),from=new Date(+now-3600000);
const comment={id:'212',username:'example_user',text:'Can I run this on my own servers?',timestamp:new Date(+now-12000).toISOString(),root_post:{id:'211'},replied_to:{id:'211'},is_reply:true};
const facts=[{key:'infra',question:'Can we choose the host?',source:'https://example.org/workspace',reply:'You can choose an agreed customer-controlled environment.',review_until:'2026-12-20T00:00:00Z'}];
test('recurring public replies need the same account single-test receipt, not just a numeric setting',async t=>{
 const root='211',target='213',folder=await dir(t),owner='110',account='studio';let sends=0;
 const api={owner,account,identity:async()=>{},root:async()=>{},input:async()=>({...comment,id:target}),create:async()=>{sends++;return '700';},ready:async()=>{},publish:async()=>'801',read:async()=>({id:'801',permalink:'https://www.threads.com/@studio/post/sample'})};
 const params={mode:'live',root,target,dir:folder,api,facts,now,policy:{owner,account,owned_roots:[root],test_reply:'212',verified_test_id:'800',live:true,listen_from:from.toISOString()},chooser:async()=>({decision:'answer',key:'infra'})};
 await assert.rejects(replyOnce(params),{code:'ENOENT'});await fs.mkdir(path.join(folder,owner));
 const receipt={owner,account,target:'212',id:'800',root,mode:'single-test',state:'verified'};
 for(const change of [{state:'public_attempt'},{mode:'live'},{account:'other'},{owner:'333'},{root:'999'},{id:'888'},{target:'222'}]){
  await fs.writeFile(path.join(folder,owner,'212.json'),JSON.stringify({...receipt,...change}));
  await assert.rejects(replyOnce(params),/receipt/);
 }
 assert.equal(sends,0);await fs.writeFile(path.join(folder,owner,'212.json'),JSON.stringify(receipt));
 assert.equal((await replyOnce(params)).state,'verified');assert.equal(sends,1);
});
test('public inbox excludes echoes, wrong parent, historical and private requests',()=>{assert.ok(eligible(comment,'211','studio',from,now));for(const x of [{username:'STUDIO'},{is_reply:false},{root_post:{id:'999'}},{replied_to:{id:'888'}},{timestamp:'2020-01-01'},{text:'What about my order?'},{text:'My address is x@example.org?'},{text:'Nice photo.'}])assert.equal(eligible({...comment,...x},'211','studio',from,now),false);});
test('card expiry, unknown selection and unsafe references are held',async()=>{assert.equal(await selectPublicCard('question',facts,async()=>({decision:'answer',key:'unknown'}),now),null);assert.equal(await selectPublicCard('q',facts,async()=>{throw Error('should not run')},new Date('2028-01-01')),null);assert.throws(()=>cards([{...facts[0],source:'http://example.com'}]));});
test('direct public test only once; preview never writes and no model-created prose is sent',async t=>{let n=0;const api={account:'studio',owner:'110',identity:async()=>{},root:async()=>{},input:async()=>comment,create:async(id,text)=>{assert.equal(text,facts[0].reply);return '700';},ready:async()=>{},publish:async()=>{n++;return '800';},read:async()=>({id:'800',permalink:'https://www.threads.com/@studio/post/test'})};const args={api,root:'211',target:'212',dir:await dir(t),facts,now,policy:{owner:'110',account:'studio',owned_roots:['211'],listen_from:from.toISOString(),test_reply:'212',live:false},chooser:async()=>({decision:'answer',key:'infra',invented:'ignored'})};assert.equal((await replyOnce({...args,mode:'preview'})).state,'preview');assert.equal(n,0);assert.equal((await replyOnce({...args,mode:'single-test'})).state,'verified');assert.equal((await replyOnce({...args,mode:'single-test'})).state,'already_claimed_no_retry');assert.equal(n,1);});
