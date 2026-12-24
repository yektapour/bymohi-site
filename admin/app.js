/* Mohi's dashboard. Edits a draft of content.json on this device, shows it on the real page,
   checks it, and publishes it as one commit to the site's source repository. */
(async()=>{
'use strict';
const V=new URL(document.currentScript?.src||location.href).search;
const [schema,icons]=await Promise.all(['schema','icons'].map(n=>fetch(`/admin/${n}.json${V}`).then(r=>r.json())));
Content.use(schema,icons);

/* ---------- small tools ---------- */
const $=s=>document.querySelector(s);
const el=(tag,at,...kids)=>{const e=document.createElement(tag);
  for(const[k,v]of Object.entries(at||{})){if(v===null||v===undefined||v===false)continue;
    if(k.startsWith('on'))e.addEventListener(k.slice(2),v);else if(k in e&&!['list','role','style','type','width','height'].includes(k)&&typeof v!=='string')e[k]=v;else e.setAttribute(k,v===true?'':v)}
  e.append(...kids.flat().filter(k=>k!==null&&k!==undefined&&k!==false));return e};
const num=(n,w)=>`${n} ${w}${n===1?'':'s'}`;
const clone=o=>JSON.parse(JSON.stringify(o)),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const debounce=(f,ms)=>{let t;return(...a)=>{clearTimeout(t);t=setTimeout(()=>f(...a),ms)}};
const LS={get(k){try{return localStorage.getItem('mohi.'+k)}catch(e){return null}},set(k,v){try{localStorage.setItem('mohi.'+k,v)}catch(e){}},del(k){try{localStorage.removeItem('mohi.'+k)}catch(e){}}};
// the draft and its new images live in this browser's database, so closing the page loses nothing
const DB=(()=>{let p;const open=()=>p||(p=new Promise((ok,no)=>{const r=indexedDB.open('mohi',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)}));
  const run=async(mode,f)=>{const s=(await open()).transaction('kv',mode).objectStore('kv');return new Promise((ok,no)=>{const r=f(s);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})};
  return{get:k=>run('readonly',s=>s.get(k)).catch(()=>undefined),set:(k,v)=>run('readwrite',s=>s.put(v,k)),clear:()=>run('readwrite',s=>s.clear()).catch(()=>{})}})();
let toastT;
function toast(m,bad){const t=$('#toast');t.textContent=m;t.className='toast'+(bad?' bad':'');t.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>t.hidden=true,bad?7000:3800)}
// a dangerous button asks once more in place
const sure=(label,run,cls='btn danger')=>{const b=el('button',{type:'button',class:cls},label);let t;
  b.addEventListener('click',()=>{if(b.dataset.sure){clearTimeout(t);delete b.dataset.sure;b.textContent=label;run()}else{b.dataset.sure=1;b.textContent='Sure? Press again';t=setTimeout(()=>{delete b.dataset.sure;b.textContent=label},3500)}});return b};

const WHY={type:'This value is not valid.',required:'This cannot be empty.',long:'This is too long.',url:'Use a full link that starts with https://',email:'This email is not valid.',slug:'Only lowercase letters, numbers and hyphens.',range:'This is outside the allowed range.',color:'A colour looks like #c9b994.',choice:'Pick one of the options.',label:'Every link needs a short name.',twice:'Another work already uses this address.',empty:'At least one work has to be visible on the site.',many:'The site has room for 60 works. Hide a few.',gone:'The chosen work is no longer on the site.',contrast:'Too little contrast with the background to be readable.',image:'It has no image.'};
const HEALTH={load:'The page did not open.',scene:'The cube did not draw.',wide:'The page is wider than the screen.',works:'The works do not display correctly.',tall:'The home page scrolls slightly.',overlap:'Texts cover each other.',intro:'The intro line takes up a lot of the page.'};
const BLOCKING=['load','wide','works','overlap'];

/* ---------- GitHub ---------- */
let token=LS.get('token'),repo=LS.get('repo')||'yektapour/bymohi';
const BRANCH='main';
class Hub extends Error{constructor(s,m){super(m);this.status=s}}
async function gh(path,opt={}){
  let r;try{r=await fetch('https://api.github.com'+path,{...opt,cache:'no-store',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',...(opt.body?{'Content-Type':'application/json'}:{})}})}catch(e){throw new Hub(0,'network')}
  if(!r.ok){let m='';try{m=(await r.json()).message}catch(e){}throw new Hub(r.status,m||r.statusText)}
  return r.status===204?null:r.json();
}
const post=(path,body,method='POST')=>gh(`/repos/${repo}${path}`,{method,body:JSON.stringify(body)});
const bytes=b=>Uint8Array.from(atob(b.replace(/\s/g,'')),c=>c.charCodeAt(0)),utf8=b=>new TextDecoder().decode(bytes(b));
function say(e){
  if(e.status===401)return 'This access key is wrong or has expired. Sign in with a new one.';
  if(e.status===403||e.status===404)return `This key does not have enough access to ${repo}. It needs Contents: Read and write.`;
  if(e.status===0)return 'Could not reach GitHub. Check your connection and try again.';
  return 'Error: '+(e.message||e);
}
async function versionAt(ref){
  const[f,m]=await Promise.all([gh(`/repos/${repo}/contents/content.json?ref=${ref}`),gh(`/repos/${repo}/contents/media?ref=${ref}`)]);
  const media={};for(const x of m)if(x.type==='file')media[x.name.replace(/\.[^.]+$/,'')]={name:x.name,sha:x.sha};
  return{sha:ref,content:JSON.parse(utf8(f.content)),media};
}
const head=async()=>(await gh(`/repos/${repo}/git/ref/heads/${BRANCH}`)).object.sha;

/* ---------- state ---------- */
let remote,draft,checked,errs=[],good;   // remote: what is saved on GitHub; good: the last draft that passed
let pics={};      // slug -> {blob,w,h,url}: images chosen here and not published yet
let revive={};    // slug -> {name,sha}: images brought back by restoring an older version
let live={};      // slug -> {src,sm,w,h}: images that are on the site right now
const past=[],future=[];let lastKey='',lastAt=0;

const hasImage=s=>!!(pics[s]||revive[s]||remote.media[s]);
const usedPics=()=>Object.keys(pics).filter(s=>draft.works.some(w=>w.slug===s));
const dirty=()=>!same(checked,remote.checked)||usedPics().length>0||Object.keys(revive).length>0;
function recheck(){
  const r=Content.check(draft);checked=r.content;errs=r.errs;
  draft.works.forEach((w,i)=>{if(!hasImage(w.slug))errs.push([`works.${i}.image`,'image'])});
  if(!errs.length)good=clone(checked);
}
const store=debounce(()=>DB.set('draft',{base:remote.sha,content:draft,revive}).catch(()=>toast('This browser cannot keep your draft. Publish before you close the page.',true)),300);
// every edit goes through here; edits to the same field within a moment undo together
function edit(key,change){
  const now=Date.now();if(key!==lastKey||now-lastAt>1200){past.push(clone(draft));if(past.length>80)past.shift()}
  lastKey=key;lastAt=now;future.length=0;change(draft);touched();
}
function touched(){recheck();store();status();markErrors();preview()}
function step(from,to){if(!from.length)return;to.push(clone(draft));draft=from.pop();lastKey='';touched();show(section)}

/* ---------- images ---------- */
const asked={};
async function hubImage(sha){return asked[sha]||(asked[sha]=gh(`/repos/${repo}/git/blobs/${sha}`).then(async b=>{
  const url=URL.createObjectURL(new Blob([bytes(b.content)])),i=await decode(url);return{src:url,w:i.naturalWidth,h:i.naturalHeight}}).catch(e=>{delete asked[sha];throw e}))}
const decode=url=>new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>no(new Error('image'));i.src=url});
async function imageOf(s){
  if(pics[s])return{src:pics[s].url,w:pics[s].w,h:pics[s].h};
  if(revive[s])return hubImage(revive[s].sha);
  if(live[s]&&remote.media[s])return live[s];
  if(remote.media[s])return hubImage(remote.media[s].sha);
  return null;
}
// scaled to 2400px at most and saved as JPEG; the site makes its own sizes from this
async function prepare(file,turn=0){
  const src=URL.createObjectURL(file);let i;try{i=await decode(src)}finally{setTimeout(()=>URL.revokeObjectURL(src),2000)}
  const s=Math.min(1,2400/Math.max(i.naturalWidth,i.naturalHeight)),w=Math.round(i.naturalWidth*s),h=Math.round(i.naturalHeight*s);
  if(Math.min(w,h)<400)throw new Error('small');if(Math.max(w,h)/Math.min(w,h)>4)throw new Error('narrow');
  const c=document.createElement('canvas'),q=turn%2;c.width=q?h:w;c.height=q?w:h;const g=c.getContext('2d');
  g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.translate(c.width/2,c.height/2);g.rotate(turn*Math.PI/2);g.drawImage(i,-w/2,-h/2,w,h);
  const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.93));if(!blob)throw new Error('image');
  return{blob,w:c.width,h:c.height,url:URL.createObjectURL(blob)};
}
const imgErr=e=>e.message==='small'?'This image is too small. Its short side has to be at least 400 pixels.':e.message==='narrow'?'This image is too narrow (more than 4 to 1).':'This file could not be opened. Choose a JPG, PNG or WEBP.';
const savePics=()=>DB.set('pics',Object.fromEntries(Object.entries(pics).map(([k,v])=>[k,{blob:v.blob,w:v.w,h:v.h}]))).catch(()=>toast('This browser is out of space and cannot keep new images. Publish before you close the page.',true));

