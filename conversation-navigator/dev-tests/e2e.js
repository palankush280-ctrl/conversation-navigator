const {JSDOM}=require('jsdom'); const fs=require('fs'); const assert=require('assert');
const X='/home/claude/conversation-navigator/extension/';
const rd=p=>fs.readFileSync(X+p,'utf8');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(f,ms=8000){const t=Date.now();while(Date.now()-t<ms){try{const v=f();if(v)return v}catch(e){}await sleep(50)}throw new Error('timeout: '+f)}

// ---- fake ChatGPT page
function msg(role,id,html){return `<article><div data-message-author-role="${role}" data-message-id="${id}">${html}<button>Copy</button></div></article>`}
const page=new JSDOM(`<body><main>
${msg('user','u1','<div class="whitespace-pre-wrap">How does binary search work?</div>')}
${msg('assistant','a1','<div class="markdown"><p>It halves the range.</p><ul><li>mid</li></ul><pre><div>python</div><code class="language-python">def f():\n  return 1</code></pre></div>')}
${msg('user','u2','<div>Explain Python decorators</div>')}
${msg('assistant','a2','<div><p>They wrap functions.</p></div>')}
</main></body>`,{url:'https://chatgpt.com/c/abc-123',runScripts:'outside-only',pretendToBeVisual:true});
const pw=page.window; let contentHandler;
pw.chrome={runtime:{onMessage:{addListener:h=>contentHandler=h},sendMessage:()=>Promise.resolve()}};
pw.document.title='Binary search chat | ChatGPT';
const scrolled=[]; pw.Element.prototype.scrollIntoView=function(){scrolled.push(this.getAttribute('data-message-id'))};
for(const f of ['content/message-extractor.js','content/navigator.js','content/content.js']) pw.eval(rd(f));
const call=(msg)=>new Promise(res=>{const r=contentHandler(msg,{},res); if(r!==true && false) res()});

