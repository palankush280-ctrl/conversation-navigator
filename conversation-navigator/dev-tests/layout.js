const {JSDOM}=require('jsdom');const fs=require('fs');const assert=require('assert');
const rd=p=>fs.readFileSync('/home/claude/conversation-navigator/extension/'+p,'utf8');
function run(html){const d=new JSDOM(html,{url:'https://chatgpt.com/c/abc-123',runScripts:'outside-only'});const w=d.window;w.chrome={runtime:{onMessage:{addListener(){}},sendMessage:()=>Promise.resolve()}};w.eval(rd('content/message-extractor.js'));return w.CN;}
let CN=run('<main><section data-turn="user" data-testid="conversation-turn-1"><div>Hello there</div></section><section data-turn="assistant" data-testid="conversation-turn-2"><h6 class="sr-only">ChatGPT said:</h6><div><p>Hi! <button>Copy</button></p></div></section></main>');
let r=CN.extractMessages();assert.equal(r.messages.length,2);assert.equal(r.messages[1].role,'assistant');assert.equal(r.messages[1].text,'Hi!');
CN=run('<main><article data-testid="conversation-turn-3"><h5 class="sr-only">You said:</h5><div>Q?</div></article><article data-testid="conversation-turn-4"><h6 class="sr-only">ChatGPT said:</h6><div>A.</div></article></main>');
r=CN.extractMessages();assert.deepEqual(r.messages.map(m=>m.role+':'+m.text),['user:Q?','assistant:A.']);
CN=run('<main><div data-foo="1">x</div></main>');assert.equal(CN.extractMessages().messages.length,0);console.log(JSON.stringify(CN.diagnose()));
console.log('layouts ok');
// ---- new 2026 layout: search-unit-key, nested duplicate wrapper, CodeMirror, pill, virtualization cache
const html=(items)=>'<main>'+items.map(([k,ids,inner])=>`<div data-content-search-unit-key="${k}" data-chatgpt-search-message-ids="${ids}">${inner}</div>`).join('')+'</main>';
const U=(n,t)=>[`t${n}:0:user`,`id-u${n}`,`<div data-user-message-bubble>${t}</div>`];
const A=(n,t)=>[`t${n}:1:assistant`,`id-a${n}`,`<h6 class="sr-only">ChatGPT said:</h6><div data-markdown-copy="contents"><p>${t}</p><span data-pill>Community F… +1</span><div class="cm-editor"><div class="cm-content" data-language="python"><div class="cm-line">x = 1</div><div class="cm-line">  y = 2</div></div></div><button>Copy</button></div>`];
{
  const d=new JSDOM(html([U(1,'Q1'),A(1,'A1'),U(2,'Q2'),A(2,'A2')]),{url:'https://chatgpt.com/c/abc-123',runScripts:'outside-only'});
  const w=d.window;w.chrome={runtime:{onMessage:{addListener(){}},sendMessage:()=>Promise.resolve()}};w.eval(rd('content/message-extractor.js'));
  let r=w.CN.extractMessages();
  assert.deepEqual(r.messages.map(m=>m.role),['user','assistant','user','assistant']);
  assert.equal(r.messages[1].text,'A1\n\n```python\nx = 1\n  y = 2\n```');
  assert.equal(r.messages[0].dom_id,'id-u1');
  // virtualization: swap DOM to a later window, older messages must be remembered in order
  w.document.body.innerHTML=html([U(2,'Q2'),A(2,'A2 edited'),U(3,'Q3'),A(3,'A3')]);
  r=w.CN.extractMessages();
  assert.deepEqual(r.messages.map(m=>m.dom_id),['id-u1','id-a1','id-u2','id-a2','id-u3','id-a3']);
  assert(r.messages[3].text.startsWith('A2 edited'));
  // earlier window scrolled back into view: no duplicates, order kept
  w.document.body.innerHTML=html([U(1,'Q1'),A(1,'A1')]);
  assert.equal(w.CN.extractMessages().messages.length,6);
  console.log('2026 layout + virtualization cache ok');
}
{
  // sidebar items carrying search-unit keys must be ignored; stale DOM from the previous chat must not be adopted
  const side='<nav><div data-content-search-unit-key="s1:0:user" data-chatgpt-search-message-ids="side1">Old chat title</div></nav>';
  const d=new JSDOM(side+html([U(1,'Q1'),A(1,'A1')]),{url:'https://chatgpt.com/c/chat-A',runScripts:'outside-only'});
  const w=d.window;w.chrome={runtime:{onMessage:{addListener(){}},sendMessage:()=>Promise.resolve()}};w.eval(rd('content/message-extractor.js'));
  assert.equal(w.CN.extractMessages().messages.length,2);
  // navigate to chat B while the DOM still shows chat A
  w.history.pushState({},'','/c/chat-B');
  assert.equal(w.CN.extractMessages().messages.length,0,'stale chat A messages must not be adopted by B');
  w.document.body.innerHTML=side+html([U(9,'QB'),A(9,'AB')]);
  const r=w.CN.extractMessages(); assert.deepEqual(r.messages.map(m=>m.dom_id),['id-u9','id-a9']);
  console.log('sidebar exclusion + chat-switch isolation ok');
}
{
  // hidden cached thread must be ignored; adjacent same-turn units merge into one message
  const hidden='<div style="display:none">'+html([U(7,'OLD Q'),A(7,'OLD A')]).replace(/<\/?main>/g,'')+'</div>';
  const units='<main>'+hidden
   +`<div data-content-search-unit-key="t5:0:user" data-chatgpt-search-message-ids="id-u5">Question five</div>`
   +`<div data-content-search-unit-key="t5:1:assistant" data-chatgpt-search-message-ids="id-a5">Part one of the answer</div>`
   +`<div data-content-search-unit-key="t5:2:assistant" data-chatgpt-search-message-ids="id-a5b"><div class="cm-editor"><div class="cm-content" data-language="sql"><div class="cm-line">SELECT 1;</div></div></div></div></main>`;
  const d=new JSDOM(units,{url:'https://chatgpt.com/c/chat-Z',runScripts:'outside-only'});
  const w=d.window;w.chrome={runtime:{onMessage:{addListener(){}},sendMessage:()=>Promise.resolve()}};w.eval(rd('content/message-extractor.js'));
  const r=w.CN.extractMessages();
  assert.deepEqual(r.messages.map(m=>m.role),['user','assistant'],JSON.stringify(r.messages.map(m=>m.text)));
  assert(r.messages[1].text.includes('Part one')&&r.messages[1].text.includes('SELECT 1;'));
  assert(!JSON.stringify(r).includes('OLD'));
  assert(w.CN.diagnose().strategies['search-unit-key'].includes('raw'));
  console.log('hidden-thread exclusion + unit merging + diagnose ok');
}