/* ---------- live preview: the real page, filled with the draft ---------- */
const readLive=d=>{const m={};d.querySelectorAll('.works img').forEach(i=>{const s=i.getAttribute('src').split('/').pop().replace(/\.webp$/,'');m[s]={src:`/works/${s}.webp`,sm:`/works/sm/${s}.webp`,w:+i.getAttribute('width'),h:+i.getAttribute('height')}});return m};
let shownPics={};
window.mohiPreview=d=>Content.fill(d,good,s=>shownPics[s]||{src:'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/%3E',w:1000,h:1000});
async function gather(){const o={};await Promise.all(Content.visible(good).map(async w=>{try{const i=await imageOf(w.slug);if(i)o[w.slug]=i}catch(e){}}));shownPics=o}
let pvPage='/',pvSize='phone';const SIZES={phone:[390,760],desk:[1280,800]};
const preview=debounce(async()=>{if(!good)return;await gather();$('#pvFrame').src=pvPage+'?preview='+Date.now();
  $('#pvNote').textContent=errs.length?'Showing the last version without errors.':''},450);
function fit(){const st=$('#pvStage'),f=$('#pvFrame'),[w,h]=SIZES[pvSize],k=Math.min(1,(st.clientWidth-2)/w,(st.clientHeight-2)/h);if(k<=0)return;
  Object.assign(f.style,{width:w+'px',height:h+'px',transform:`scale(${k}) translateX(-50%)`})}
new ResizeObserver(fit).observe($('#pvStage'));
const seg=(id,set)=>$(id).addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;for(const x of $(id).children)x.setAttribute('aria-pressed',x===b);set(b.dataset.v)});
seg('#pvPage',v=>{pvPage=v;preview()});seg('#pvSize',v=>{pvSize=v;fit();preview()});
const look=(page)=>{if(page!==pvPage){pvPage=page;for(const x of $('#pvPage').children)x.setAttribute('aria-pressed',x.dataset.v===page);preview()}};
$('#showPreview').onclick=()=>{$('#pv').classList.add('open');fit()};$('#hidePreview').onclick=()=>$('#pv').classList.remove('open');