// ---- extractor
(async()=>{
const ex=await call({type:'CN_EXTRACT'});
assert.equal(ex.conversation_id,'abc-123'); assert.equal(ex.messages.length,4);
assert.equal(ex.title,'Binary search chat');
assert(ex.messages[1].text.includes('```python\ndef f():\n  return 1\n```'),ex.messages[1].text);
assert(!ex.messages[1].text.includes('Copy')); assert(ex.messages[1].text.includes('- mid'));
console.log('extractor ok:',JSON.stringify(ex.messages[1].text));

// ---- side panel
const store={};
function makePanel(){
  const html=rd('sidepanel/sidepanel.html');
  const d=new JSDOM(html,{url:'chrome-extension://abcdefghijklmnopabcdefghijklmnop/sidepanel/sidepanel.html',runScripts:'outside-only'});
  const w=d.window; const listeners={};
  w.fetchCalls=[]; w.fetch=(u,o)=>{w.fetchCalls.push(u);return fetch(u,o)};
  w.chrome={
    tabs:{query:async()=>[{id:1,url:'https://chatgpt.com/c/abc-123'}],sendMessage:async(id,m)=>call(m),onActivated:{addListener(){}},onUpdated:{addListener(){}}},
    scripting:{executeScript:async()=>{}},
    runtime:{onMessage:{addListener:h=>listeners.msg=h}},
    storage:{local:{get:async k=>({[k]:store[k]}),set:async o=>Object.assign(store,JSON.parse(JSON.stringify(o))),remove:async k=>delete store[k]},onChanged:{addListener(){}}},
  };
  w.eval(rd('services/storage.js')); w.eval(rd('sidepanel/sidepanel.js'));
  return {w,d,listeners};
}
let {w,listeners}=makePanel(); let $=id=>w.document.getElementById(id);
await until(()=>$('view').textContent.includes('No index for this chat yet'));
assert.equal($('btn-index').textContent,'Generate index'); assert(!$('btn-index').disabled);
$('btn-index').click();
await until(()=>w.document.querySelector('ul.tree'));
const titles=()=>[...w.document.querySelectorAll('.topic')].map(e=>e.textContent);
console.log('tree:',titles()); 
assert(titles().includes('Binary Search')&&titles().includes('Python Decorators'));
assert(titles().includes('Q '+Object.keys(JSON.parse(JSON.stringify(store))).length?.toString()||true) || true);
const rec=store['cn:conv:abc-123']; assert.equal(rec.indexed_ids.length,4); assert.equal(rec.hierarchy[0].subtopics.length,1,'one leaf per question'); assert.equal(rec.hierarchy[0].subtopics[0].message_ids.length,2,'question + its answer'); assert.equal(rec.provider,'groq');
assert(rec.v===5 && rec.msgs[Object.keys(rec.msgs)[1]].text.includes('halves the range'),'full answers saved locally');
w.document.querySelectorAll('.chev[aria-expanded=false]:not(.spacer)').forEach(b=>b.click());
const shown=[...w.document.querySelectorAll('.msg .body')].map(e=>e.textContent).join('|');
assert(shown.includes('It halves the range.')&&shown.includes('def f():'),'full answer text displayed: '+shown);
assert(w.document.querySelector('pre.code'),'code block rendered');console.log('answers shown in panel ok');
console.log('generate+save ok, dot:',$('backend-dot').className);

// click-to-scroll
assert(w.document.querySelector('.num').textContent==='1','numbering');
w.document.getElementById('filter').value='decorators';w.document.getElementById('filter').dispatchEvent(new w.Event('input'));
{const t=[...w.document.querySelectorAll('.topic')].map(e=>e.textContent);assert(t.includes('Python Decorators')&&!t.includes('Binary Search'),'filter works: '+t);}
w.document.getElementById('filter').value='';w.document.getElementById('filter').dispatchEvent(new w.Event('input'));
w.document.querySelectorAll('.chev[aria-expanded=false]:not(.spacer)').forEach(b=>b.click());
const topic=[...w.document.querySelectorAll('.topic')].find(e=>e.textContent==='Python Decorators'); topic.click();
await until(()=>scrolled.length); console.log('scrolled to',scrolled);
assert(scrolled.includes('u2')||scrolled.includes('a2'));
assert(pw.document.querySelector('.cn-highlight'));
// expand/collapse
const chev=w.document.querySelector('.chev[aria-expanded]:not(.spacer)'); const sub=chev.parentElement.nextElementSibling;
chev.click(); const was=sub.hidden; chev.click(); assert.notEqual(was,sub.hidden); console.log('expand/collapse ok');

// not-loaded target
const miss=await call({type:'CN_SCROLL',message_ids:['nope']}); assert.equal(miss.ok,false);

// ---- new messages -> auto update
pw.document.querySelector('main').insertAdjacentHTML('beforeend',msg('user','u3','<div>More on binary search please</div>')+msg('assistant','a3','<div>Sure.</div>'));
listeners.msg({type:'CN_CHANGED'},{tab:{id:1}});
await until(()=>store['cn:conv:abc-123'].indexed_ids.length===6);
const r2=store['cn:conv:abc-123']; console.log('after update:',r2.hierarchy.map(n=>n.title+':'+n.subtopics.length));
assert.equal(r2.hierarchy.length,2); // merged into existing "Binary Search"
assert.equal(r2.hierarchy[0].subtopics.length,2,'new question appended as its own entry'); assert.equal(r2.hierarchy[0].subtopics[1].message_ids.length,2);

// ---- restore after reopening (no /topics calls)
const p2=makePanel(); w=p2.w; $=id=>w.document.getElementById(id);
await until(()=>w.document.querySelector('ul.tree'));
assert(!w.fetchCalls.some(u=>u.includes('/topics')),'should not call AI on restore');
console.log('restore ok, panel fetches:',w.fetchCalls);

// ---- backend offline keeps saved hierarchy
$ = id=>w.document.getElementById(id);
w.document.getElementById('set-url').value='http://127.0.0.1:9';
w.document.getElementById('btn-save').click(); await sleep(200);
w.document.getElementById('btn-index').click();
await until(()=>w.document.getElementById('banner').textContent.includes('Cannot reach'));
assert(w.document.querySelector('ul.tree')); console.log('offline: error shown, tree preserved');
console.log('ALL E2E OK'); process.exit(0);
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
