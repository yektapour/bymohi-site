/* The rules for content.json and the page blocks, in the browser.
   Twin of content.py and of the blocks in build.py: tests/parity.js keeps the two the same. */
(function(root){
const GROUPS=['site','intro','about','contact','notice','labels','theme','scene','gallery'];
const URL_=/^https:\/\/[^\s/?#@"'<>\\]+\.[^\s"'<>\\]+$/,MAIL=/^[^@\s"'<>]+@[^@\s"'<>]+\.[^@\s"'<>]+$/;
const CTRL=/[\x00-\x08\x0b-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
const len=s=>[...s].length;
let S=null,ICONS=null;
const use=(schema,icons)=>{S=schema;ICONS=icons};
const one=s=>s.replace(CTRL,'').replace(/\s+/g,' ').trim();

function migrate(c){
  c={...c};
  if(c.links&&!Array.isArray(c.links)&&typeof c.links==='object')c.links=['x','instagram','tezcity'].filter(k=>c.links[k]).map(k=>({icon:k,url:c.links[k]}));
  return c;
}
function clean(f,v){
  if(v===undefined||v===null)v=Array.isArray(f.default)?[...f.default]:f.default;
  if(['text','url','email','slug','color','choice','icon','work'].includes(f.type)&&typeof v==='string')return one(v);
  if(f.type==='area'&&typeof v==='string')return v.replace(/\r\n/g,'\n').replace(CTRL,'').trim();
  if(f.type==='paragraphs'&&Array.isArray(v))return v.map(p=>one(String(p))).filter(Boolean);
  if(f.type==='links'&&Array.isArray(v))return v.filter(x=>x&&typeof x==='object').map(x=>({label:String(x.label??'').trim(),url:String(x.url??'').trim()}));
  return v;
}
function bad(f,v){
  const t=f.type;
  if(['text','area','url','email','slug'].includes(t)){
    if(typeof v!=='string')return 'type';
    if(!v)return f.required?'required':null;
    if(len(v)>f.max)return 'long';
    if(t==='url'&&!URL_.test(v))return 'url';
    if(t==='email'&&!MAIL.test(v))return 'email';
    if(t==='slug'&&!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v))return 'slug';
  }else if(t==='paragraphs'){
    if(!Array.isArray(v))return 'type';
    if(!v.length)return f.required?'required':null;
    if(v.length>S.limits.paragraphs||v.reduce((n,p)=>n+len(p),0)>f.max)return 'long';
  }else if(t==='number'){
    if(typeof v!=='number'||!isFinite(v))return 'type';
    if(v<f.min||v>f.max)return 'range';
    if(f.step===1&&v!==Math.trunc(v))return 'type';
  }else if(t==='bool'){if(typeof v!=='boolean')return 'type'}
  else if(t==='color'){if(!/^#[0-9a-fA-F]{6}$/.test(v))return 'color'}
  else if(t==='choice'){if(!Object.hasOwn(f.options,v))return 'choice'}
  else if(t==='icon'){if(!Object.hasOwn(ICONS,v)||v==='email')return 'choice'}
  else if(t==='year'){if(v!==''&&(!Number.isInteger(v)||v<1950||v>2100))return 'range'}
  else if(t==='links'){
    if(!Array.isArray(v)||v.length>f.max)return 'long';
    for(const x of v){if(!x.label||len(x.label)>S.limits.moreLabel)return 'label';if(!URL_.test(x.url)||len(x.url)>400)return 'url'}
  }
  return null;
}
const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
const lum=h=>{const[r,g,b]=rgb(h).map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*r+.7152*g+.0722*b};
const contrast=(a,b)=>{const[x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return(x+.05)/(y+.05)};

function check(raw){
  const errs=[];
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return{content:null,errs:[['','type']]};
  raw=migrate(raw);const out={version:S.version};
  const group=(rules,src,path)=>{
    src=src&&typeof src==='object'&&!Array.isArray(src)?src:{};const g={};
    for(const[k,f]of Object.entries(rules)){g[k]=clean(f,src[k]);const why=bad(f,g[k]);if(why)errs.push([path+'.'+k,why])}
    return g;
  };
  for(const n of GROUPS)out[n]=group(S[n],raw[n],n);
  for(const[n,r]of Object.entries(S.lists)){
    const items=Array.isArray(raw[n])?raw[n]:[];
    if(items.length>r.max)errs.push([n,'long']);
    out[n]=items.map((it,i)=>group(r.item,it,n+'.'+i));
  }
  const slugs=out.works.map(w=>w.slug);
  slugs.forEach((s,i)=>{if(slugs.indexOf(s)<i)errs.push([`works.${i}.slug`,'twice'])});
  const shown=visible(out);
  if(!shown.length)errs.push(['works','empty']);
  if(shown.length>S.limits.visibleWorks)errs.push(['works','many']);
  if(out.site.share&&!shown.some(w=>w.slug===out.site.share))errs.push(['site.share','gone']);
  if(out.notice.on===true&&!out.notice.text)errs.push(['notice.text','required']);
  if(!errs.some(([p])=>p.startsWith('theme.')))
    for(const[k,least]of[['text',S.limits.textContrast],['line',S.limits.lineContrast],['dim',S.limits.dimContrast]])
      if(contrast(out.theme.ground,out.theme[k])<least)errs.push(['theme.'+k,'contrast']);
  return{content:out,errs};
}
const visible=c=>c.works.filter(w=>w.hidden!==true);

/* ---------- the page itself, for the live preview ---------- */
function where(url){
  const host=url.replace(/^https?:\/\/(www\.)?/,'').split('/')[0].toLowerCase(),h=host.split('.')[0];
  return{'objkt.com':'objkt','transient.xyz':'Transient'}[host]||(h?h[0].toUpperCase()+h.slice(1):'');
}
function themeCSS(c){
  const t=c.theme,g=c.gallery,f=S.fonts[t.font],dark=lum(t.ground)<.18;
  return `html{color-scheme:${dark?'dark':'light'}}:root{--ink:${t.ground};--ink-rgb:${rgb(t.ground).join(',')};--sand:${t.line};--paper:${t.text};--dim:${t.dim};--glow:${dark?'#fff3d6':t.line};`+
    `--f-display:${f.display};--f-body:${f.body};--f-mono:${f.mono};--cols:${S.columns[g.columns][0]};--phone-cols:${S.phoneColumns[g.phoneColumns][0]}}`;
}
// writes c into a document that holds the site's page; image(slug) gives {src,sm,w,h}
function fill(d,c,image){
  const el=(tag,at={},...kids)=>{const e=d.createElement(tag);for(const[k,v]of Object.entries(at))if(v!==null&&v!==undefined)e.setAttribute(k,v);e.append(...kids);return e};
  const out={target:'_blank',rel:'noopener'},$=s=>d.querySelector(s),l=c.labels,mail=c.contact.email,name=c.site.name;
  const svg=k=>d.importNode(new DOMParser().parseFromString(ICONS[k].svg.replace('<svg ','<svg xmlns="http://www.w3.org/2000/svg" '),'image/svg+xml').documentElement,true);
  $('#theme').textContent=themeCSS(c);
  if($('#fonts').getAttribute('href')!==S.fonts[c.theme.font].href)$('#fonts').setAttribute('href',S.fonts[c.theme.font].href);
  $('#homeLink').textContent=name;$('#worksLink').textContent=$('#worksLabel').textContent=l.works;$('#aboutLink').textContent=l.about;$('#backLink').textContent=l.back;
  $('.lede').textContent=c.intro.lede;$('#exploreLink').textContent=c.intro.button;
  $('#hint [data-act=threads]').textContent=l.threads;$('#hint [data-act=circle]').textContent=l.circle;
  $('.about-inner').replaceChildren(...c.about.paragraphs.map(p=>el('p',{},p)),...(c.about.coda?[el('p',{class:'coda'},c.about.coda)]:[]),
    ...(mail?[el('p',{class:'contact'},l.contact?l.contact+' · ':'',el('a',{href:'mailto:'+mail},mail))]:[]));
  d.querySelectorAll('.notice').forEach(n=>n.remove());
  if(c.notice.on)$('header').after(c.notice.url?el('a',{class:'notice',href:c.notice.url,...out},c.notice.text):el('div',{class:'notice'},c.notice.text));
  $('.social').replaceChildren(...c.links.map(k=>el('a',{href:k.url,...out,'aria-label':`${name} on ${ICONS[k.icon].name}`},svg(k.icon))),...(mail?[el('a',{href:'mailto:'+mail,'aria-label':'Email '+name},svg('email'))]:[]));
  $('.legal').replaceChildren(...(mail?[el('a',{class:'mail',href:'mailto:'+mail},mail)]:[]),el('span',{class:'copy'},l.copyright.replaceAll('{year}',new Date().getFullYear())));
  const g=c.gallery,sizes=`(max-width:720px) ${S.phoneColumns[g.phoneColumns][1]}vw, ${S.columns[g.columns][1]}px`;
  $('.works').replaceChildren(...visible(c).map(w=>{
    const im=image(w.slug),wh=where(w.url),under=[g.collection?w.collection:'',g.year?w.year:''].filter(Boolean).join(' · ');
    return el('figure',{'data-year':w.year,'data-title':w.title,'data-coll':w.collection,'data-url':w.url,'data-where':wh,'data-medium':w.medium||null,'data-size':w.size||null,'data-status':w.status||null,'data-text':w.description||null,'data-more':w.more.length?JSON.stringify(w.more):null},
      el('img',{src:im.src,srcset:im.sm?`${im.sm} 600w, ${im.src} ${im.w}w`:null,sizes:im.sm?sizes:null,width:im.w,height:im.h,loading:'lazy',decoding:'async',alt:w.alt||`${w.title}, by ${name}`}),
      el('figcaption',{},el('span',{class:'t'},w.title),...(w.url&&g.links?[el('a',{href:w.url,...out},wh+' ↗')]:[]),...(under?[el('span',{class:'c'},under)]:[])));
  }));
  $('#cfg').textContent=JSON.stringify({ground:c.theme.ground,line:c.theme.line,scene:c.scene,hints:{threads:l.threads,circle:l.circle,sphere:l.sphere,box:l.box}});
}

/* ---------- is this page in one piece? run on a loaded copy of the site, on any width ---------- */
async function inspect(win,view,wait=ms=>new Promise(r=>setTimeout(r,ms))){
  const d=win.document,out=[];
  for(let i=0;i<60&&!d.documentElement.dataset.ready&&!d.documentElement.classList.contains('no-scene')&&view==='home';i++)await wait(100);
  const W=d.documentElement.clientWidth,H=d.documentElement.clientHeight,shown=e=>e&&!e.closest('[hidden]')&&e.getClientRects().length>0;
  if(!W||!d.querySelector('#homeLink'))return['load'];
  if(d.documentElement.classList.contains('no-scene')||(view==='home'&&!d.documentElement.dataset.ready))out.push('scene');
  if(d.documentElement.scrollWidth>W+1)out.push('wide');
  const box=s=>{const e=d.querySelector(s);return shown(e)?e.getBoundingClientRect():null};
  const meet=(a,b)=>a&&b&&a.left<b.right-2&&b.left<a.right-2&&a.top<b.bottom-2&&b.top<a.bottom-2;
  if(view==='home'){
    if(d.documentElement.scrollHeight>H+2)out.push('tall');
    const intro=box('.intro'),hint=box('.hint'),foot=box('footer'),hero=box('.hero');
    if(meet(intro,hint)||meet(hint,foot))out.push('overlap');
    if(hero&&intro&&intro.height>hero.height*.5)out.push('intro');
  }
  if(view==='works'){
    const f=[...d.querySelectorAll('#worksView figure')];
    if(!f.length||!f.every(shown))out.push('works');
    if(f.some(e=>{const r=e.getBoundingClientRect();return r.left<-1||r.right>W+1||r.width<60}))out.push('wide');
  }
  return[...new Set(out)];
}
const api={use,check,migrate,visible,contrast,lum,where,themeCSS,fill,inspect,len,get schema(){return S},get icons(){return ICONS}};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.Content=api;
})(typeof window!=='undefined'?window:globalThis);