/* ---------- forms drawn from the rules ---------- */
// one field; get/set reach its value, path names it for errors
function field(f,path,get,set){
  const id='f-'+path.replace(/\W/g,'-'),v=get(),count=el('span',{class:'n'}),err=el('p',{class:'err','data-err':path,hidden:true});
  const size=t=>{if(!f.max||!['text','area','paragraphs'].includes(f.type))return;const n=Content.len(t);count.textContent=`${n}/${f.max}`;count.classList.toggle('over',n>f.max)};
  const put=x=>{set(x);if(typeof x==='string')size(x)};
  let c;const base={id,'data-path':path};
  if(f.type==='bool'){c=el('label',{class:'sw'},el('input',{...base,type:'checkbox',checked:v===true,onchange:e=>set(e.target.checked)}),el('span',{},f.label));
    return el('div',{class:'f'},c,f.help&&el('span',{class:'note'},f.help),err)}
  if(f.type==='area')c=el('textarea',{...base,class:'ltr',oninput:e=>put(e.target.value)});
  else if(f.type==='paragraphs')c=el('textarea',{...base,class:'ltr',oninput:e=>{size(e.target.value);set(e.target.value.split(/\n\s*\n/))}});
  else if(f.type==='number'){const out=el('span',{class:'n'},v);count.replaceWith(out);
    c=el('input',{...base,type:'range',min:String(f.min),max:String(f.max),step:String(f.step),oninput:e=>{out.textContent=+e.target.value;set(+e.target.value)}});c.value=v;
    return el('div',{class:'f'},el('label',{class:'l',for:id},f.label,out),c,f.help&&el('span',{class:'note'},f.help),err)}
  else if(f.type==='color'){const t=el('input',{...base,type:'text',class:'ltr',maxlength:'7',oninput:e=>{if(/^#[0-9a-f]{6}$/i.test(e.target.value))w.value=e.target.value;set(e.target.value)}}),w=el('input',{type:'color','aria-label':f.label,oninput:e=>{t.value=e.target.value;set(e.target.value)}});t.value=v;w.value=/^#[0-9a-f]{6}$/i.test(v)?v:'#000000';c=el('div',{class:'pair'},w,t)}
  else if(f.type==='choice'){c=el('select',{...base,onchange:e=>set(e.target.value)},Object.entries(f.options).map(([k,l])=>el('option',{value:k,selected:k===v},l)))}
  else if(f.type==='work'){c=el('select',{...base,onchange:e=>set(e.target.value)},el('option',{value:''},'First three works side by side'),Content.visible(draft).map(w=>el('option',{value:w.slug,selected:w.slug===v},w.title)))}
  else if(f.type==='year'){c=el('input',{...base,type:'number',class:'ltr',min:'1950',max:'2100',oninput:e=>set(e.target.value===''?'':+e.target.value)});c.value=v}
  else{c=el('input',{...base,type:f.type==='email'?'email':f.type==='url'?'url':'text',class:'ltr',dir:'auto',placeholder:f.type==='url'?'https://':null,oninput:e=>put(e.target.value)})}
  if(['area','text','email','url','slug'].includes(f.type)){c.value=v??'';size(c.value)}
  if(f.type==='paragraphs'){c.value=(v||[]).join('\n\n');c.style.minHeight='200px';size(c.value)}
  return el('div',{class:'f'+(['area','paragraphs'].includes(f.type)?' full':'')},el('label',{class:'l',for:id},el('span',{},f.label+(f.required?' *':'')),count),f.help&&el('span',{class:'note'},f.help),c,err);
}
const bound=(g,k)=>field(schema[g][k],`${g}.${k}`,()=>draft[g]?.[k]??schema[g][k].default,v=>edit(`${g}.${k}`,d=>{(d[g]??={})[k]=v}));
const group=(title,...f)=>el('section',{class:'card'},title&&el('h2',{},title),el('div',{class:'fields'},f));
const all=(g,not=[])=>Object.keys(schema[g]).filter(k=>!not.includes(k)).map(k=>bound(g,k));
function markErrors(scope=document,list=errs){
  scope.querySelectorAll('[data-err]').forEach(n=>{const e=list.find(([p])=>p===n.dataset.err);n.hidden=!e;n.textContent=e?WHY[e[1]]:'';
    scope.querySelector(`[data-path="${n.dataset.err}"]`)?.setAttribute('aria-invalid',!!e)});
}
const page=(title,sub,...rest)=>[el('div',{class:'head'},el('div',{},el('h1',{},title),el('p',{},sub))),...rest];
const reset=g=>sure('Reset to original',()=>{edit('reset'+g,d=>{d[g]=Object.fromEntries(Object.entries(schema[g]).map(([k,f])=>[k,f.default]))});show(section)},'btn');

/* ---------- sections ---------- */
let section='works',find='',coll='',picked=new Set();
const ERR_AT={works:['works'],texts:['intro','about','contact','notice'],look:['theme'],scene:['scene'],gallery:['gallery'],links:['links'],words:['labels','site']};
const SECTIONS={
  works:['Works',drawWorks],
  texts:['Texts & notice',()=>page('Texts & notice','All the main texts of the site.',
    group('Home page',...all('intro')),group('About page',...all('about'),...all('contact')),group('Notice at the top',...all('notice')))],
  look:['Colours & font',drawLook],
  scene:['Cube & motion',()=>{look('/');return page('Cube & motion','Every change shows in the preview right away.',group('Shape',...['threads','lines','circle','spheres','hole','dust'].map(k=>bound('scene',k))),group('Motion',...['speed','drift'].map(k=>bound('scene',k))),reset('scene'))}],
  gallery:['Gallery layout',()=>{look('/works/');return page('Gallery layout','How the works page looks.',group('',...all('gallery')),reset('gallery'))}],
  links:['Links',drawLinks],
  words:['Labels & Google',()=>page('Labels & Google','Menu and button texts, and what Google and social networks show.',group('Google and link previews',...all('site')),group('Menu and hints',...all('labels')),reset('labels'))],
  publish:['Publish',drawPublish],
  history:['History',drawHistory],
  settings:['Settings & backup',drawSettings],
};
function show(name){
  section=name;$('#main').replaceChildren(...[SECTIONS[name][1]()].flat().filter(k=>k&&k!==true));
  drawNav();markErrors();
}
function open(name){picked.clear();show(name);scrollTo(0,0)}
function drawNav(){
  const n=changes().length;
  $('#nav').replaceChildren(...Object.entries(SECTIONS).flatMap(([k,[label]])=>{
    const bad=ERR_AT[k]&&errs.filter(([p])=>ERR_AT[k].includes(p.split('.')[0])).length;
    const b=el('button',{type:'button','aria-current':k===section?'page':null,onclick:()=>open(k)},label,bad?el('span',{class:'dot bad'},String(bad)):k==='publish'&&n?el('span',{class:'dot'},String(n)):null);
    return k==='publish'?[el('hr'),b]:[b]}));
}
function status(){
  const n=changes().length,s=$('#state');s.className='state'+(errs.length?' bad':n?' dirty':'');
  s.textContent=errs.length?`${num(errs.length,'thing')} to fix`:n?`${num(n,'unpublished change')}`:'Everything is published';
  $('#undo').disabled=!past.length;$('#redo').disabled=!future.length;drawNav();
}

/* ---------- works ---------- */
function thumb(slug,cls){
  const box=el('button',{type:'button',class:cls||'im'},'…');
  imageOf(slug).then(i=>box.replaceChildren(i?el('img',{src:i.sm||i.src,alt:'',loading:'lazy',draggable:'false'}):'No image')).catch(()=>box.replaceChildren('No image'));
  return box;
}
function drawWorks(){
  const names=[...new Set(draft.works.map(w=>w.collection).filter(Boolean))],q=find.trim().toLowerCase(),filtered=q||coll;
  const list=draft.works.map((w,i)=>[w,i]).filter(([w])=>(!coll||(coll==='-'?w.hidden:w.collection===coll))&&(!q||[w.title,w.collection,w.year,w.slug].join(' ').toLowerCase().includes(q)));
  const grid=el('div',{class:'grid'}),known=new Set(remote.checked.works.map(w=>w.slug));
  const move=(i,j)=>{if(j<0||j>=draft.works.length||i===j)return;edit('order',d=>{const[w]=d.works.splice(i,1);d.works.splice(j,0,w)});show('works')};
  let from=-1;
  for(const[w,i]of list){
    const im=thumb(w.slug);im.addEventListener('click',()=>editor(i));im.setAttribute('aria-label','Edit '+w.title);
    const bad=errs.some(([p])=>p.startsWith(`works.${i}.`));
    const card=el('article',{class:'w'+(w.hidden?' off':'')+(picked.has(w.slug)?' sel':''),draggable:!filtered&&'true',
      ondragstart:e=>{from=i;card.classList.add('drag');e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',w.title)},ondragend:()=>{from=-1;grid.querySelectorAll('.drag,.over').forEach(x=>x.classList.remove('drag','over'))},
      ondragover:e=>{if(from<0)return;e.preventDefault();card.classList.add('over')},ondragleave:()=>card.classList.remove('over'),ondrop:e=>{if(from<0)return;e.preventDefault();e.stopPropagation();move(from,i)}},
      im,el('div',{class:'tx'},el('div',{class:'t'},w.title||'—'),el('div',{class:'c'},[w.collection,w.year].filter(Boolean).join(' · '))),
      el('div',{class:'ac'},el('button',{type:'button',class:'btn sm',onclick:()=>editor(i)},'Edit'),el('span',{class:'grow'}),
        !filtered&&el('button',{type:'button',class:'ib','aria-label':'Move earlier: '+w.title,disabled:i===0,onclick:()=>move(i,i-1)},'←'),
        !filtered&&el('button',{type:'button',class:'ib','aria-label':'Move later: '+w.title,disabled:i===draft.works.length-1,onclick:()=>move(i,i+1)},'→')),
      el('div',{class:'tags'},el('span',{class:'tag'},String(i+1)),bad?el('span',{class:'tag bad'},'Error'):!known.has(w.slug)?el('span',{class:'tag new'},'New'):pics[w.slug]?el('span',{class:'tag new'},'New image'):null,w.hidden&&el('span',{class:'tag'},'Hidden')),
      el('input',{type:'checkbox',class:'pick',checked:picked.has(w.slug),'aria-label':'Select '+w.title,onchange:e=>{e.target.checked?picked.add(w.slug):picked.delete(w.slug);show('works')}}));
    grid.append(card);
  }
  const files=el('input',{type:'file',accept:'image/jpeg,image/png,image/webp',multiple:true,hidden:true,onchange:e=>{many([...e.target.files]);e.target.value=''}});
  if(!filtered)grid.append(el('button',{type:'button',class:'adder',onclick:()=>editor(-1),ondragover:e=>{if(from<0){e.preventDefault();e.currentTarget.classList.add('over')}},ondragleave:e=>e.currentTarget.classList.remove('over'),ondrop:e=>{if(from<0){e.preventDefault();many([...e.dataTransfer.files])}}},el('b',{},'+'),'Add work',el('br'),el('span',{class:'note'},'or drop images here')));
  const setAll=(key,f,msg)=>{edit(key,f);picked.clear();show('works');toast(msg)};
  const cIn=el('input',{type:'text',class:'ltr',list:'colls','aria-label':'Collection',placeholder:'Collection',maxlength:'40'});
  return page('Works','This order is the order of the gallery and the spheres. Drag a card or use the arrows.',
    el('div',{class:'tools'},el('button',{type:'button',class:'btn primary',onclick:()=>editor(-1)},'Add work'),el('button',{type:'button',class:'btn',onclick:()=>files.click()},'Add several'),files,
      el('input',{type:'search',placeholder:'Search…','aria-label':'Search works',value:find,oninput:e=>{find=e.target.value;show('works');const s=$('#main input[type=search]');s.focus();s.setSelectionRange(find.length,find.length)}}),
      el('select',{'aria-label':'Filter by collection',onchange:e=>{coll=e.target.value;show('works')}},el('option',{value:''},'All collections'),names.map(n=>el('option',{value:n,selected:n===coll},n)),el('option',{value:'-',selected:coll==='-'},'Hidden'))),
    el('p',{class:'err','data-err':'works',hidden:true}),
    picked.size?el('div',{class:'bulk'},el('b',{},String(picked.size)+' selected'),
      el('button',{type:'button',class:'btn sm',onclick:()=>setAll('hide',d=>d.works.forEach(w=>{if(picked.has(w.slug))w.hidden=true}),'Hidden.')},'Hidden'),
      el('button',{type:'button',class:'btn sm',onclick:()=>setAll('unhide',d=>d.works.forEach(w=>{if(picked.has(w.slug))w.hidden=false}),'Now visible on the site.')},'Show'),
      cIn,el('button',{type:'button',class:'btn sm',onclick:()=>setAll('coll',d=>d.works.forEach(w=>{if(picked.has(w.slug))w.collection=cIn.value.trim()}),'Collection changed.')},'Set collection'),
      sure('Delete',()=>setAll('del',d=>{d.works=d.works.filter(w=>!picked.has(w.slug))},'Deleted. ↶ brings them back.'),'btn sm danger'),
      el('button',{type:'button',class:'btn sm',onclick:()=>{picked.clear();show('works')}},'Clear selection')):null,
    grid,list.length?null:filtered&&el('p',{class:'note'},'No work matches.'),el('datalist',{id:'colls'},names.map(n=>el('option',{value:n}))));
}
const slugify=s=>s.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,54).replace(/-+$/,'');
// a new work never takes the address of one that is here, or just left
const free=s=>{s=s||'work';const t=new Set([...draft.works.map(w=>w.slug),...Object.keys(remote.media),...Object.keys(pics)]);let n=2,r=s;while(t.has(r))r=`${s}-${n++}`;return r};
const blank=()=>Object.fromEntries(Object.entries(schema.lists.works.item).map(([k,f])=>[k,clone(f.default)]));
async function many(fs){
  fs=fs.filter(f=>/^image\/(jpeg|png|webp)$/.test(f.type));if(!fs.length)return toast('Choose a JPG, PNG or WEBP.',true);
  const add=[];let lost=0;toast('Preparing the images…');
  for(const f of fs){try{const p=await prepare(f),title=f.name.replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ').trim().slice(0,60)||'Untitled',slug=free(slugify(title));pics[slug]=p;add.push({...blank(),slug,title,year:new Date().getFullYear(),hidden:true})}catch(e){lost++}}
  if(!add.length)return toast('None of the images could be used (at least 400 pixels).',true);
  await savePics();edit('many',d=>d.works.unshift(...add));show('works');
  toast(`${num(add.length,'work')} added, hidden for now. Complete the names, then press Show.`+(lost?` ${num(lost,'image')} could not be used.`:''));
}

const dlg=$('#dlg');
function editor(i){
  const isNew=i<0,w=isNew?{...blank(),year:new Date().getFullYear()}:{...blank(),...clone(draft.works[i])},R=schema.lists.works.item;
  let pic=null,file=null,turn=0,slugTouched=false,dropped=false;
  const before=JSON.stringify(w),rows=el('div'),frame=el('div',{class:'fr'},'No image'),note=el('p',{class:'err',hidden:true});
  const drawPic=async()=>{const im=pic?{src:pic.url}:!isNew?await imageOf(w.slug).catch(()=>null):null;frame.replaceChildren(im?el('img',{src:im.sm||im.src,alt:''}):'No image');turnB.hidden=!pic;backB.hidden=!(pics[w.slug]&&remote.media[w.slug]&&!pic)};
  const take=async(f,t=0)=>{if(!f)return;note.hidden=true;frame.replaceChildren('…');try{pic=await prepare(f,t);file=f;turn=t;
      if(isNew&&!w.title){w.title=f.name.replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ').trim().slice(0,60);w.slug=free(slugify(w.title));form()}}
    catch(e){note.textContent=imgErr(e);note.hidden=false}drawPic()};
  const input=el('input',{type:'file',accept:'image/jpeg,image/png,image/webp',hidden:true,onchange:e=>{take(e.target.files[0]);e.target.value=''}});
  const turnB=el('button',{type:'button',class:'btn sm',onclick:()=>take(file,turn+1)},'Rotate 90°'),backB=el('button',{type:'button',class:'btn sm',onclick:()=>{dropped=true;delete pics[w.slug];savePics();touched();drawPic()}},'Back to the previous image');
  const set=k=>v=>{w[k]=v;if(k==='title'&&isNew&&!slugTouched){w.slug=free(slugify(v));const s=dlg.querySelector('[data-path="w.slug"]');if(s)s.value=w.slug}if(k==='slug')slugTouched=true};
  const f=k=>field(R[k],'w.'+k,()=>w[k],set(k));
  const more=el('div');
  const drawMore=()=>more.replaceChildren(el('p',{class:'l note'},R.more.label+' (up to 3)'),...w.more.map((l,n)=>el('div',{class:'pair',style:'margin:8px 0'},
      Object.assign(el('input',{type:'text',class:'ltr','aria-label':'Link name',placeholder:'OpenSea',maxlength:String(schema.limits.moreLabel),style:'flex:0 1 130px',oninput:e=>l.label=e.target.value}),{value:l.label}),
      Object.assign(el('input',{type:'url',class:'ltr','aria-label':'Link address',placeholder:'https://',oninput:e=>l.url=e.target.value}),{value:l.url}),
      el('button',{type:'button',class:'ib','aria-label':'Remove link',onclick:()=>{w.more.splice(n,1);drawMore()}},'×'))),
    w.more.length<R.more.max?el('button',{type:'button',class:'btn sm',onclick:()=>{w.more.push({label:'',url:''});drawMore()}},'+ Link'):'',el('p',{class:'err','data-err':'w.more',hidden:true}));
  function form(){const slug=f('slug');if(!isNew){slug.querySelector('input').disabled=true;slug.append(el('span',{class:'note'},'A work keeps its address, so links already shared keep working.'))}
    const col=f('collection');col.querySelector('input').setAttribute('list','colls');drawMore();
    const wasOpen=rows.querySelector('details')?.open;
    rows.replaceChildren(el('div',{class:'fields'},f('title'),col,f('year'),f('url'),f('hidden')),
      el('details',{open:wasOpen??!!(w.medium||w.size||w.status||w.description||w.alt||w.more.length)},el('summary',{},'More details'),el('div',{class:'fields'},f('medium'),f('size'),f('status'),slug,f('description'),f('alt')),more))}
  const save=async()=>{
    w.more=w.more.filter(l=>l.label.trim()||l.url.trim());drawMore();
    const at=isNew?0:i,test=clone(draft);if(isNew)test.works.unshift(w);else test.works[i]=w;
    const bad=Content.check(test).errs.filter(([p])=>p.startsWith(`works.${at}.`)).map(([p,y])=>['w.'+p.split('.')[2],y]);
    if(!pic&&(isNew||!hasImage(w.slug)))bad.push(['w.image','image']);
    markErrors(dlg,bad);const im=bad.some(([p])=>p==='w.image');if(im){note.textContent='Choose an image for the work.';note.hidden=false}
    if(bad.length){if(bad.some(([p])=>!['w.title','w.collection','w.year','w.url','w.image'].includes(p)))rows.querySelector('details').open=true;dlg.querySelector('[aria-invalid=true]')?.focus();return}
    if(pic){pics[w.slug]=pic;delete revive[w.slug];await savePics()}
    if(pic||isNew||JSON.stringify(w)!==before)edit('work'+w.slug,d=>{if(isNew)d.works.unshift(w);else d.works[i]=w});
    dlg.close();show('works');toast(isNew?'Work added. Publish to show it on the site.':'Saved.');
  };
  const drop=el('div',{class:'drop',ondragover:e=>{e.preventDefault();drop.classList.add('over')},ondragleave:()=>drop.classList.remove('over'),ondrop:e=>{e.preventDefault();drop.classList.remove('over');take(e.dataTransfer.files[0])}},frame,
    el('div',{},el('p',{class:'note'},'JPG, PNG or WEBP. Sizes for the site are made automatically.'),el('div',{class:'row',style:'margin-top:10px'},el('button',{type:'button',class:'btn',onclick:()=>input.click()},isNew?'Choose image':'Change image'),turnB,backB),input,note));
  form();
  const close=()=>{if((pic||JSON.stringify(w)!==before)&&!closeB.dataset.sure){closeB.dataset.sure=1;closeB.textContent='Not saved. Close anyway?';setTimeout(()=>{delete closeB.dataset.sure;closeB.textContent='Close'},3500);return}dlg.close();if(dropped)show('works')};
  const closeB=el('button',{type:'button',class:'btn',onclick:close},'Close');
  // an error leaves as soon as its field is touched
  dlg.oninput=e=>{const k=e.target.dataset.path,m=k&&dlg.querySelector(`[data-err="${k}"]`);if(m){m.hidden=true;e.target.removeAttribute('aria-invalid')}};
  dlg.oncancel=e=>{e.preventDefault();close()};
  dlg.replaceChildren(el('div',{class:'dg'},el('div',{class:'dg-b'},el('h2',{},isNew?'New work':'Edit work'),drop,rows),
    el('div',{class:'dg-f'},el('button',{type:'button',class:'btn primary',onclick:save},'Save'),closeB,el('span',{class:'grow'}),
      !isNew&&el('a',{class:'btn sm',href:`/work/${w.slug}/`,target:'_blank',rel:'noopener',hidden:!live[w.slug]},'View on site'),
      !isNew&&sure('Delete work',()=>{edit('delete',d=>d.works.splice(i,1));dlg.close();show('works');toast('Deleted. ↶ brings it back.')}))));
  drawPic();dlg.showModal();
}

/* ---------- look, links ---------- */
const PALETTES=[['Sand (current)','#2c2b28','#c9b994','#ddcaa5','#8f846b'],['Night','#1d2430','#b9c4d6','#dde5f0','#8290a6'],['Charcoal','#1b1b1b','#cfcfcf','#efefef','#8c8c8c'],['Forest','#232c27','#b9c7a6','#dbe5cb','#889a7c'],['Clay','#33231f','#dcaf97','#f0d3c2','#a88274'],['Paper (light)','#ddd5c0','#4a453b','#2c2b28','#6e6757']];
function drawLook(){
  return page('Colours & font','If the colours are not readable together, the dashboard will not let you publish.',
    el('div',{class:'pal'},PALETTES.map(([n,...c])=>el('button',{type:'button',style:`background:${c[0]};color:${c[2]}`,onclick:()=>{edit('pal',d=>{d.theme={...d.theme,ground:c[0],line:c[1],text:c[2],dim:c[3]}});show('look')}},n,el('i',{},c.slice(1).map(x=>el('span',{style:`background:${x}`})))))),
    group('Colours',...['ground','line','text','dim'].map(k=>bound('theme',k))),group('Site font',bound('theme','font')),reset('theme'));
}
function drawLinks(){
  const L=schema.lists.links,box=el('div');
  draft.links.forEach((l,i)=>{const mv=j=>{edit('lorder',d=>{const[x]=d.links.splice(i,1);d.links.splice(j,0,x)});show('links')};
    const pic=el('span',{});const draw=k=>pic.replaceChildren(new DOMParser().parseFromString(icons[k].svg.replace('<svg ','<svg xmlns="http://www.w3.org/2000/svg" '),'image/svg+xml').documentElement);draw(icons[l.icon]?l.icon:'website');
    const url=field(L.item.url,`links.${i}.url`,()=>l.url,v=>edit('link'+i,d=>d.links[i].url=v.trim()));url.querySelector('.l').hidden=true;
    box.append(el('div',{class:'line'},pic,el('select',{'aria-label':'Icon',onchange:e=>{edit('icon'+i,d=>d.links[i].icon=e.target.value);draw(e.target.value)}},Object.entries(icons).filter(([k])=>k!=='email').map(([k,v])=>el('option',{value:k,selected:k===l.icon},v.name))),url,
      el('button',{type:'button',class:'ib','aria-label':'Move up',disabled:!i,onclick:()=>mv(i-1)},'↑'),el('button',{type:'button',class:'ib','aria-label':'Move down',disabled:i===draft.links.length-1,onclick:()=>mv(i+1)},'↓'),
      el('button',{type:'button',class:'ib','aria-label':'Delete',onclick:()=>{edit('ldel',d=>d.links.splice(i,1));show('links')}},'×')))});
  return page('Links','The icons at the bottom of the site, in this order. The email comes from Texts and is always last.',box,
    el('button',{type:'button',class:'btn',disabled:draft.links.length>=L.max,onclick:()=>{edit('ladd',d=>d.links.push({icon:'website',url:''}));show('links');$('#main .line:last-of-type input')?.focus()}},'+ New link'));
}

/* ---------- what changed ---------- */
const NAMES={site:'Google',intro:'Home page',about:'About',contact:'Contact',notice:'Notice',labels:'Labels',theme:'Look',scene:'Cube',gallery:'Gallery'};
const short=v=>{v=Array.isArray(v)?v.map(x=>x.url||x).join(' '):v===true?'On':v===false?'Off':String(v??'');return v.length>90?v.slice(0,90)+'…':v||'empty'};
function compare(a,b,pictures=true){
  const out=[],A=new Map(a.works.map(w=>[w.slug,w])),B=new Map(b.works.map(w=>[w.slug,w])),R=schema.lists.works.item;
  for(const w of b.works){const o=A.get(w.slug);
    if(!o){out.push(['add','New work: '+(w.title||w.slug)+(w.hidden?' (hidden)':'')]);continue}
    const d=Object.keys(R).filter(k=>!same(o[k],w[k])).map(k=>R[k].label);if(pictures&&(pics[w.slug]||revive[w.slug]))d.push('Image');
    if(d.length)out.push(['',`“${w.title}”: ${d.join(', ')}`])}
  for(const w of a.works)if(!B.has(w.slug))out.push(['del','Deleted work: '+w.title]);
  const ord=(x,y)=>x.works.map(w=>w.slug).filter(s=>y.has(s)).join();if(ord(a,B)!==ord(b,A))out.push(['','Order of works']);
  if(!same(a.links,b.links))out.push(['','Links at the bottom']);
  for(const g of Object.keys(NAMES))for(const[k,f]of Object.entries(schema[g]))if(!same(a[g][k],b[g][k]))out.push(['',`${NAMES[g]}: ${f.label}`,`${short(a[g][k])}  →  ${short(b[g][k])}`]);
  return out;
}
const changes=()=>compare(remote.checked,checked);
const list=c=>el('ul',{class:'list'},c.map(([k,t,s])=>el('li',{class:k},t,s&&el('small',{},s))));

/* ---------- publish ---------- */
let busy=false,prog=null,warned='';
const STEPS=[['check','Checking the site on phone and desktop'],['save','Saving your changes'],['build','Building and testing the site'],['live','Going live on bymohi.com']];
function drawPublish(){
  const c=changes(),bad=errs.length;
  const name=p=>{const[g,i,k]=p.split('.');return g==='works'&&k?`“${draft.works[i]?.title||'Untitled'}” (${schema.lists.works.item[k]?.label||'Image'})`:g==='works'?'Works':g==='links'?`Link ${+i+1}`:`${NAMES[g]}: ${schema[g]?.[i]?.label||''}`};
  return page('Publish','Nothing changes on the site until you press this button.',
    prog&&el('section',{class:'card'+(prog.fail?' bad':prog.done?' ok':'')},el('h2',{},prog.done?'Published':prog.fail?'Not published':'Publishing'),el('ol',{class:'steps'},STEPS.map(([k,l])=>el('li',{class:prog[k]||''},l))),prog.note&&el('p',{class:'note',style:'margin-top:14px'},prog.note),
      prog.fail&&el('p',{style:'margin-top:8px'},'The current site is untouched.'),prog.retry&&el('button',{type:'button',class:'btn',style:'margin-top:12px',onclick:republish},'Try again'),prog.done&&el('a',{class:'btn',style:'margin-top:12px',href:'/',target:'_blank',rel:'noopener'},'View site')),
    bad?el('section',{class:'card bad'},el('h2',{},'Fix these first'),list(errs.map(([p,y])=>['del',name(p),WHY[y]]))):null,
    c.length?el('section',{class:'card'},el('h2',{},`${num(c.length,'change')} ready to publish`),list(c),el('div',{class:'row'},
        el('button',{type:'button',class:'btn primary',disabled:!!bad||busy,onclick:()=>publish()},busy?'Publishing…':'Publish to site'),
        sure('Discard all',async()=>{draft=clone(remote.checked);pics={};revive={};past.length=future.length=0;await DB.clear();touched();show('publish');toast('All changes discarded.')})))
      :!prog&&el('section',{class:'card'},el('p',{},'There is nothing to publish.')));
}
const redraw=()=>{status();if(section==='publish')show('publish')};
// opens the draft on phone and desktop sizes, out of sight, and looks for anything broken
async function health(){
  const found=[];await gather();
  for(const[size,view]of[['phone','home'],['phone','works'],['desk','home'],['desk','works']]){
    while(document.hidden)await sleep(300);
    const[w,h]=SIZES[size],f=el('iframe',{class:'check',width:w,height:h,title:'Check'});
    const loaded=new Promise(r=>{f.onload=r;setTimeout(r,20000)});f.src=(view==='home'?'/':'/works/')+'?preview=check'+Date.now();document.body.append(f);await loaded;await sleep(500);
    let r;try{r=await Content.inspect(f.contentWindow,view)}catch(e){r=['load']}
    f.remove();for(const x of r)found.push([x,`${view==='home'?'Home page':'Works page'} on ${size==='phone'?'phone':'desktop'}: ${HEALTH[x]}`]);
  }
  return found;
}
const b64=blob=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]);r.onerror=no;r.readAsDataURL(blob)});
async function publish(){
  if(busy||errs.length)return;busy=true;const C=clone(checked),sent={...pics},back={...revive};prog={check:'on'};redraw();let sha;
  try{
    const h=await health(),stop=h.filter(([x])=>BLOCKING.includes(x)),key=JSON.stringify(C)+h.map(x=>x[0]);
    if(stop.length){prog={check:'fail',fail:true,note:stop.map(x=>x[1]).join(' ')};return}
    if(h.length&&warned!==key){warned=key;prog={check:'fail',fail:true,note:h.map(x=>x[1]).join(' ')+' This does not break the site. If you are fine with it, press “Publish to site” again.'};return}
    prog={check:'done',save:'on'};redraw();
    const at=await head();
    if(at!==remote.sha){const now=await versionAt(at);
      if(!same(Content.check(now.content).content,remote.checked)){prog={check:'done',save:'fail',fail:true,note:'Something was published from another device since you opened this page. See it in History. To replace it with this draft, press “Get latest version” in Settings, then publish.'};return}
      remote.media=now.media}
    const base=await gh(`/repos/${repo}/git/commits/${at}`),tree=[{path:'content.json',mode:'100644',type:'blob',content:JSON.stringify(C,null,2)+'\n'}];
    const keep=new Set(C.works.map(w=>w.slug)),file=(name,s)=>tree.push({path:'media/'+name,mode:'100644',type:'blob',sha:s});
    for(const s of keep){
      const want=sent[s]?{name:s+'.jpg',sha:(await post('/git/blobs',{content:await b64(sent[s].blob),encoding:'base64'})).sha}:back[s];
      if(want){file(want.name,want.sha);if(remote.media[s]&&remote.media[s].name!==want.name)file(remote.media[s].name,null)}
    }
    for(const[s,m]of Object.entries(remote.media))if(!keep.has(s))file(m.name,null);
    const msg='Dashboard: '+compare(remote.checked,C).map(x=>x[1]).join(' · ').slice(0,300);
    const t=await post('/git/trees',{base_tree:base.tree.sha,tree}),c=await post('/git/commits',{message:msg,tree:t.sha,parents:[at]});
    await post(`/git/refs/heads/${BRANCH}`,{sha:c.sha,force:false},'PATCH');sha=c.sha;
    remote=await load(sha);for(const s of Object.keys({...sent,...back}))delete live[s];
    // edits made while saving stay in the draft
    pics=Object.fromEntries(Object.entries(pics).filter(([s,p])=>p!==sent[s]));revive=Object.fromEntries(Object.entries(revive).filter(([s,p])=>p!==back[s]));past.length=future.length=0;
    await savePics();store();recheck();prog={check:'done',save:'done',build:'on'};
  }catch(e){prog={...prog,save:'fail',fail:true,note:say(e)}}
  finally{busy=false;redraw()}
  if(sha)follow(sha);
}
async function republish(){
  if(busy)return;busy=true;prog={check:'done',save:'on'};redraw();let sha;
  try{const at=await head(),b=await gh(`/repos/${repo}/git/commits/${at}`),c=await post('/git/commits',{message:'Dashboard: publish again',tree:b.tree.sha,parents:[at]});
    await post(`/git/refs/heads/${BRANCH}`,{sha:c.sha,force:false},'PATCH');sha=c.sha;remote.sha=sha;store();prog={check:'done',save:'done',build:'on'}}
  catch(e){prog={check:'done',save:'fail',fail:true,note:say(e)}}finally{busy=false;redraw()}
  if(sha)follow(sha);
}
// which step stopped a build: the publishing key, or the content
async function reason(run){
  try{const j=await gh(`/repos/${repo}/actions/runs/${run.id}/jobs`),s=j.jobs.flatMap(x=>x.steps||[]).find(x=>x.conclusion==='failure')?.name||'';
    return s.startsWith('Publish')?'key':'build'}catch(e){return 'build'}
}
const FAILS={key:'The publishing key is missing or wrong on GitHub. The repository owner sets it in Settings, under “Set up publishing”.',build:'The final test failed and nothing was published. Review the latest changes, or restore an older version from History.'};
let following=0;
async function follow(sha){
  const me=++following,t0=Date.now(),set=p=>{if(me===following){prog=p;redraw()}},base={check:'done',save:'done'};
  for(;Date.now()-t0<12*60e3&&me===following;await sleep(4000)){
    let run;try{run=(await gh(`/repos/${repo}/actions/runs?head_sha=${sha}&per_page=1`)).workflow_runs[0]}catch(e){if(e.status===403||e.status===404){set({...base,build:'on',note:'This key cannot see the build status. Check the site in 3 to 5 minutes.'});break}continue}
    if(!run||run.status!=='completed')continue;
    if(run.conclusion!=='success'){const why=await reason(run);set({...base,build:why==='key'?'done':'fail',live:why==='key'?'fail':'',fail:true,note:FAILS[why],retry:why==='key'});return}
    break;
  }
  if(me!==following||prog.note)return;
  set({...base,build:'done',live:'on',note:'The site is built. It usually shows within a minute or two.'});
  for(;Date.now()-t0<20*60e3&&me===following;await sleep(6000)){
    try{const v=await(await fetch('/version.json?t='+Date.now(),{cache:'no-store'})).json();if(v.commit===sha){await readSite();set({...base,build:'done',live:'done',done:true});toast('It is live ✓');return}}catch(e){}
  }
  set({...base,build:'done',live:'on',note:'Not visible on the site yet. Refresh the site in a few minutes.'});
}

/* ---------- history, settings ---------- */
const when=d=>new Date(d).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'});
function drawHistory(){
  const ul=el('ul',{class:'list hist'},el('li',{},'Loading…'));
  gh(`/repos/${repo}/commits?path=content.json&sha=${BRANCH}&per_page=30`).then(cs=>ul.replaceChildren(...cs.map((c,i)=>{
    const more=el('div',{style:'flex-basis:100%',hidden:true});
    return el('li',{},el('div',{class:'what'},c.commit.message.split('\n')[0].replace(/^Dashboard: /,''),el('small',{},when(c.commit.author.date)+(i?'':' · current version'))),
      i?el('button',{type:'button',class:'btn sm',onclick:async e=>{if(!more.hidden){more.hidden=true;return}e.target.disabled=true;try{const v=await versionAt(c.sha),d=compare(checked,Content.check(v.content).content,false);more.replaceChildren(el('p',{class:'note',style:'margin-bottom:6px'},'Restoring this version changes:'),d.length?list(d):el('p',{},'It is the same as your draft.'));more.hidden=false}catch(x){toast(say(x),true)}e.target.disabled=false}},'Differences'):null,
      i?el('button',{type:'button',class:'btn sm',onclick:()=>restore(c.sha)},'Restore'):null,more)}))).catch(e=>ul.replaceChildren(el('li',{class:'del'},say(e))));
  return page('History','Every published version, with its images. Restoring puts a version in your draft; publish to make it live.',ul);
}
async function restore(sha){
  try{const v=await versionAt(sha),c=Content.check(v.content).content;pics={};revive={};
    for(const w of c.works)if(v.media[w.slug]&&v.media[w.slug].sha!==remote.media[w.slug]?.sha)revive[w.slug]=v.media[w.slug];
    await savePics();edit('restore'+sha,()=>{});draft=clone(c);touched();open('publish');toast('The older version is in your draft. Look it over and publish.')}
  catch(e){toast(say(e),true)}
}
function drawSettings(){
  const conn=el('div',{},el('p',{class:'note'},'Checking…')),file=el('input',{type:'file',accept:'application/json,.json',hidden:true,onchange:async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;
    try{const r=Content.check(JSON.parse(await f.text()));if(!r.content||!r.content.works.length)throw 0;edit('import',()=>{});draft=r.content;touched();open('publish');toast(errs.length?'The file is open, but a few things need fixing.':'The backup is in your draft.')}catch(x){toast('This backup file is not valid.',true)}}});
  (async()=>{const li=(ok,t)=>el('li',{class:ok?'add':'del'},(ok?'✓ ':'✗ ')+t),out=[];
    try{const r=await gh('/repos/'+repo);out.push(li(r.permissions?.push!==false,'Access to the site content'))}catch(e){out.push(li(false,say(e)))}
    try{const r=(await gh(`/repos/${repo}/actions/runs?branch=${BRANCH}&per_page=1`)).workflow_runs[0];
      if(!r)out.push(li(false,'Nothing has been published yet'));else if(r.status!=='completed')out.push(li(true,'A publish is running right now'));else if(r.conclusion==='success')out.push(li(true,'Automatic publishing works (last time '+when(r.updated_at)+')'));else out.push(li(false,FAILS[await reason(r)]))}
    catch(e){out.push(li(false,'The publishing status is not visible. The access key needs Actions: Read-only.'))}
    conn.replaceChildren(el('ul',{class:'list',style:'margin:0'},out))})();
  return page('Settings & backup','',
    el('section',{class:'card'},el('h2',{},'Connection'),conn),
    el('section',{class:'card'},el('h2',{},'Backup'),el('p',{class:'note',style:'margin-bottom:12px'},'All texts, settings and work details in one file. Images are kept in the history on GitHub.'),el('div',{class:'row'},
      el('button',{type:'button',class:'btn',onclick:()=>{const a=el('a',{href:URL.createObjectURL(new Blob([JSON.stringify(checked,null,2)],{type:'application/json'})),download:`bymohi-${new Date().toISOString().slice(0,10)}.json`});a.click()}},'Download backup'),
      el('button',{type:'button',class:'btn',onclick:()=>file.click()},'Open backup'),file)),
    el('section',{class:'card'},el('h2',{},'Sync'),el('p',{class:'note',style:'margin-bottom:12px'},'If something was published from another device, get the latest version here. Your draft is not touched.'),
      el('button',{type:'button',class:'btn',onclick:async()=>{try{remote=await load(await head());await readSite();touched();show('settings');toast('Got the latest version.')}catch(e){toast(say(e),true)}}},'Get latest version')),
    setup(),
    el('section',{class:'card'},el('h2',{},'Sign out'),el('p',{class:'note',style:'margin-bottom:12px'},'The access key and the draft are removed from this device.'),sure('Sign out of this device',async()=>{LS.del('token');await DB.clear();location.reload()})));
}
// for the owner of the repositories, once: makes the publishing key right here and says where each half goes
function setup(){
  const site=repo.replace(/[^/]+$/,'bymohi-site'),out=el('div');
  const half=(t)=>{const a=el('textarea',{class:'key',readonly:true});a.value=t;return[a,el('button',{type:'button',class:'btn sm',onclick:()=>navigator.clipboard.writeText(t).then(()=>toast('Copied.'),()=>{a.select()})},'Copy')]};
  return el('details',{class:'card'},el('summary',{style:'margin:0'},'Set up publishing (once, repository owner only)'),el('p',{class:'note',style:'margin:12px 0'},'The site is published with a key in two halves. It is made here in your browser and is not sent anywhere.'),
    el('button',{type:'button',class:'btn',onclick:async()=>{try{const k=await sshKey('bymohi-deploy');out.replaceChildren(el('ol',{class:'how',style:'margin-top:16px'},
        el('li',{},'Open ',el('a',{href:`https://github.com/${site}/settings/keys/new`,target:'_blank',rel:'noopener'},'this page'),', type ',el('code',{},'deploy'),' as the Title, paste this into Key, tick ',el('b',{},'Allow write access'),' and press Add key.',...half(k.pub)),
        el('li',{},'Open ',el('a',{href:`https://github.com/${repo}/settings/secrets/actions/new`,target:'_blank',rel:'noopener'},'this page'),', type ',el('code',{},'DEPLOY_KEY'),' as the Name, paste all of this into Secret and press Add secret.',...half(k.priv)),
        el('li',{},'After both: ',el('button',{type:'button',class:'btn sm primary',onclick:()=>{open('publish');republish()}},'Test publish'))))}
      catch(e){out.replaceChildren(el('p',{class:'err',style:'margin-top:10px'},'This browser cannot make keys. Try the latest Chrome, Firefox or Safari.'))}}},'Create key'),out);
}
async function sshKey(note){
  const k=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']),pub=new Uint8Array(await crypto.subtle.exportKey('raw',k.publicKey)),seed=new Uint8Array(await crypto.subtle.exportKey('pkcs8',k.privateKey)).slice(-32);
  const enc=new TextEncoder(),cat=(...a)=>{const o=new Uint8Array(a.reduce((n,x)=>n+x.length,0));let i=0;for(const x of a){o.set(x,i);i+=x.length}return o},u32=n=>new Uint8Array([n>>>24,n>>>16,n>>>8,n]),str=x=>{x=typeof x==='string'?enc.encode(x):x;return cat(u32(x.length),x)},t64=b=>btoa(String.fromCharCode(...b));
  const blob=cat(str('ssh-ed25519'),str(pub)),c=crypto.getRandomValues(new Uint8Array(4));let inner=cat(c,c,str('ssh-ed25519'),str(pub),str(cat(seed,pub)),str(note));
  for(let i=1;inner.length%8;i++)inner=cat(inner,new Uint8Array([i]));
  const all=t64(cat(enc.encode('openssh-key-v1\0'),str('none'),str('none'),str(''),u32(1),str(blob),str(inner)));
  return{pub:`ssh-ed25519 ${t64(blob)} ${note}`,priv:`-----BEGIN OPENSSH PRIVATE KEY-----\n${all.match(/.{1,70}/g).join('\n')}\n-----END OPENSSH PRIVATE KEY-----\n`};
}

/* ---------- start ---------- */
async function load(sha){const v=await versionAt(sha);v.checked=Content.check(v.content).content;return v}
async function readSite(){try{live=readLive(new DOMParser().parseFromString(await(await fetch('/?t='+Date.now(),{cache:'no-store'})).text(),'text/html'))}catch(e){}}
async function start(){
  remote=await load(await head());await readSite();
  const d=await DB.get('draft'),p=await DB.get('pics');
  draft=clone(remote.checked);
  if(d?.content){draft=Content.check(d.content).content||draft;revive=d.revive||{};for(const[k,v]of Object.entries(p||{}))pics[k]={...v,url:URL.createObjectURL(v.blob)}}
  $('#login').hidden=true;$('#app').hidden=false;recheck();if(!good)good=clone(remote.checked);
  status();show('works');fit();preview();
  if(d?.content&&dirty())toast('Your earlier draft is back.');
}
function login(msg){
  const t=el('input',{type:'password',id:'token',class:'ltr',autocomplete:'off',spellcheck:'false',placeholder:'github_pat_…'}),r=Object.assign(el('input',{type:'text',id:'repo',class:'ltr',spellcheck:'false'}),{value:repo}),e=el('p',{class:'err',hidden:!msg},msg||'');
  const go=el('button',{type:'submit',class:'btn primary'},'Sign in');
  $('#app').hidden=true;$('#login').hidden=false;
  $('#login').replaceChildren(el('div',{class:'brand'},'MOHI'),el('form',{class:'card',onsubmit:async ev=>{ev.preventDefault();if(!t.value.trim())return;token=t.value.trim();repo=r.value.trim().replace(/^https:\/\/github\.com\//,'').replace(/\/+$/,'')||repo;go.disabled=true;go.textContent='Checking…';
      try{await start();LS.set('token',token);LS.set('repo',repo)}catch(x){e.textContent=x instanceof Hub?say(x):'The content of this repository could not be read.';e.hidden=false}go.disabled=false;go.textContent='Sign in'}},
      el('h1',{},'Sign in to the dashboard'),el('p',{class:'note',style:'margin:4px 0 16px'},'Only needed the first time. It stays on this device.'),el('div',{class:'f'},el('label',{class:'l',for:'token'},'Access key'),t),e,
      el('details',{},el('summary',{},'I do not have a key'),el('ol',{class:'how note'},el('li',{},'The repository owner opens ',el('a',{href:'https://github.com/settings/personal-access-tokens/new',target:'_blank',rel:'noopener'},'this page'),'.'),el('li',{},'Only select repositories: only ',el('code',{},repo)),el('li',{},'Permissions: ',el('code',{},'Contents: Read and write'),' and ',el('code',{},'Actions: Read-only')),el('li',{},'Generate token, then enter the key here.')),el('div',{class:'f',style:'margin-top:14px'},el('label',{class:'l',for:'repo'},'Repository'),r)),
      el('div',{style:'margin-top:16px'},go)));
}
$('#undo').onclick=()=>step(past,future);$('#redo').onclick=()=>step(future,past);$('#toPublish').onclick=()=>open('publish');
addEventListener('keydown',e=>{if(dlg.open||!(e.ctrlKey||e.metaKey)||$('#app').hidden)return;const k=e.key.toLowerCase();if(k==='z'){e.preventDefault();e.shiftKey?step(future,past):step(past,future)}else if(k==='y'){e.preventDefault();step(future,past)}else if(k==='s')e.preventDefault()});
// leaving in the middle of a save asks first
addEventListener('beforeunload',e=>{if(busy)e.preventDefault()});
if(token){try{await start()}catch(e){login(e instanceof Hub?say(e):'The site content could not be read.')}}else login('');
})();
