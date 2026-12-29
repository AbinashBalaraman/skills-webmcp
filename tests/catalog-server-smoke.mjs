// Production entrypoint smoke test; local snapshot/HTTP only, no GitHub sync.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { gzipSync } from 'node:zlib';
const dir = mkdtempSync(join(tmpdir(),'skills-webmcp-http-'));
const runtime = fileURLToPath(new URL('../dist/server.cjs',import.meta.url));
const repo = {id:'one', name:'Example', owner:'fixture', repo:'example', license:'MIT', isEligibleOpenSource:true};
const skill = {id:'entry', repoId:'one', repoName:'fixture/example', name:'Example', description:'fixture',
  pathInRepo:'SKILL.md', tags:[], tools:[], category:'Test', readmeContent:'This is a harmless fixture.', frontmatter:{}, compatibility:[]};
mkdirSync(join(dir,'data'));
writeFileSync(join(dir,'data/skills-snapshot.json.gz'),gzipSync(JSON.stringify({
  repositories:[repo,{...repo,id:'two',license:'NOASSERTION'}],
  skills:[skill,{...skill,id:'second',pathInRepo:'docs/SKILL.md',readmeContent:'Second fixture documentation.'}, {...skill,id:'withheld',repoId:'two'}],
})));
const browserCheck = process.argv.includes('--browser');
if (browserCheck) symlinkSync(dirname(runtime), join(dir,'dist'), 'dir');
const guard=join(dir,'offline.cjs');
writeFileSync(guard,"globalThis.fetch = () => { throw Error('Unexpected external fetch in offline smoke test'); };");
const child=spawn(process.execPath,['--require',guard,runtime],{cwd:dir,
  env:{...process.env,NODE_ENV:'production',HOST:'127.0.0.1',PORT:'0'},stdio:['ignore','pipe','pipe']});
let logs='';
const closed=once(child,'close');
const ready = new Promise((resolve,reject) => {
  child.on('error',reject);
  child.once('close',code => reject(new Error('Server exited: '+code+'\n'+logs)));
  const onLog = chunk => {
    logs+=chunk.toString();
    const match=logs.match(/listening on (http:\/\/127\.0\.0\.1:\d+)/);
    if (match) resolve(match[1]);
  };
  child.stdout.on('data',onLog); child.stderr.on('data',onLog);
});
let timer;
try {
  const base=await Promise.race([ready,new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(new Error('Timed out starting server\n'+logs)),15000);
  })]);
  const get=async path=>{
    const res=await fetch(base+path,{signal:AbortSignal.timeout(5000)});
    assert.equal(res.status,200); return res.json();
  };
  assert.equal((await get('/api/health')).availableSkills,2);
  assert.equal((await get('/api/skills?repoId=two')).total,0);
  assert.deepEqual((await get('/api/skills')).skills.map(s=>s.id),['entry','second']);
  const cards=await get('/api/skills?view=cards');
  assert.deepEqual(cards.skills.map(x=>x.id), ['entry','second']);
  assert.equal(cards.skills.some(s => 'readmeContent' in s || 'frontmatter' in s || 'tools' in s), false);
  assert.equal(JSON.stringify(cards).includes(skill.readmeContent), false);
  const detail=await get('/api/skills/manual/entry');
  assert.equal(detail.skill.id, 'entry');
  assert.equal(detail.skill.readmeContent, skill.readmeContent);
  assert.equal(detail.contentTrust, 'untrusted-third-party-text');
  for(const missing of ['withheld','Example','no-such-id']){
    assert.equal((await fetch(base+'/api/skills/manual/'+missing)).status,404);
  }
  assert.equal((await get('/api/mcp/info')).stats.totalSkills,2);
  assert.ok((await get('/api/webmcp/intro')).constructor === Object);
  const post = async (path, body) => {
    const res = await fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
    assert.equal(res.status,200); return res.json();
  };
  const web=(name,args)=>post('/api/webmcp/invoke',{name,args});
  const rpc=(method,params)=>post('/api/mcp',{jsonrpc:'2.0',id:1,method,params});
  const tools=await rpc('tools/list',{});
  assert.ok(tools.result.tools.some(t=>t.name==='get_skill_manual'));
  const hits=await web('search_skills',{keyword:'Example',limit:2});
  assert.ok(hits.skills.some(s=>s.id==='entry' && !('documentation' in s)));
  const ambiguous=await web('get_skill_manual',{skillIdOrName:'Example'});
  assert.equal(ambiguous.result.code,'AMBIGUOUS_NAME');
  assert.equal(ambiguous.result.documentation,undefined);
  const manual=await web('get_skill_manual',{skillIdOrName:'entry'});
  assert.equal(manual.result.source.resourceUri,'skill://one/entry');
  assert.equal(manual.result.contentTrust,'untrusted-third-party-text');
  const other=await rpc('tools/call',{name:'get_skill_manual',arguments:{skillIdOrName:'entry'}});
  assert.deepEqual(JSON.parse(other.result.content[0].text),manual.result);
  const resource=await rpc('resources/read',{uri:manual.result.source.resourceUri});
  assert.equal(resource.result.contents[0].text,skill.readmeContent);
  const wrong=await rpc('resources/read',{uri:'skill://two/entry'});
  assert.equal(wrong.error.code,-32002);
  const events=(await get('/api/mcp/logs')).logs;
  assert.ok(events.length && events.every(e=>e.clientIp === undefined &&
    Object.keys(e.payload).every(k=>['event','method','durationMs'].includes(k))));
  assert.equal(JSON.stringify(events).includes(skill.readmeContent),false);
  if (browserCheck) {
    const script=fileURLToPath(new URL('./smoke-explorer.py',import.meta.url));
    const result=spawnSync('python', [script,base], {stdio:'inherit', timeout:60000});
    assert.ifError(result.error);
    assert.equal(result.status,0,'Browser explorer smoke failed');
  }
  console.log('PASS: loopback production health, eligibility, discovery, search, ambiguous names, manual and canonical MCP resource.');
} finally {
  clearTimeout(timer); child.kill(); await closed; rmSync(dir,{recursive:true,force:true});
}
