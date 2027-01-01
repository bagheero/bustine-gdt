import {riempi} from './riempi.js';
import {risolvi,trovaVersione,perLingua,linguaDi} from './edizioni.js';
import {FORMATI,MARCHE,formato,prodottiPer,cercaOnline} from './catalogo.js';
import {leggiCollezione,testoDi} from './leggi-file.js';
const $=i=>document.getElementById(i), esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const num=n=>Number(n).toLocaleString('it-IT');
const NOMI=Object.fromEntries(FORMATI.map(([n,x,y])=>[x+'x'+y,n]));
const dec=n=>String(n).replace('.',','), mis=(w,h)=>`${dec(Math.min(w,h))} × ${dec(Math.max(w,h))}`;
const mm=f=>mis(...f.split('x').map(Number))+' mm', nomeF=f=>NOMI[f]?'Bustine '+mm(f):'Fuori misura, carte '+mm(f), voceF=f=>mm(f)+', '+(NOMI[f]||'fuori misura');
const carta=(f,ok,alt=44)=>{const [w,h]=f.split('x').map(Number);return `<span class="k${ok?' ok':''}" aria-hidden="true" style="width:${w/125*alt+4}px;height:${h/125*alt+4}px"></span>`};
const chiave=(c,i)=>`${c.w}x${c.h}_${c.nome||''}`.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,80)||'c'+i;

let db=null, io=null, conToken=false, bgg=null, mie={}, uso={}, scelte={}, acq={}, sel=new Set(), pronti=new Set(), giochi=[], ver={}, pref={marca:'PYN',lingua:'italian'}, miei=[];
const LEGGI=['bgg','mie','uso','acquisti','piano','scelte'];
try{const p=+localStorage.getItem('bustine-pacco');if(p>0)$('pacco').value=p}catch{}
const ricorda=(k,v)=>{try{localStorage.setItem(k,v)}catch{}};

/* ---------- salvataggio: una scrittura alla volta ---------- */
let coda=Promise.resolve();
const caricato=()=>pronti.size===LEGGI.length;
const scrivi=fn=>{
  if(!db||!caricato()){avviso('I dati non sono ancora arrivati: riprova tra un attimo.');return Promise.resolve(false)}
  const p=coda.then(async()=>{for(let i=0;;i++){try{await fn();return true}catch(e){if(i<3&&(e.code==='unavailable'||e.code==='resource_exhausted')){await new Promise(r=>setTimeout(r,800*(i+1)));continue}
    avviso(e.code==='quota_exceeded'?'Archivio pieno: elimina qualche acquisto vecchio.':'Modifica non salvata. Controlla la connessione e riprova.');return false}}});
  coda=p; return p;
};
const avviso=t=>{$('avviso').textContent=t||'';$('avviso').hidden=!t};

/* ---------- calcoli ---------- */
const conChiavi=carte=>{const v={};return carte.map((c,i)=>{let k=c.k||chiave(c,i);if(v[k])k+='-'+i;v[k]=1;return {...c,k}})};
// Carte di un'edizione più gli extra posseduti. Le chiavi degli extra contengono il loro ID.
const carteDi=(set,extra)=>conChiavi([...(set?.carte||[]),...extra.flatMap(x=>x.carte.map((c,i)=>({...c,nome:(x.nome||'Extra')+(c.nome&&c.nome!=='Carte'?': '+c.nome:''),k:'x'+x.id+'-'+chiave(c,i)})))]);
// Versione BGG della propria copia: scelta a mano, letta dalla collezione, oppure solo indicativa per la copertina.
function versioneDi(g){
  const s=scelte[g.id];if(s?.ver)return {id:s.ver,come:'scelta'};
  const t=trovaVersione(g.v,g.ed);if(t)return {id:t,come:'bgg'};
  const l=perLingua(g.v,pref.lingua);return l?{id:l,come:'lingua'}:{id:'',come:''};
}
const nomeVer=(g,id)=>ver[id]?.nome||(g.elenco||g.v||[]).find(x=>x[0]===id)?.[1]||'';
const edVer=(g,id)=>{const x=ver[id],nome=nomeVer(g,id);return {id,nome,lingua:x?.lingua||nome,anno:x?.anno||'',editore:x?.editore||''}};
const edDi=g=>{const v=scelte[g.id]?.ver;return v?edVer(g,v):g.ed};
function daBgg(g){
  const v=versioneDi(g),o={id:String(g.id),nome:g.nome,nota:g.nota||'',carte:g.carte||[],bgg:true,agg:!!g.agg,letto:g.letto!==false,v,base:{img:g.img,sq:g.sq},elenco:g.v||[],ed:g.ed,img:ver[v.id]?.img||g.img||'',sq:ver[v.id]?.sq||g.sq||''};
  if(!g.set)return o;
  const s=scelte[o.id],e=risolvi({...g,ed:edDi(g)},s),extra=e.extra.filter(x=>s?.extra?.includes(x.id));
  // Se avevi già imbustato prima di scegliere, si resta sulla prima edizione finché non decidi.
  const provvisoria=e.come==='manca'&&Object.keys(uso[o.id]?.c||{}).length?e.base[0]:null;
  return {...o,e:{...e,set:e.set||provvisoria,provvisoria:!!provvisoria,extraMiei:extra},carte:carteDi(e.set||provvisoria,extra)};
}
function calcola(){
  const base=new Map((bgg?.g||[]).map(g=>[String(g.id),daBgg(g)]));
  for(const [id,m] of Object.entries(mie)){
    if(m.man)base.set(id,{id,nome:m.nome,nota:'',carte:m.carte||[],man:true});
    else if(base.has(id))Object.assign(base.get(id),{carte:m.carte||[],mod:true,nota:'',e:null});
  }
  giochi=[...base.values()].map(g=>{
    g.carte=conChiavi(g.carte).map(c=>{
      const k=c.k,f=formato(c.w,c.h),fatto=uso[g.id]?.c?.[k];const esclusa=!fatto&&!!scelte[g.id]?.no?.includes(k);return {...c,k,f,fatto:!!fatto,esclusa,valida:!!f&&c.n>0&&!esclusa}});
    const v=g.carte.filter(c=>c.valida),da=v.filter(c=>!c.fatto);
    // Niente da imbustare: tutte le parti sono escluse, oppure il gioco è segnato come senza carte.
    g.vuoto=!v.length&&(g.carte.length?g.carte.every(c=>c.esclusa):!!scelte[g.id]?.niente);
    g.stato=g.vuoto?'ok':g.e?.come==='manca'&&!g.e.set?'scegli':!v.length?'no':!da.length?'ok':da.length<v.length?'parte':'da';
    g.serve=somma([g]); return g;
  }).sort((a,b)=>a.nome.localeCompare(b.nome,'it'));
}
const somma=gs=>{const m={};for(const g of gs)for(const c of g.carte)if(c.valida&&!c.fatto)m[c.f]=(m[c.f]||0)+c.n;return m};
const scorte=()=>{const m={};for(const a of Object.values(acq))m[a.f]=(m[a.f]||0)+a.n;for(const u of Object.values(uso))for(const c of Object.values(u.c||{}))if(c.n)m[c.f]=(m[c.f]||0)-c.n;return m};
const bastano=(serve,ho)=>Object.entries(serve).every(([f,n])=>(ho[f]||0)>=n);
const scelti=()=>giochi.filter(g=>sel.has(g.id));
const ordina=k=>k.sort((a,b)=>parseFloat(a)-parseFloat(b)||a.localeCompare(b));
const pacchi=n=>Math.ceil(n/Math.max(1,parseInt($('pacco').value)||100));
const norma=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const doppioni=()=>{const m=new Map(giochi.filter(g=>!g.man).map(g=>[norma(g.nome),g]));return giochi.filter(g=>g.man&&norma(g.nome)&&m.has(norma(g.nome))).map(g=>[g,m.get(norma(g.nome))])};
const plur=(n,a,b)=>num(n)+' '+(n===1?a:b);

/* ---------- riempi il pacchetto ---------- */
let mSel=new Set(), mDa=null;
const mancanti=(g,f)=>g.carte.filter(c=>c.f===f&&c.valida&&!c.fatto);
const quante=(g,f)=>mancanti(g,f).reduce((a,c)=>a+c.n,0);
const simili=(g,f)=>giochi.filter(x=>x.id!==g.id&&quante(x,f)).length;
const intero=(id,min)=>Math.max(min,parseInt($(id).value)||0);
function conto(){
  const f=$('m-f').value,voci=giochi.map(g=>({g,id:g.id,n:quante(g,f)})).filter(v=>v.n).sort((a,b)=>(b.id===mDa)-(a.id===mDa)||b.n-a.n||a.g.nome.localeCompare(b.g.nome,'it'));
  const casa=Math.max(0,scorte()[f]||0),nuove=intero('m-p',0)*intero('m-n',1),presi=voci.filter(v=>mSel.has(v.id)),usate=presi.reduce((a,v)=>a+v.n,0);
  return {f,voci,presi,usate,casa,nuove,posti:casa+nuove,resto:casa+nuove-usate};
}
function apriMisura(f,da){
  mDa=da||null;mSel=new Set(da?[da]:[]);$('m-f').value=f;$('m-n').value=$('pacco').value;
  const serve=da?quante(giochi.find(g=>g.id===da),f):0,casa=Math.max(0,scorte()[f]||0);
  $('m-p').value=serve?Math.ceil(Math.max(0,serve-casa)/intero('m-n',1)):casa?0:1;
  if(location.hash==='#misure')disegna();else location.hash='misure';
}
function disegnaMisure(usate){
  const v=$('m-f').value,h=usate.map(f=>`<option value="${esc(f)}">${esc(voceF(f))}</option>`).join('');
  if($('m-f').innerHTML!==h){$('m-f').innerHTML=h;if(usate.includes(v))$('m-f').value=v}
  const c=conto(),{f}=c,da=mDa&&giochi.find(g=>g.id===mDa);
  for(const id of [...mSel])if(!c.voci.some(x=>x.id===id))mSel.delete(id);
  $('m-da').textContent=!f?'Qui vedrai quali giochi usano le stesse bustine, appena avrai importato la collezione.':da&&c.voci.some(x=>x.id===mDa)?`Parti da ${da.nome}: spunta gli altri giochi da fare con le stesse bustine.`:'Scegli una misura e spunta i giochi da imbustare con lo stesso acquisto.';
  const p=c.posti?Math.min(100,c.usate/c.posti*100):c.usate?100:0,altri=Math.ceil(-c.resto/intero('m-n',1));
  $('m-conto').innerHTML=`<b class="gr ${c.resto<0?'manca':''}">${c.resto<0?c.resto===-1?'Manca 1 bustina':`Mancano ${num(-c.resto)} bustine`:c.usate?(c.resto?c.resto===1?'Avanza 1 bustina':`Avanzano ${num(c.resto)} bustine`:'Nessun avanzo'):plur(c.posti,'bustina disponibile','bustine disponibili')}</b><div class="barra"><i class="${c.resto<0?'troppo':''}" style="width:${p}%"></i></div><span class="dim">${plur(c.presi.length,'gioco','giochi')}, ${num(c.usate)} carte su ${num(c.posti)} bustine (${num(c.casa)} in casa, ${num(c.nuove)} da comprare)</span>${c.resto<0?`<br><button id="m-piu" style="margin-top:10px">Aggiungi ${plur(altri,'pacchetto','pacchetti')}</button>`:''}`;
  if($('m-piu'))$('m-piu').onclick=()=>{$('m-p').value=intero('m-p',0)+altri;disegna()};
  $('m-lista').innerHTML=c.voci.map(x=>{const su=mSel.has(x.id),ci=x.n<=c.resto,altre=ordina(Object.keys(x.g.serve).filter(k=>k!==f));
    return `<div class="c g"><label><input type="checkbox" id="mi-${esc(x.id)}" data-mis="${esc(x.id)}" ${su?'checked':''}><span style="flex:1"><b>${esc(x.g.nome)}</b><br><span class="sm dim">${su?'scelto':ci?'<b style="color:var(--ink)">ci sta</b>':c.resto>0?`ne mancherebbero ${num(x.n-c.resto)}`:'non ci sta'}${altre.length?`, servono anche ${altre.map(k=>num(x.g.serve[k])+' da '+esc(mm(k))).join(', ')}`:''}</span></span><span class="q">${num(x.n)}</span></label></div>`}).join('')||(f?'<p>Nessun gioco da imbustare con questa misura.</p>':'');
  $('m-riempi').disabled=!c.voci.some(x=>!mSel.has(x.id)&&x.n<=c.resto);
  $('m-vuota').hidden=!mSel.size;$('m-piano').hidden=!c.presi.length;$('m-acquisto').hidden=!c.nuove;$('m-imbusta').hidden=!c.presi.length||c.usate>c.casa;
  const fatti=giochi.filter(g=>g.carte.some(k=>k.f===f&&k.fatto)&&!quante(g,f)),dubbi=giochi.filter(g=>g.stato==='scegli'&&g.e.base.some(s=>s.carte.some(k=>formato(k.w,k.h)===f)));
  $('m-altri').innerHTML=`${dubbi.length?`<p style="margin-top:18px"><b>Forse anche:</b> ${dubbi.map(g=>esc(g.nome)).join(', ')}. Prima scegli l’edizione.</p>`:''}${fatti.length?`<p class="dim" style="margin-top:12px">Già imbustati con questa misura: ${fatti.map(g=>esc(g.nome)).join(', ')}.</p>`:''}`;
}

/* ---------- edizioni ---------- */
const nomeSet=(s,base)=>s.nome||(base.length>1?`Edizione ${base.indexOf(s)+1}, senza nome su BGG`:'Edizione unica');
const testoEd=e=>e?[e.nome,e.lingua,e.editore,e.anno].filter(Boolean).join(', '):'';
const copertina=(g,grande)=>{const u=grande?g.img||g.sq:g.sq||g.img;return `<span class="cop" aria-hidden="true">${u?`<img src="${esc(u)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`:esc((g.nome.match(/[\p{L}\p{N}]/u)||['?'])[0].toUpperCase())}</span>`};
async function caricaVersioni(coppie){ // dettagli delle versioni: pochi per volta, poi restano nel database
  const salta=[];let m,da=coppie.filter(([,v])=>v&&!ver[v]?.sq);
  if(!da.length)return false;
  do{m=await api('POST','/api/bgg/versioni',{coppie:da,salta});salta.push(...m.falliti);if(m.mancano&&!m.bloccato)await pausa(attesaTurno(m))}while(m.mancano&&!m.bloccato);
  await db.ricarica();return true;
}
function scegliEdizione(g){
  const e=g.e||{base:[],extra:[],extraMiei:[]},carte=s=>s.carte.map(c=>`${num(c.n)} da ${mis(c.w,c.h)} mm${c.nome&&c.nome!=='Carte'?' ('+c.nome+')':''}`).join('; ');
  const voce=(s,tipo,nome,su)=>`<label class="c g"><input type="${tipo}" name="${nome}" value="${esc(s.id)}" ${su?'checked':''}><div><b>${esc(tipo==='radio'?nomeSet(s,e.base):s.nome||'Extra senza nome')}</b>${s.note?`<br><span class="sm">${esc(s.note)}</span>`:''}<br><span class="sm dim">${esc(carte(s))}</span></div></label>`;
  const mia=g.v?.come==='lingua'?'':g.v?.id||'',pl=pref.lingua||'italian',el=[...(g.elenco||[])].sort((a,b)=>linguaDi(b[1]).includes(pl)-linguaDi(a[1]).includes(pl)||a[1].localeCompare(b[1]));
  if(mia&&!el.some(x=>x[0]===mia))el.unshift([mia,nomeVer(g,mia)||'Edizione della tua copia']);
  finestra(`<h2>Edizione di ${esc(g.nome)}</h2>${testoEd(g.ed)?`<p class="dim">Nella tua collezione BGG: ${esc(testoEd(g.ed))}.</p>`:''}
    ${el.length?`<div class="row" style="flex-wrap:nowrap"><span id="d-cop" style="width:84px;height:84px;flex:none"></span><label style="flex:1">La tua edizione<select id="d-ver"><option value="">Non la indico</option>${el.map(([i,n])=>`<option value="${esc(i)}" ${i===mia?'selected':''}>${esc(n)}</option>`).join('')}</select></label></div>`:g.man?'':'<p class="dim">L’elenco delle edizioni non è ancora arrivato da BGG.</p>'}
    ${e.base.length>1?`<h3>Carte nella scatola</h3><p id="d-auto" class="sm dim">BGG non collega le carte alle edizioni: controlla il numero e la misura.</p><div>${e.base.map(s=>voce(s,'radio','d-set',e.set===s&&!e.provvisoria)).join('')}</div>`:''}${e.extra.length?`<h3>Extra che possiedi</h3><div>${e.extra.map(s=>voce(s,'checkbox','d-extra',e.extraMiei.includes(s))).join('')}</div>`:''}
    <p id="d-err" class="bad" role="alert"></p><div class="row"><button class="p" id="d-ok">Salva</button><button id="d-mano">Inserisco io le carte</button><button class="l" data-x>Annulla</button></div>`);
  const radio=()=>$('dlg').querySelector('[name=d-set]:checked');let aMano=e.come==='scelta';
  $('dlg').querySelectorAll('[name=d-set]').forEach(x=>x.onchange=()=>aMano=true);
  const vedi=()=>{const v=$('d-ver').value,x=ver[v];$('d-cop').innerHTML=copertina({nome:g.nome,img:x?.img||g.base?.img,sq:x?.sq||g.base?.sq},true);$('d-cop').firstElementChild.style.cssText='width:84px;height:84px'};
  if($('d-ver')){vedi();$('d-ver').onchange=async()=>{const v=$('d-ver').value;vedi();if(!v)return;
    try{await caricaVersioni([[g.id,v]])}catch{}
    if(!$('dlg').open||$('d-ver')?.value!==v)return;vedi();
    if(e.base.length>1&&!aMano){const a=risolvi({set:[...e.base,...e.extra],nome:g.nome,ed:edVer(g,v)}),t=a.come==='auto';
      $('dlg').querySelectorAll('[name=d-set]').forEach(x=>x.checked=t&&x.value===a.set.id);$('d-auto').textContent=t?'Carte abbinate in automatico a questa edizione: controlla.':'Non riesco ad abbinare le carte a questa edizione: scegli tu, in base a numero e misura.'}}}
  $('d-mano').onclick=()=>{$('dlg').close();modifica(g)};
  $('d-ok').onclick=()=>{
    const r=radio(),v=$('d-ver')?$('d-ver').value:scelte[g.id]?.ver||'',extra=[...$('dlg').querySelectorAll('[name=d-extra]:checked')].map(x=>x.value);
    if(e.base.length>1&&!r&&!v)return $('d-err').textContent='Scegli un’edizione o un gruppo di carte.';
    const set=r?e.base.find(s=>s.id===r.value):e.base.length>1?null:e.set,nuove=new Map(carteDi(set,e.extra.filter(x=>extra.includes(x.id))).map(c=>[c.k,c]));
    const u=copiaUso(g.id),perse=!g.e||(e.base.length>1&&!set)?[]:Object.entries(u.c).filter(([k,c])=>{const n=nuove.get(k);return !n||n.n!==c.q||formato(n.w,n.h)!==c.f}),rese=perse.reduce((a,[,c])=>a+(c.n||0),0);
    const salva=async()=>{
      $('dlg').close();const primaS=scelte[g.id]&&structuredClone(scelte[g.id]),primaU=copiaUso(g.id);
      if(!await scrivi(()=>db.doc('scelte/'+g.id).set({...(primaS||{}),set:r?r.value:'',extra,ver:v,t:Date.now()})))return;
      if(perse.length){for(const [k] of perse)delete u.c[k];if(!await salvaUso(g.id,u))return}
      toast(`Edizione salvata.${rese?` ${plur(rese,'bustina torna','bustine tornano')} nelle scorte.`:''}`,async()=>{await scrivi(()=>primaS?db.doc('scelte/'+g.id).set(primaS):db.doc('scelte/'+g.id).delete());if(perse.length)await salvaUso(g.id,primaU)});
    };
    if(!perse.length)return salva();
    $('dlg').close();finestra(`<h2>Carte già imbustate</h2><p>${plur(perse.length,'tipo di carte segnato come imbustato non c’è','tipi di carte segnati come imbustati non ci sono')} o ha un numero diverso nella nuova scelta. Il segno viene tolto${rese?` e ${plur(rese,'bustina torna','bustine tornano')} nelle scorte`:''}.</p><div class="row"><button class="p" id="d-si">Continua</button><button class="l" data-x>Annulla</button></div>`);
    $('d-si').onclick=salva;
  };
}

/* ---------- finestra del gioco, riducibile a icona ---------- */
let aperto=null, ridotti=[], schede={}, simDa=null;
const calmo=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;
const postiDock=()=>Math.max(1,Math.min(8,Math.floor((innerWidth-32)/(innerWidth<=700?92:228))));
const ricordaDock=()=>{try{sessionStorage.setItem('bustine-finestre',JSON.stringify({aperto,ridotti,schede}))}catch{}};
try{const x=JSON.parse(sessionStorage.getItem('bustine-finestre'));if(x){ridotti=[...new Set([...(x.ridotti||[]),x.aperto].filter(Boolean))];schede=x.schede||{}}}catch{}
function disegnaDock(){
  ridotti=ridotti.filter(id=>giochi.some(g=>g.id===id));const fuori=ridotti.splice(0,Math.max(0,ridotti.length-postiDock()));
  metti('dock',ridotti.map(id=>{const g=giochi.find(x=>x.id===id);return `<div id="ico-${esc(id)}"><button class="ri" data-riapri="${esc(id)}" aria-label="Riapri ${esc(g.nome)}" title="${esc(g.nome)}">${copertina(g)}<span>${esc(g.nome)}</span></button><button class="ch" data-chiudi="${esc(id)}" aria-label="Chiudi ${esc(g.nome)}">✕</button></div>`}).join(''));
  return fuori;
}
const verso=(da,a)=>`translate(${a.left+a.width/2-da.left-da.width/2}px,${a.top+a.height/2-da.top-da.height/2}px) scale(${Math.max(.05,a.width/da.width)},${Math.max(.05,a.height/da.height)})`;
function apriGioco(id,tab){
  const ico=$('ico-'+id)?.getBoundingClientRect();
  if(aperto&&aperto!==id)ridotti.push(aperto);
  ridotti=ridotti.filter(x=>x!==id);aperto=id;if(tab)schede[id]=tab;
  disegnaGioco();disegnaDock();ricordaDock();if(!$('gioco').open)$('gioco').showModal();$('g-corpo').scrollTop=0;
  if(ico&&!calmo())$('gioco').animate([{transform:verso($('gioco').getBoundingClientRect(),ico),opacity:.3},{transform:'none',opacity:1}],{duration:280,easing:'cubic-bezier(.2,.8,.3,1)'});
}
function chiudiGioco(){aperto=null;ricordaDock();$('gioco').close()}
async function riduci(){
  const id=aperto,d=$('gioco');if(!id)return;
  aperto=null;ridotti=ridotti.filter(x=>x!==id).concat(id);const fuori=disegnaDock(),ico=$('ico-'+id);ricordaDock();
  if(ico&&!calmo()){ico.style.opacity=0;await d.animate([{transform:'none',opacity:1},{transform:verso(d.getBoundingClientRect(),ico.getBoundingClientRect()),opacity:.35}],{duration:380,easing:'cubic-bezier(.5,0,.3,1)'}).finished.catch(()=>{});ico.style.opacity=''}
  if(!aperto)d.close();
  if(ico&&!calmo())ico.animate([{transform:'scale(1)'},{transform:'scale(1.22)',borderColor:'var(--mandarino)'},{transform:'scale(.95)'},{transform:'scale(1)'}],{duration:520});
  if(fuori.length)toast(`Chiuso ${fuori.map(x=>giochi.find(g=>g.id===x)?.nome).join(', ')} per fare posto.`);
}
$('gioco').addEventListener('cancel',e=>{e.preventDefault();riduci()});
$('gioco').addEventListener('click',e=>{if(e.target===$('gioco'))riduci()}); // tocco fuori: riduce, non perde niente
$('dock').onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.riapri)apriGioco(b.dataset.riapri);else{ridotti=ridotti.filter(x=>x!==b.dataset.chiudi);disegnaDock();ricordaDock()}};
addEventListener('resize',()=>{if(caricato())disegnaDock()});

const descrivi=(c,i)=>c.nome&&c.nome!=='Carte'?c.nome:'Carte'+(i?' '+(i+1):'');
function disegnaGioco(){
  const g=aperto&&giochi.find(x=>x.id===aperto);if(!g){if($('gioco').open)chiudiGioco();return}
  const e=g.e,ho=scorte(),i=Math.max(0,g.carte.findIndex(c=>c.k===schede[g.id])),c=g.carte[i],da=g.carte.filter(x=>x.valida&&!x.fatto);
  const nv=nomeVer(g,g.v?.id),come={scelta:'scelta da te',bgg:'dalla tua collezione BGG',lingua:'copertina indicativa: conferma la tua edizione'}[g.v?.come]||'';
  const senzaFoto=g.v?.id&&ver[g.v.id]&&!ver[g.v.id].sq?'BGG non ha la foto di questa edizione: vedi quella del gioco':'';
  const ed=g.man?'Inserito a mano':g.mod?'Carte corrette da te':'';
  const sets=e&&e.base.length>1?(e.set?`Carte: ${nomeSet(e.set,e.base)}${{auto:', abbinate in automatico: controlla',manca:', da confermare',uguali:', uguali in tutte le edizioni'}[e.come]||''}`:'Più edizioni con carte diverse: scegli la tua'):'';
  let corpo;
  if(!c&&g.vuoto)corpo='<p>Hai segnato che questo gioco non ha niente da imbustare: conta tra quelli a posto.</p><div class="row"><button data-az="niente">Togli il segno</button></div>';
  else if(!c)corpo=`<p>${g.stato==='scegli'?`BGG ha ${plur(e.base.length,'gruppo','gruppi')} di carte per questo gioco. Scegli quello della tua edizione e vedrai le bustine giuste.`:!g.letto?(inCorso?'Sto leggendo le carte da BGG: compaiono qui tra poco.':'Carte non ancora lette da BGG: ricarica la pagina per riprovare.'):'BGG non ha le misure delle carte di questo gioco. Puoi inserirle tu.'}</p><div class="row">${g.stato==='scegli'?'<button class="p" data-az="ed">Scegli edizione</button>':'<button class="p" data-az="mod">Inserisci le carte</button>'}<button data-az="niente">Niente da imbustare</button></div>`;
  else if(c.esclusa)corpo=`<dl><div><dt>Non si imbusta</dt><dd>${c.n?num(c.n)+' da ':''}${c.w&&c.h?mis(c.w,c.h)+' mm':'misura non indicata'}</dd></div></dl><p>Queste parti non entrano nei conteggi, nel piano e nelle misure.</p>${c.nota?`<p class="sm">${esc(c.nota)}</p>`:''}<div class="row"><button data-az="escludi">Rimettile tra quelle da imbustare</button></div>`;
  else if(!c.valida)corpo='<p>Su BGG manca la misura o la quantità di queste carte.</p><div class="row"><button class="p" data-az="mod">Correggi le carte</button><button data-az="escludi">Non le imbusto</button></div>';
  else{
    const [bw,bh]=c.f.split('x').map(Number),a=Math.min(c.w,c.h),b=Math.max(c.w,c.h),z=134/Math.max(bh,b),s=simili(g,c.f),inCasa=Math.max(0,ho[c.f]||0),manca=c.fatto?0:Math.max(0,c.n-inCasa),pr=prodottiPer(c.w,c.h,miei,pref.marca);
    corpo=`<div class="mis"><figure aria-hidden="true"><div class="bu" style="width:${Math.max(bw,a)*z+10}px;height:${Math.max(bh,b)*z+12}px"><i style="width:${a*z}px;height:${b*z}px"></i></div></figure>
      <dl><div><dt>Bustina da comprare</dt><dd>${NOMI[c.f]?`${mis(bw,bh)} mm <small>${esc(NOMI[c.f])}</small>`:'Nessuna misura comune'}</dd></div><div><dt>Carta</dt><dd style="font-weight:500">${mis(c.w,c.h)} mm</dd></div><div><dt>Servono</dt><dd>${num(c.n)} <small>${c.fatto?'già imbustate':manca?`ne hai ${num(inCasa)}, ne mancano ${num(manca)}`:`ne hai ${num(inCasa)}: bastano`}</small></dd></div></dl></div>
      ${NOMI[c.f]&&(a>bw||b>bh)?`<p class="sm dim">La carta supera di ${dec(+Math.max(a-bw,b-bh).toFixed(1))} mm la misura scritta sulla bustina. La bustina reale è un po' più grande, quindi di norma entra, ma giusta giusta: prova con una prima di farle tutte.</p>`:''}${c.nota?`<p class="sm">${esc(c.nota)}</p>`:''}
      <div class="row">${c.fatto?'<button data-az="togli">Togli il segno di imbustato</button>':`<button class="a" data-az="im">Imbusta ${num(c.n)}</button><button data-az="gia">Erano già imbustate</button><button data-az="escludi">Non le imbusto</button>`}</div>
      ${s?`<button data-az="simili">${s===1?'Un altro gioco usa':`Altri ${num(s)} giochi usano`} questa bustina</button>`:''}
      <div><h3>Dove comprarle</h3>${pr.map(x=>{const n=x.pezzi?Math.ceil(manca/x.pezzi):0;return `<div class="pz ${x.marca===pref.marca?'pref':''}"><div><b>${esc(x.marca)}</b> ${mis(x.w,x.h)}${x.nome?`<br><span class="sm dim">${esc(x.nome)}</span>`:''}<br><span class="sm dim">${[x.pezzi?'pacchetto da '+x.pezzi:'',n?plur(n,'pacchetto','pacchetti'):'',x.r?`reale ${mis(...x.r)}`:'',x.giusta?'giusta giusta':''].filter(Boolean).join(', ')}</span></div><a href="${esc(x.url||cercaOnline(x))}" target="_blank" rel="noopener noreferrer">${x.url?'Vedi':'Cerca'}</a>${x.mio?`<button data-az="viab" data-b="${esc(x.id)}" aria-label="Elimina ${esc(x.marca)}">✕</button>`:`<button data-az="compra" data-m="${esc(x.marca)}" data-p="${x.pezzi||100}">Comprate</button>`}</div>`}).join('')||'<p class="dim" style="margin-top:8px">Nessuna bustina in catalogo per questa misura.</p>'}<button class="l" data-az="nuovab">Aggiungi un'altra marca o negozio</button></div>`;
  }
  metti('gioco',`<div id="g-testa">${copertina(g,true)}<h2 id="g-t">${esc(g.nome)}</h2><div class="fin"><button data-az="riduci" aria-label="Riduci a icona" title="Riduci a icona">–</button><button data-az="chiudi" aria-label="Chiudi" title="Chiudi">✕</button></div>
    <div class="ed"><div>${ed?`<b>${ed}</b><br>`:''}${g.man?'':`<b>${esc(nv||'Edizione non indicata')}</b>${ver[g.v?.id]?.anno?' ('+ver[g.v.id].anno+')':''}${come?`<br><span class="${g.v.come==='lingua'?'av':''}">${senzaFoto&&g.v.come==='lingua'?'edizione indicativa: conferma la tua':come}</span>`:''}${senzaFoto?`<br>${senzaFoto}`:''}`}${sets?`<br><span class="${e.come==='uguali'||e.come==='scelta'?'':'av'}">${esc(sets)}</span>`:''}${e?.extra.length?`<br>${num(e.extraMiei.length)} extra su ${num(e.extra.length)}`:''}</div>${g.man?'':'<button data-az="ed">Cambia edizione</button>'}</div></div>
    ${g.carte.length?`<div id="g-tab" role="tablist" aria-label="Tipi di carte">${g.carte.map((x,n)=>`<button role="tab" id="t-${esc(x.k)}" aria-selected="${n===i}" tabindex="${n===i?0:-1}" aria-controls="g-corpo" data-tab="${esc(x.k)}">${x.fatto?'✓ ':''}${x.esclusa?`<s>${esc(descrivi(x,n))}</s>`:esc(descrivi(x,n))}<small>${x.esclusa?'non si imbusta':x.f?mis(...(NOMI[x.f]?x.f.split('x').map(Number):[x.w,x.h])):'?'}</small></button>`).join('')}</div>`:''}
    <div id="g-corpo" ${g.carte.length?'role="tabpanel"':''} tabindex="-1">${g.nota?`<p class="sm manca">${esc(g.nota)}</p>`:''}${corpo}</div>
    <div id="g-piede">${da.length?`<button data-az="piano" aria-pressed="${sel.has(g.id)}">${sel.has(g.id)?'✓ Nel piano':'Metti nel piano'}</button>`:''}${da.length>1?'<button data-az="tutto">Imbusta tutto</button>':''}${g.carte.length?'<button class="l" data-az="mod">Correggi le carte</button>':''}${g.agg?'<button class="l" data-az="via">Togli dalla lista</button>':''}${g.man?'<button data-az="collega">Collega a BGG</button>':`<a style="color:var(--act);padding:10px 8px" href="https://boardgamegeek.com/boardgame/${esc(g.id)}" target="_blank" rel="noopener noreferrer">Scheda BGG</a>`}</div>`);
}
$('gioco').addEventListener('keydown',e=>{if(e.target.role!=='tab'&&e.target.getAttribute('role')!=='tab')return;const d={ArrowRight:1,ArrowLeft:-1}[e.key];if(!d)return;const t=[...$('g-tab').children],n=t[(t.indexOf(e.target)+d+t.length)%t.length];n.click();$(n.id)?.focus()});
$('gioco').addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;const g=giochi.find(x=>x.id===aperto);if(!g)return;const c=g.carte.find(x=>x.k===schede[g.id])||g.carte[0];
  if(b.dataset.tab){schede[g.id]=b.dataset.tab;ricordaDock();disegnaGioco();$('g-corpo').scrollTop=0;$('t-'+b.dataset.tab)?.scrollIntoView({block:'nearest',inline:'nearest'});return}
  ({chiudi:chiudiGioco,riduci,via:()=>togliGioco(g),collega:()=>cercaGioco(g),ed:()=>scegliEdizione(g),mod:()=>modifica(g),im:()=>imbusta(g,[c],false),gia:()=>imbusta(g,[c],true),togli:()=>togli(g,c.k),escludi:()=>escludi(g,c),niente:()=>segnaScelta(g,{niente:!scelte[g.id]?.niente},scelte[g.id]?.niente?'Segno tolto.':`${g.nome}: niente da imbustare.`),
    tutto:()=>imbusta(g,g.carte.filter(x=>x.valida&&!x.fatto),false),piano:()=>{sel.has(g.id)?sel.delete(g.id):sel.add(g.id);selDopo()},simili:()=>cercaSimili(g,c.f),
    compra:()=>compra(c.f,b.dataset.m,+b.dataset.p),nuovab:()=>nuovaBustina(c),viab:()=>{const v=miei.find(x=>x.id===b.dataset.b),{id,...x}=v;scrivi(()=>db.doc('bustine/'+id).delete()).then(k=>k&&toast(`${v.marca} tolta.`,()=>scrivi(()=>db.doc('bustine/'+id).set(x))))}})[b.dataset.az]?.();
});
async function segnaScelta(g,cambi,testo){
  const prima=scelte[g.id]&&structuredClone(scelte[g.id]);
  if(await scrivi(()=>db.doc('scelte/'+g.id).set({...(prima||{}),...cambi,t:Date.now()})))toast(testo,()=>scrivi(()=>prima?db.doc('scelte/'+g.id).set(prima):db.doc('scelte/'+g.id).delete()));
}
function escludi(g,c){ // tipo di carte che non si imbusta, per esempio plance o tabelloni
  const no=new Set(scelte[g.id]?.no||[]),via=no.has(c.k);via?no.delete(c.k):no.add(c.k);
  return segnaScelta(g,{no:[...no]},via?'Di nuovo tra quelle da imbustare.':`${g.nome}: parti escluse dai conteggi.`);
}
async function cercaSimili(g,f){
  await riduci();simDa=g.id;$('cerca').value=$('filtro').value='';$('misura').value=f;
  if(vista!=='giochi')location.hash='giochi';else disegna();
  scrollTo({top:0,behavior:calmo()?'auto':'smooth'});
}
function compra(f,marca,pezzi){
  finestra(`<h2>${esc(nomeF(f))}</h2><div class="f"><label>Pacchetti<input id="d-p" type="number" inputmode="numeric" min="1" value="1"></label><label>Bustine per pacchetto<input id="d-n" type="number" inputmode="numeric" min="1" value="${pezzi}"></label></div><label>Marca o nota<input id="d-t" maxlength="80" value="${esc(marca)}"></label><div class="row"><button class="p" id="d-ok">Aggiungi alle scorte</button><button class="l" data-x>Annulla</button></div>`);
  $('d-ok').onclick=async()=>{const n=parseInt($('d-p').value)*parseInt($('d-n').value),nota=$('d-t').value.trim();if(!(n>0))return;$('dlg').close();const r=db.collection('acquisti').doc();
    if(await scrivi(()=>r.set({f,n,t:Date.now(),nota})))toast(`Aggiunte ${num(n)} bustine ${mm(f)}.`,()=>scrivi(()=>r.delete()))};
}
function nuovaBustina(c){
  finestra(`<h2>Aggiungi una bustina</h2><p class="dim">Per carte ${mis(c.w,c.h)} mm. Comparirà in tutti i giochi con carte compatibili.</p><label>Marca<input id="d-m" maxlength="40"></label><div class="f"><label>Larghezza mm<input id="d-w" type="number" step="0.1" inputmode="decimal" min="1" value="${Math.min(c.w,c.h)}"></label><label>Altezza mm<input id="d-h" type="number" step="0.1" inputmode="decimal" min="1" value="${Math.max(c.w,c.h)}"></label><label>Per pacchetto<input id="d-n" type="number" inputmode="numeric" min="1" value="100"></label></div><label>Link al negozio<input id="d-u" type="url" inputmode="url" placeholder="https://"></label><p id="d-err" class="bad" role="alert"></p><div class="row"><button class="p" id="d-ok">Aggiungi</button><button class="l" data-x>Annulla</button></div>`);
  $('d-ok').onclick=async()=>{const marca=$('d-m').value.trim(),w=parseFloat($('d-w').value),h=parseFloat($('d-h').value),pezzi=parseInt($('d-n').value)||0,url=$('d-u').value.trim();
    if(!marca||!(w>0&&h>0))return $('d-err').textContent='Servono marca, larghezza e altezza.';
    if(url&&!/^https:\/\/\S+$/.test(url))return $('d-err').textContent='Il link deve cominciare con https://';
    const x={marca,w,h,pezzi,url};if(!prodottiPer(c.w,c.h,[x]).some(y=>y.mio))return $('d-err').textContent='Questa misura non va bene per le carte che stai guardando.';
    $('dlg').close();const r=db.collection('bustine').doc();if(await scrivi(()=>r.set(x)))toast(`${marca} aggiunta.`,()=>scrivi(()=>r.delete()))};
}

/* ---------- disegno ---------- */
const visti={};
const metti=(id,h)=>{if(visti[id]!==h||!$(id).firstChild){visti[id]=h;$(id).innerHTML=h}};
let modoVista='blocchi';try{modoVista=localStorage.getItem('bustine-vista')||'blocchi'}catch{}
const schedine=new Map(); // un nodo per gioco: si ridisegna solo quello che cambia
function filtrati(){
  const q=$('cerca').value.trim().toLowerCase(),s=$('filtro').value,f=$('misura').value,ho=scorte();
  return giochi.filter(g=>(!q||g.nome.toLowerCase().includes(q))&&(!f||g.carte.some(c=>c.f===f&&!c.esclusa))&&(!s||(s==='escluse'?g.vuoto||g.carte.some(c=>c.esclusa):s==='da'?g.stato==='da'||g.stato==='parte':s==='scegli'?g.stato==='scegli'||g.e?.provvisoria:s==='ora'?(g.stato==='da'||g.stato==='parte')&&bastano(g.serve,ho):g.stato===s)));
}
function disegna(){
  if(!caricato())return;
  calcola();
  const attivo=document.activeElement?.id, ho=scorte(), tutto=somma(giochi);
  const con=giochi.filter(g=>g.stato!=='no'),ok=con.filter(g=>g.stato==='ok').length,tot=Object.values(ho).reduce((a,b)=>a+Math.max(0,b),0);
  $('avanzamento').firstElementChild.style.width=(con.length?ok/con.length*100:0)+'%';$('avanzamento').hidden=!con.length;
  $('riassunto').textContent=giochi.length?`${plur(ok,'gioco imbustato','giochi imbustati')} su ${num(con.length)}. In casa hai ${plur(tot,'bustina','bustine')}.`:'Collega la collezione BGG o aggiungi un gioco per cominciare.';
  // menu delle misure
  const usate=ordina([...new Set(giochi.flatMap(g=>g.carte.filter(c=>c.valida).map(c=>c.f)))]);
  const vm=$('misura').value;$('misura').innerHTML='<option value="">Tutte le bustine</option>'+usate.map(f=>`<option value="${esc(f)}">${esc(voceF(f))}</option>`).join('');$('misura').value=usate.includes(vm)?vm:'';
  const tutte=[...usate,...ordina([...new Set([...Object.keys(NOMI),...Object.keys(ho)])].filter(f=>!usate.includes(f)))],va=$('a-f').value;
  const h=tutte.map(f=>`<option value="${esc(f)}">${esc(voceF(f))}</option>`).join('');if($('a-f').innerHTML!==h){$('a-f').innerHTML=h;if(tutte.includes(va))$('a-f').value=va}
  // doppioni: stesso nome, uno a mano e uno da BGG
  $('doppioni').innerHTML=doppioni().map(([a,b])=>`<div class="nota" style="margin-bottom:12px"><div><b>${esc(b.nome)}</b> c'è due volte: inserito a mano e da BGG.</div><button data-unisci="${esc(a.id)}" data-con="${esc(b.id)}">Unisci</button></div>`).join('');
  const ds=giochi.filter(g=>g.stato==='scegli'||g.e?.provvisoria).length;
  $('da-scegliere').hidden=!ds||$('filtro').value==='scegli';$('da-scegliere').firstElementChild.textContent=ds===1?'1 gioco ha più edizioni con carte diverse.':`${num(ds)} giochi hanno più edizioni con carte diverse.`;
  // giochi
  const lista=filtrati(),mf=$('misura').value;
  $('conta').textContent=plur(lista.length,'gioco','giochi');
  $('sel-tutti').hidden=!lista.some(g=>g.stato==='da'||g.stato==='parte');
  const nm=mf?lista.reduce((t,g)=>t+g.carte.filter(c=>c.f===mf&&c.valida&&!c.fatto).reduce((a,c)=>a+c.n,0),0):0;
  $('tutta-misura').hidden=!nm;$('tutta-misura').textContent=`Segna come già imbustate tutte le ${num(nm)} carte per questa bustina`;
  const da=simDa&&giochi.find(g=>g.id===simDa);
  $('filtro-att').hidden=!mf;if(mf)$('filtro-t').textContent=`${nomeF(mf)}${da?', come '+da.nome:''}`;
  for(const v of ['elenco','blocchi'])$('v-'+v).setAttribute('aria-pressed',v===modoVista);
  $('lista').className=modoVista;
  $('lista').replaceChildren(...lista.map(g=>{
    const pr=bastano(g.serve,ho),[cl,st]={scegli:['ma','? Scegli edizione'],no:['','? Senza dati'],ok:g.vuoto?['','– Niente da imbustare']:['ok','✓ Imbustato']}[g.stato]||[pr?'pr':'ma',(pr?'→ Bustine pronte':'+ Da comprare')+(g.stato==='parte'?', iniziato':'')];
    const t=g.carte.reduce((a,c)=>a+(c.esclusa?0:c.n||0),0),qm=mf?g.carte.filter(c=>c.f===mf&&c.valida).reduce((a,c)=>a+c.n,0):0,puo=Object.keys(g.serve).length;
    const h=`<label class="sp"><input type="checkbox" id="sel-${esc(g.id)}" data-sel="${esc(g.id)}" ${sel.has(g.id)?'checked':''} ${puo?'':'disabled'} aria-label="Metti nel piano: ${esc(g.nome)}"></label><button class="apri" id="ap-${esc(g.id)}" data-apri="${esc(g.id)}" aria-haspopup="dialog">${copertina(g,modoVista==='blocchi')}<span class="tx"><b>${esc(g.nome)}</b><span class="sm dim">${qm?`${num(qm)} con questa bustina`:t?plur(t,'carta','carte'):g.stato==='scegli'?'più edizioni su BGG':g.vuoto?'nessuna carta da imbustare':'carte non indicate'}</span><span class="pill ${cl}">${st}</span></span></button>`;
    let n=schedine.get(g.id);if(!n){n=document.createElement('div');n.className='v';schedine.set(g.id,n)}
    if(n._h!==h){n._h=h;n.innerHTML=h}return n}));
  $('vuota').hidden=!!lista.length;$('vuota').innerHTML=giochi.length?'Nessun gioco con questi filtri.':'Qui compariranno i tuoi giochi. <a href="#importa" style="color:var(--act)">Collega la collezione BGG</a> oppure aggiungine uno con il pulsante qui sopra.';
  disegnaDock();if(aperto)disegnaGioco();
  const hm=['',...MARCHE,...new Set(miei.map(x=>x.marca).filter(m=>!MARCHE.includes(m)))].map(m=>`<option value="${esc(m)}">${esc(m||'Nessuna')}</option>`).join('');metti('pr-marca',hm);$('pr-marca').value=pref.marca;$('pr-lingua').value=pref.lingua;
  disegnaMisure(usate);
  // piano
  const sc=scelti().filter(g=>Object.keys(g.serve).length),ps=somma(sc);
  $('p-misure').innerHTML=ordina(Object.keys(ps)).map(f=>{const n=ps[f],s=Math.max(0,ho[f]||0),m=Math.max(0,n-s);
    return `<div class="m">${carta(f,!m)}<div><b>${esc(nomeF(f))}</b><br><span class="dim">Servono ${num(n)}, ne hai ${num(s)}</span><div class="barra"><i style="width:${Math.min(100,s/n*100)}%"></i></div></div><div class="n ${m?'manca':''}">${m?num(m):'Ok'}<small>${m?'mancano, '+plur(pacchi(m),'pacchetto','pacchetti'):'bastano'}</small></div><div class="az"><button class="l" style="padding-left:0" data-riempi="${esc(f)}">Usa gli avanzi per altri giochi</button></div></div>`}).join('')||'<p>Spunta i giochi nella sezione Giochi: qui avrai il totale per misura.</p>';
  $('p-giochi').innerHTML=sc.map(g=>`<div class="c g"><div><b>${esc(g.nome)}</b><br><span class="sm dim">${ordina(Object.keys(g.serve)).map(f=>num(g.serve[f])+' da '+mm(f)).map(esc).join(', ')}</span></div><button data-togli="${esc(g.id)}" aria-label="Togli ${esc(g.nome)}">Togli</button></div>`).join('')||'<p class="dim">Nessun gioco scelto.</p>';
  $('copia').hidden=$('svuota').hidden=!sc.length;
  $('barra').hidden=!sc.length||vista!=='giochi';
  const manca=Object.entries(ps).reduce((a,[f,n])=>a+Math.max(0,n-Math.max(0,ho[f]||0)),0);
  $('barra-t').textContent=`${plur(sc.length,'gioco scelto','giochi scelti')}: ${manca?`mancano ${plur(manca,'bustina','bustine')}`:'le bustine bastano'}`;
  // scorte
  $('elenco-scorte').innerHTML=ordina([...new Set([...Object.keys(ho),...Object.keys(tutto)])]).map(f=>{const s=ho[f]||0,n=tutto[f]||0;
    return `<div class="m">${carta(f,s>0)}<div><b>${esc(nomeF(f))}</b><br><span class="dim">${n?`Per finire la collezione ne servono ${num(n)}${n>s?`, ne mancano ${num(n-s)}`:''}`:'Nessuna carta da imbustare'}</span></div><div class="n ${s<0?'bad':''}">${num(s)}<small>in casa</small></div><div class="az row"><button class="l" data-conta="${esc(f)}">Correggi il numero</button>${n?`<button class="l" data-vedi="${esc(f)}">Quali giochi la usano</button>`:''}</div></div>`}).join('')||'<p class="dim">Ancora niente: registra il primo pacchetto.</p>';
  $('s-storia').innerHTML=Object.entries(acq).sort((a,b)=>b[1].t-a[1].t).map(([id,a])=>`<div class="c g"><div><b>${a.n>0?'+':''}${num(a.n)}</b> ${esc(nomeF(a.f))}<br><span class="sm dim">${new Date(a.t).toLocaleDateString('it-IT')}${a.nota?', '+esc(a.nota):''}</span></div><button data-elim="${esc(id)}">Elimina</button></div>`).join('')||'<p class="dim">Nessun movimento.</p>';
  if(bgg?.t&&!$('esito').dataset.nuovo)$('esito').textContent=`Ultimo aggiornamento: ${new Date(bgg.t).toLocaleString('it-IT',{dateStyle:'long',timeStyle:'short'})}, ${plur(bgg.g.length,'gioco','giochi')}.`;
  if(attivo&&document.activeElement?.id!==attivo)$(attivo)?.focus({preventScroll:true});
}

/* ---------- azioni ---------- */
let tt;
function toast(t,annulla){const x=$('toast'),via=()=>{if(x.matches(':popover-open'))x.hidePopover()};via();x.firstElementChild.textContent=t;const b=x.lastElementChild;b.hidden=!annulla;b.onclick=()=>{via();annulla()};x.showPopover();clearTimeout(tt);tt=setTimeout(via,8000)}
const copiaUso=id=>structuredClone(uso[id]||{c:{}});
const salvaUso=(id,u)=>scrivi(()=>Object.keys(u.c).length?db.doc('uso/'+id).set(u):db.doc('uso/'+id).delete());
const finestra=(html)=>{$('dlg').innerHTML=html;$('dlg').showModal();$('dlg').querySelectorAll('[data-x]').forEach(b=>b.onclick=()=>$('dlg').close())};
async function imbusta(g,carte,gia){
  const ho=scorte(),serve=somma([{carte}]);
  if(!gia&&!bastano(serve,ho)){
    const righe=Object.entries(serve).filter(([f,n])=>(ho[f]||0)<n);
    finestra(`<h2>Le bustine non bastano</h2>${righe.map(([f,n])=>`<p>${esc(nomeF(f))}: ne servono ${num(n)}, ne hai ${num(Math.max(0,ho[f]||0))}.</p>`).join('')}<div class="row"><button class="p" id="d-acq">Registra un acquisto</button><button id="d-gia">Erano già imbustate</button><button class="l" data-x>Annulla</button></div>`);
    $('d-acq').onclick=()=>{$('dlg').close();compra(righe[0][0],pref.marca,100)};
    $('d-gia').onclick=()=>{$('dlg').close();imbusta(g,carte,true)};
    return;
  }
  const prima=copiaUso(g.id),u=copiaUso(g.id);u.nome=g.nome;
  for(const c of carte)u.c[c.k]={f:c.f,q:c.n,n:gia?0:c.n,t:Date.now()};
  if(await salvaUso(g.id,u)){
    const resti=Object.entries(serve).map(([f,n])=>`${num((ho[f]||0)-n)} da ${mm(f)}`).join(', ');
    toast(gia?`${g.nome}: segnate come già imbustate, scorte invariate.`:`${g.nome} imbustato. Ti restano ${resti}.`,()=>salvaUso(g.id,prima));
  }
}
async function togli(g,k){
  const prima=copiaUso(g.id),u=copiaUso(g.id),n=u.c[k]?.n||0;delete u.c[k];
  if(await salvaUso(g.id,u))toast(n?`${plur(n,'bustina torna','bustine tornano')} nelle scorte.`:'Segno tolto, scorte invariate.',()=>salvaUso(g.id,prima));
}
const salvaSel=()=>{disegna();const ids=[...sel];return scrivi(()=>db.doc('piano/scelti').set({ids}))};
let tSel;const selDopo=()=>{disegna();clearTimeout(tSel);tSel=setTimeout(()=>{tSel=null;salvaSel()},500)};

function modifica(g){
  const riga=c=>`<div class="r" data-k="${esc(c.k||'')}"><label class="nome">Tipo di carte<input class="i-nome" maxlength="80" value="${esc(c.nome||'')}"></label><label>Quante<input class="i-n" type="number" inputmode="numeric" min="1" value="${esc(c.n||'')}"></label><label>Largh. mm<input class="i-w" type="number" inputmode="decimal" step="0.1" min="1" value="${esc(c.w||'')}"></label><label>Alt. mm<input class="i-h" type="number" inputmode="decimal" step="0.1" min="1" value="${esc(c.h||'')}"></label><button type="button" class="via" aria-label="Elimina riga">X</button></div>`;
  finestra(`<h2>${g?esc(g.nome):'Nuovo gioco'}</h2>${g&&!g.man?'':`<label>Nome<input id="d-nome" maxlength="120" value="${esc(g?.nome||'')}"></label>`}<div id="d-righe">${(g?.carte.length?g.carte:[{}]).map(riga).join('')}</div><button id="d-piu">Aggiungi un tipo di carte</button><p id="d-err" class="bad" role="alert"></p><div class="row"><button class="p" id="d-ok">Salva</button>${g?.mod?'<button id="d-bgg">Torna ai dati BGG</button>':''}${g?.man?'<button id="d-del">Elimina il gioco</button>':''}<button class="l" data-x>Annulla</button></div>`);
  $('d-piu').onclick=()=>$('d-righe').insertAdjacentHTML('beforeend',riga({}));
  $('d-righe').onclick=e=>{if(e.target.matches('.via'))e.target.closest('.r').remove()};
  const canc=()=>{const v=mie[g.id];$('dlg').close();scrivi(()=>db.doc('mie/'+g.id).delete()).then(r=>r&&toast('Fatto.',()=>scrivi(()=>db.doc('mie/'+g.id).set(structuredClone(v)))))};
  if($('d-bgg'))$('d-bgg').onclick=canc;if($('d-del'))$('d-del').onclick=canc;
  $('d-ok').onclick=async()=>{
    const id=g?.id||'m'+Date.now().toString(36),nome=g&&!g.man?g.nome:$('d-nome').value.trim();
    const carte=[...$('d-righe').children].map((r,i)=>{const v=c=>parseFloat(r.querySelector(c).value)||0,c={nome:r.querySelector('.i-nome').value.trim(),n:Math.round(v('.i-n')),w:v('.i-w'),h:v('.i-h')};return {...c,k:r.dataset.k||chiave(c,i)+'-'+Date.now().toString(36)+i}});
    if(!nome)return $('d-err').textContent='Scrivi il nome del gioco.';
    if(carte.some(c=>!(c.n>0&&c.w>0&&c.h>0)))return $('d-err').textContent='Ogni riga vuole quantità, larghezza e altezza.';
    $('dlg').close();
    if(await scrivi(()=>db.doc('mie/'+id).set({nome,carte,man:!g||!!g.man}))){toast('Carte salvate.');if(!g)apriGioco(id)}
  };
}

$('p-misure').onclick=e=>{const f=e.target.dataset.riempi;if(!f)return;const ids=scelti().filter(g=>quante(g,f)).map(g=>g.id),n=scelti().reduce((a,g)=>a+quante(g,f),0);
  apriMisura(f);mSel=new Set(ids);$('m-p').value=pacchi(Math.max(0,n-Math.max(0,scorte()[f]||0)));disegna()};
$('m-f').onchange=()=>{mSel.clear();mDa=null;$('m-p').value=scorte()[$('m-f').value]>0?0:1;disegna()};
$('m-p').oninput=disegna;
$('m-n').oninput=()=>{if(parseInt($('m-n').value)>0){$('pacco').value=$('m-n').value;ricorda('bustine-pacco',$('pacco').value)}disegna()};
$('m-lista').onchange=e=>{const id=e.target.dataset.mis;if(!id)return;e.target.checked?mSel.add(id):mSel.delete(id);disegna()};
$('m-vuota').onclick=()=>{mSel.clear();disegna()};
$('m-riempi').onclick=()=>{const c=conto();riempi(c.voci.filter(x=>!mSel.has(x.id)),c.resto).forEach(id=>mSel.add(id));disegna()};
$('m-piano').onclick=()=>{conto().presi.forEach(x=>sel.add(x.id));selDopo();location.hash='piano';toast('Aggiunti al piano, che conta anche le altre misure di questi giochi.')};
$('m-acquisto').onclick=()=>{const c=conto();$('a-f').value=c.f;$('a-p').value=intero('m-p',1);$('a-n').value=intero('m-n',1);location.hash='scorte'};
$('m-imbusta').onclick=()=>{
  const c=conto(),gs=c.presi.map(x=>[x.g,mancanti(x.g,c.f)]);
  finestra(`<h2>Imbustare ${num(c.usate)} carte ${esc(mm(c.f))}?</h2><p>${gs.map(([g])=>esc(g.nome)).join(', ')}.</p><p>Le bustine vengono scalate: te ne restano ${num(c.casa-c.usate)}. Le altre misure di questi giochi non cambiano.</p><div class="row"><button class="p" id="d-si">Imbusta</button><button class="l" data-x>Annulla</button></div>`);
  $('d-si').onclick=async()=>{$('dlg').close();const prima=gs.map(([g])=>[g.id,copiaUso(g.id)]);let fatti=0;
    for(const [g,cs] of gs){const u=copiaUso(g.id);u.nome=g.nome;for(const k of cs)u.c[k.k]={f:k.f,q:k.n,n:k.n,t:Date.now()};if(!await salvaUso(g.id,u))break;fatti++}
    toast(`${plur(fatti,'gioco aggiornato','giochi aggiornati')}. Restano ${plur(Math.max(0,scorte()[c.f]||0),'bustina','bustine')}.`,async()=>{for(const [id,u] of prima.slice(0,fatti))await salvaUso(id,u)})};
};
$('lista').onclick=e=>{const b=e.target.closest('[data-apri]');if(b)apriGioco(b.dataset.apri,$('misura').value&&giochi.find(g=>g.id===b.dataset.apri)?.carte.find(c=>c.f===$('misura').value)?.k)};
for(const v of ['elenco','blocchi'])$('v-'+v).onclick=()=>{modoVista=v;ricorda('bustine-vista',v);disegna()};
$('filtro-x').onclick=()=>{simDa=null;$('misura').value='';disegna()};
$('filtro-riempi').onclick=()=>apriMisura($('misura').value,simDa&&quante(giochi.find(g=>g.id===simDa)||{carte:[]},$('misura').value)?simDa:null);
const salvaPref=()=>{pref={marca:$('pr-marca').value,lingua:$('pr-lingua').value};disegna();return scrivi(()=>db.doc('piano/preferenze').set({...pref}))};
$('pr-marca').onchange=salvaPref;$('pr-lingua').onchange=()=>salvaPref().then(()=>completa());
$('lista').onchange=e=>{const id=e.target.dataset.sel;if(!id)return;e.target.checked?sel.add(id):sel.delete(id);selDopo()};
$('sel-tutti').onclick=()=>{filtrati().forEach(g=>{if(g.stato==='da'||g.stato==='parte')sel.add(g.id)});selDopo()};
$('doppioni').onclick=e=>{const {unisci:da,con:a}=e.target.dataset;if(da)unisciGiochi(da,a)};
function unisciGiochi(da,a){
  const g=giochi.find(x=>x.id===a),m=mie[da];if(!g||!m)return;
  finestra(`<h2>Unire ${esc(g.nome)}?</h2><p>Resta il gioco di BGG, con le carte che hai inserito tu e quelle già imbustate. Le scorte non cambiano.</p><p class="dim">Se preferisci le misure di BGG, dopo usa Correggi le carte, Torna ai dati BGG.</p><div class="row"><button class="p" id="d-si">Unisci</button><button class="l" data-x>Annulla</button></div>`);
  $('d-si').onclick=async()=>{$('dlg').close();
    const u={nome:g.nome,c:{...copiaUso(a).c,...copiaUso(da).c}},carte=structuredClone(m.carte||[]);
    // le chiavi restano quelle del gioco a mano, così le carte imbustate si ritrovano
    const no=scelte[da]?.no;
    const passi=[...(no?.length?[()=>db.doc('scelte/'+a).set({...(scelte[a]||{}),no:[...new Set([...(scelte[a]?.no||[]),...no])],t:Date.now()})]:[]),...(carte.length?[()=>db.doc('mie/'+a).set({nome:g.nome,carte,man:false})]:[]),...(Object.keys(u.c).length?[()=>db.doc('uso/'+a).set(u)]:[]),()=>db.doc('mie/'+da).delete(),...(uso[da]?[()=>db.doc('uso/'+da).delete()]:[])];
    for(const p of passi)if(!await scrivi(p))return;
    if(sel.delete(da)){sel.add(a);selDopo()}
    toast('Giochi uniti.');
  };
};
$('da-scegliere').lastElementChild.onclick=()=>{simDa=null;$('filtro').value='scegli';$('cerca').value=$('misura').value='';disegna()};
$('nuovo').onclick=$('b-cerca').onclick=()=>cercaGioco();
function cercaGioco(aMano){ // aMano: gioco già inserito a mano da collegare a BGG
  finestra(`<h2>${aMano?`Collega ${esc(aMano.nome)} a BGG`:'Aggiungi un gioco'}</h2><form id="d-f"><label>Titolo del gioco, o il suo link su BGG<input id="d-q" maxlength="200" autocomplete="off" value="${esc(aMano?.nome||'')}"></label><div class="row" style="margin-top:12px"><button class="p" id="d-ok">Cerca</button><button type="button" class="l" data-x>Annulla</button></div></form><p id="d-err" class="bad" role="alert"></p><div id="d-ris" aria-live="polite"></div>${aMano?'':'<p class="sm dim">Non è su BGG? <button class="l sm" id="d-mano">Inseriscilo tutto a mano</button></p>'}`);
  $('d-q').focus();if($('d-mano'))$('d-mano').onclick=()=>{const n=$('d-q').value.trim();$('dlg').close();modifica(null);if(!/^https?:/.test(n))$('d-nome').value=n};
  const occupa=x=>$('dlg').querySelectorAll('button:not([data-x])').forEach(b=>b.disabled=x);
  const scegli=async id=>{
    if(giochi.some(g=>g.id===id&&!g.man)){$('dlg').close();return aMano?unisciGiochi(aMano.id,id):apriGioco(id)}
    occupa(true);$('d-err').textContent='';
    try{await api('POST','/api/gioco',{id});await db.ricarica()}catch(x){if($('d-err')){$('d-err').textContent=x.message;occupa(false)}return}
    $('dlg').close();completa();if(aMano)unisciGiochi(aMano.id,id);else{apriGioco(id);toast('Gioco aggiunto.',()=>togliGioco(giochi.find(g=>g.id===id)))}
  };
  $('d-f').onsubmit=async e=>{e.preventDefault();const q=$('d-q').value.trim(),link=/boardgamegeek\.com\/boardgame(?:expansion)?\/(\d+)/i.exec(q);
    if(link)return scegli(link[1]);
    occupa(true);$('d-err').textContent='';$('d-ris').textContent='Cerco...';
    try{const r=await api('GET','/api/cerca?q='+encodeURIComponent(q));if(!$('d-ris'))return;
      $('d-ris').innerHTML=r.giochi.map(g=>`<div class="c g"><div><b>${esc(g.nome)}</b>${g.anno?` (${esc(g.anno)})`:''}${g.esp?'<br><span class="sm dim">espansione</span>':''}</div><button data-id="${esc(g.id)}">${giochi.some(x=>x.id===g.id)?(aMano?'Collega':'Apri'):aMano?'Collega':'Aggiungi'}</button></div>`).join('')+(r.completa?(r.giochi.length?'':'<p>Nessun gioco con questo titolo. Prova con il titolo originale o una parola sola.</p>'):`<p style="margin-top:12px">${r.giochi.length?'Non è tra questi? ':'Non lo trovo tra i giochi che il sito conosce già. '}<a style="color:var(--act)" target="_blank" rel="noopener noreferrer" href="https://boardgamegeek.com/geeksearch.php?action=search&objecttype=boardgame&q=${encodeURIComponent(q)}">Cercalo su BGG</a>, apri la pagina del gioco e incolla qui sopra il suo indirizzo. Non serve un account.</p>`);
    }catch(x){if($('d-err')){$('d-err').textContent=x.message;$('d-ris').textContent=''}}
    if($('dlg').open)occupa(false)};
  $('d-ris').onclick=e=>{const id=e.target.dataset.id;if(id)scegli(id)};
}
async function togliGioco(g){
  if(!g)return;try{await api('DELETE','/api/gioco',{id:g.id});await db.ricarica()}catch(x){return avviso(x.message)}
  if(aperto===g.id)chiudiGioco();toast(`${g.nome} tolto dalla lista. Scorte e segni restano, se lo riaggiungi li ritrovi.`);
}
$('tutta-misura').onclick=()=>{
  const f=$('misura').value,gs=filtrati().map(g=>[g,g.carte.filter(c=>c.f===f&&c.valida&&!c.fatto)]).filter(x=>x[1].length);
  finestra(`<h2>Segnare tutte le carte ${esc(mm(f))}?</h2><p>${plur(gs.length,'gioco','giochi')}. Le scorte non cambiano.</p><div class="row"><button class="p" id="d-si">Segna tutte</button><button class="l" data-x>Annulla</button></div>`);
  $('d-si').onclick=async()=>{$('dlg').close();const prima=gs.map(([g])=>[g.id,copiaUso(g.id)]);let fatti=0;
    for(const [g,cs] of gs){const u=copiaUso(g.id);u.nome=g.nome;for(const c of cs)u.c[c.k]={f:c.f,q:c.n,n:0,t:Date.now()};if(!await salvaUso(g.id,u))break;fatti++}
    toast(`${plur(fatti,'gioco aggiornato','giochi aggiornati')}.`,async()=>{for(const [id,u] of prima.slice(0,fatti))await salvaUso(id,u)})};
};
for(const i of ['cerca','filtro'])$(i).addEventListener('input',disegna);
$('misura').addEventListener('input',()=>{simDa=null;disegna()});
$('pacco').oninput=()=>{ricorda('bustine-pacco',$('pacco').value);disegna()};
$('p-giochi').onclick=e=>{const id=e.target.dataset.togli;if(id){sel.delete(id);selDopo()}};
$('svuota').onclick=()=>{const v=[...sel];sel.clear();selDopo();toast('Selezione svuotata.',()=>{sel=new Set(v);selDopo()})};
$('copia').onclick=async()=>{const ho=scorte(),ps=somma(scelti()),r=ordina(Object.keys(ps)).map(f=>[f,ps[f]-Math.max(0,ho[f]||0)]).filter(x=>x[1]>0).map(([f,n])=>`${nomeF(f)}: ${n} bustine (${plur(pacchi(n),'pacchetto','pacchetti')} da ${parseInt($('pacco').value)||100})`);
  try{await navigator.clipboard.writeText(r.join('\n')||'Non manca niente');toast(r.length?'Lista copiata.':'Non ti manca niente.')}catch{finestra(`<h2>Lista della spesa</h2><textarea rows="8" readonly>${esc(r.join('\n'))}</textarea><button data-x>Chiudi</button>`)}};
$('acquisto').onsubmit=async e=>{e.preventDefault();const f=$('a-f').value,n=parseInt($('a-p').value)*parseInt($('a-n').value);if(!f||!(n>0))return;
  const r=db?.collection('acquisti').doc();
  if(await scrivi(()=>r.set({f,n,t:Date.now(),nota:$('a-t').value.trim()}))){$('a-p').value=1;$('a-t').value='';if(f===$('m-f').value){$('m-p').value=0;disegna()}toast(`Aggiunte ${num(n)} bustine ${mm(f)}.`,()=>scrivi(()=>r.delete()))}};
$('s-storia').onclick=async e=>{const id=e.target.dataset.elim;if(!id)return;const v=structuredClone(acq[id]);if(await scrivi(()=>db.doc('acquisti/'+id).delete()))toast('Movimento eliminato.',()=>scrivi(()=>db.doc('acquisti/'+id).set(v)))};
$('elenco-scorte').onclick=e=>{const {conta,vedi}=e.target.dataset;
  if(vedi)apriMisura(vedi);
  if(conta){const s=scorte()[conta]||0;finestra(`<h2>${esc(nomeF(conta))}</h2><label>Quante ne hai davvero?<input id="d-q" type="number" inputmode="numeric" min="0" value="${Math.max(0,s)}"></label><div class="row"><button class="p" id="d-ok">Salva</button><button class="l" data-x>Annulla</button></div>`);
    $('d-ok').onclick=async()=>{const q=parseInt($('d-q').value);if(!(q>=0))return;$('dlg').close();const d=q-(scorte()[conta]||0);if(!d)return;const r=db?.collection('acquisti').doc();if(await scrivi(()=>r.set({f:conta,n:d,t:Date.now(),nota:'correzione a mano'})))toast('Scorta corretta.',()=>scrivi(()=>r.delete()))}}};

/* ---------- importazione ---------- */
async function importa(testo){
  let d;const err=t=>{$('esito').dataset.nuovo=1;$('esito').innerHTML=`<p class="bad">${esc(t)}</p>`};
  try{d=JSON.parse(testo)}catch{return err('Testo non riconosciuto. Copialo di nuovo dal pulsante su BGG, senza tagliarlo.')}
  if(d?.tipo!=='bustine-bgg'||!Array.isArray(d.g)||!d.g.length)return err('Questi non sono i dati del pulsante Bustine.');
  const g=d.g.filter(x=>/^\d+$/.test(x?.id)&&x.nome).map(x=>({id:String(x.id),nome:String(x.nome).slice(0,200),nota:String(x.nota||'').slice(0,200),carte:(Array.isArray(x.carte)?x.carte:[]).slice(0,60).map(c=>({nome:String(c.nome||'').slice(0,120),n:+c.n||0,w:+c.w||0,h:+c.h||0}))}));
  if(!g.length)return err('Nessun gioco valido nei dati.');
  // un errore di rete su BGG non deve cancellare misure già note
  const vecchi=new Map((bgg?.g||[]).map(x=>[x.id,x])),persi=new Set((d.errori||[]).map(String));
  for(const x of g)if(persi.has(x.id)&&vecchi.has(x.id))x.carte=vecchi.get(x.id).carte;
  const ids=new Set(g.map(x=>x.id)),nuovi=g.filter(x=>!vecchi.has(x.id)),via=[...vecchi.values()].filter(x=>!ids.has(x.id)&&!x.agg),primo=!bgg;
  try{await api('POST','/api/importa',{g});await db.ricarica()}catch(e){return err(e.message)}
  $('incolla').value='';$('esito').dataset.nuovo=1;
  const el=a=>a.map(x=>esc(x.nome)).join(', ');
  $('esito').innerHTML=`<p><b>Collezione aggiornata: ${plur(g.length,'gioco','giochi')}.</b></p>${primo?'':`<p>Aggiunti: ${el(nuovi)||'nessuno'}.</p><p>Tolti: ${el(via)||'nessuno'}.</p>`}${persi.size?`<p class="bad">${plur(persi.size,'gioco non letto','giochi non letti')} da BGG: ripremi il pulsante più tardi.</p>`:''}<p><a href="#giochi" style="color:var(--act)">Vai ai giochi</a></p>`;
}
/* file CSV o XML: prima mostra cosa cambia, poi importa */
$('file').onchange=async()=>{
  const f=$('file').files[0];if(!f)return;
  const err=t=>{$('esito').dataset.nuovo=1;$('esito').innerHTML=`<p class="bad">${esc(t)}</p>`};
  let d;try{d=leggiCollezione(await testoDi(f))}catch(e){return err(e.message)}finally{$('file').value=''}
  const vecchi=new Map((bgg?.g||[]).map(x=>[x.id,x])),ids=new Set(d.giochi.map(x=>x.id)),nuovi=d.giochi.filter(x=>!vecchi.has(x.id)),via=[...vecchi.values()].filter(x=>!ids.has(x.id)&&!x.agg);
  const el=a=>a.slice(0,15).map(x=>esc(x.nome)).join(', ')+(a.length>15?` e altri ${a.length-15}`:'');
  finestra(`<h2>${plur(d.giochi.length,'gioco','giochi')} nel file</h2>${bgg?`<p>Già presenti: ${num(d.giochi.length-nuovi.length)}, restano come sono.</p>${nuovi.length?`<p><b>Da aggiungere (${nuovi.length}):</b> ${el(nuovi)}</p>`:'<p>Nessun gioco nuovo.</p>'}${via.length?`<p class="bad"><b>Da togliere (${via.length}):</b> ${el(via)}. Non sono nel file: se è incompleto, annulla.</p>`:''}`:''}${d.doppie?`<p class="dim">${plur(d.doppie,'copia ripetuta unita','copie ripetute unite')}.</p>`:''}${d.scartati?`<p class="dim">${plur(d.scartati,'voce ignorata perché non posseduta','voci ignorate perché non possedute')}.</p>`:''}<div class="row"><button class="p" id="d-imp">Importa</button><button class="l" data-x>Annulla</button></div>`);
  $('d-imp').onclick=async()=>{$('dlg').close();
    try{await api('POST','/api/importa',{g:d.giochi});await db.ricarica()}catch(e){return err(e.message)}
    $('esito').dataset.nuovo=1;$('esito').innerHTML=`<p><b>Collezione importata: ${plur(d.giochi.length,'gioco','giochi')}.</b></p>`;completa()};
};

$('incolla').oninput=()=>{const t=$('incolla').value.trim();if(t)importa(t)};

/* ---------- navigazione e avvio ---------- */
let vista='giochi';
function mostra(){
  const h=location.hash.slice(1);vista=['giochi','piano','misure','scorte','importa','account'].includes(h)?h:(caricato()&&!giochi.length&&!h?'importa':'giochi');
  for(const v of ['giochi','piano','misure','scorte','importa','account'])$('s-'+v).hidden=v!==vista;
  document.querySelectorAll('nav a').forEach(a=>a.hash==='#'+vista?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current'));
  disegna();
}

/* ---------- server ---------- */
async function api(metodo,via,dati){
  let r;try{r=await fetch(via,{method:metodo,headers:dati?{'content-type':'application/json'}:{},body:dati?JSON.stringify(dati):undefined,credentials:'same-origin'})}
  catch{throw Object.assign(new Error('Nessuna connessione. Riprova.'),{code:'unavailable'})}
  const d=await r.json().catch(()=>({}));
  if(r.ok)return d;
  if(d.codice==='accesso'&&io){location.reload()}
  throw Object.assign(new Error(d.errore||'Qualcosa non ha funzionato. Riprova.'),{codice:d.codice,code:d.codice==='pieno'?'quota_exceeded':r.status>=500?'unavailable':'errore'});
}
// La password resta nel browser: al server va solo una chiave derivata.
async function deriva(nome,pass){
  const t=new TextEncoder(),k=await crypto.subtle.importKey('raw',t.encode(pass.normalize('NFKC')),'PBKDF2',false,['deriveBits']);
  const b=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:t.encode('bustine-giochi|'+nome.trim().toLowerCase()),iterations:600000},k,256);
  return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
const debole=(p,q)=>p.length<10?'La password vuole almeno 10 caratteri.':p!==q?'Le due password non coincidono.':'';

function unisci(x){
  const d=x.documenti;ver=x.versioni;
  // Toglie il cartello "No image available" già salvato: al suo posto si usa la copertina del gioco.
  for(const o of [...Object.values(ver),...Object.values(x.schede)])for(const k of ['img','sq'])if(/\/pic1657689\./.test(o[k]||''))o[k]='';
  if(x.collezione)d['bgg/collezione']={t:x.collezione.t,g:x.collezione.giochi.map(g=>{
    const m=x.misure[g.id],set=x.edizioni[g.id]||(m?.length?[{id:'0',nome:'',carte:m}]:null),s=x.schede[g.id]||{};
    return {id:g.id,nome:g.nome,ed:g.ed,agg:g.agg,letto:!!(x.edizioni[g.id]||m),img:s.img,sq:s.sq,v:s.v,...(set?.length?{set}:{nota:g.nota||'',carte:g.carte||[]})};
  })};
  return d;
}
function archivio(){
  let d={},scritture=0,letto=0;
  const applica=()=>{
    const gruppo=c=>Object.fromEntries(Object.entries(d).filter(([p])=>p.startsWith(c+'/')).map(([p,v])=>[p.slice(c.length+1),v]));
    bgg=d['bgg/collezione']||null;mie=gruppo('mie');uso=gruppo('uso');scelte=gruppo('scelte');acq=gruppo('acquisti');miei=Object.entries(gruppo('bustine')).map(([id,x])=>({...x,id}));pref={marca:'PYN',lingua:'italian',...(d['piano/preferenze']||{})};if(!tSel)sel=new Set(d['piano/scelti']?.ids||[]);
    disegna();
  };
  const doc=p=>({
    set:async v=>{scritture++;try{await api('PUT','/api/documento?p='+encodeURIComponent(p),v);d[p]=structuredClone(v)}finally{scritture--}applica()},
    delete:async()=>{scritture++;try{await api('DELETE','/api/documento?p='+encodeURIComponent(p));delete d[p]}finally{scritture--}applica()},
  });
  return {doc,collection:c=>({doc:id=>doc(c+'/'+(id||crypto.randomUUID()))}),
    async ricarica(){await coda;const x=await api('GET','/api/dati');if(scritture)return;d=unisci(x);letto=Date.now();LEGGI.forEach(x=>pronti.add(x));applica()},
    vecchio:()=>Date.now()-letto>20000};
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&db?.vecchio()&&!$('dlg').open&&!inCorso)db.ricarica().catch(()=>{})});

/* ---------- aggiornamento da BGG ---------- */
let inCorso=false, ancora=false;
// Se un altro iscritto sta leggendo da BGG si aspetta un tempo casuale, così i turni si alternano.
const attesaTurno=m=>m.occupato?1500+Math.random()*3000:1000;
const pausa=ms=>new Promise(r=>setTimeout(r,ms));
// Le misure delle bustine non chiedono il token: il server legge pochi giochi per volta.
async function misure(stato){
  const salta=[];let m;
  do{m=await api('POST','/api/bgg/misure',{salta});salta.push(...m.falliti);
    if(m.mancano&&!m.bloccato){stato(`Leggo le bustine: mancano ${plur(m.mancano,'gioco','giochi')}. ${m.occupato?'C’è un po’ di coda. ':''}Lascia aperta la pagina.`);await pausa(attesaTurno(m))}
  }while(m.mancano&&!m.bloccato);
  if(!m.bloccato)await copertine(stato);
  return {m,salta};
}
async function copertine(stato){
  const salta=[];let m;
  do{m=await api('POST','/api/bgg/schede',{salta});salta.push(...m.falliti);if(m.mancano&&!m.bloccato){stato(`Leggo copertine ed edizioni: mancano ${plur(m.mancano,'gioco','giochi')}. ${m.occupato?'C’è un po’ di coda. ':''}Lascia aperta la pagina.`);await pausa(attesaTurno(m))}}while(m.mancano&&!m.bloccato);
  await db.ricarica();
  const coppie=(bgg?.g||[]).map(g=>[String(g.id),versioneDi(g).id]).filter(x=>x[1]&&!ver[x[1]]?.sq);
  if(coppie.length&&!m.bloccato){stato(`Leggo le copertine di ${plur(coppie.length,'edizione','edizioni')}. Lascia aperta la pagina.`);await caricaVersioni(coppie)}
}
function esitoMisure(m,salta){
  const t=m.bloccato?'BGG non lascia leggere le bustine dal sito. Per i giochi senza dati usa il copia e incolla qui sotto.':salta.length?`Bustine non lette per ${plur(salta.length,'gioco','giochi')}: riprovo alla prossima apertura.`:'';
  if(t){$('esito').dataset.nuovo=1;$('esito').insertAdjacentHTML('beforeend',`<p class="bad">${t}</p>`)}
}
async function completa(){ // misure mancanti dopo un'importazione, o rimaste a metà
  if(inCorso){ancora=true;return}inCorso=true;$('b-aggiorna').disabled=$('file').disabled=true;if(aperto)disegnaGioco();const stato=t=>$('b-stato').textContent=t;
  try{const {m,salta}=await misure(stato);await db.ricarica();stato('');esitoMisure(m,salta)}catch(e){stato(e.message)}
  inCorso=false;$('b-aggiorna').disabled=$('file').disabled=false;if(aperto)disegnaGioco();if(ancora){ancora=false;completa()}
}
async function aggiorna(da_solo){
  if(inCorso||!conToken||!io.bgg)return;
  inCorso=true;$('b-aggiorna').disabled=$('file').disabled=true;const stato=t=>$('b-stato').textContent=t;
  try{
    stato('Leggo la collezione...');let c;
    for(let i=0;i<20;i++){c=await api('POST','/api/bgg/collezione',{});if(!c.attendi)break;stato('BGG sta preparando la collezione...');await pausa(5000)}
    if(c.attendi)throw new Error('BGG non ha risposto in tempo. Riprova tra qualche minuto.');
    await db.ricarica();
    const {m,salta}=await misure(stato);
    await db.ricarica();stato('');
    const el=a=>a.map(esc).join(', ')||'nessuno';
    if(!da_solo||c.aggiunti.length||c.tolti.length){$('esito').dataset.nuovo=1;
      $('esito').innerHTML=`<p><b>Collezione aggiornata: ${plur(c.totale,'gioco','giochi')}.</b></p>${c.primo?'':`<p>Aggiunti: ${el(c.aggiunti)}.</p><p>Tolti: ${el(c.tolti)}.</p>`}`}
    esitoMisure(m,salta);
  }catch(e){stato(e.message)}
  inCorso=false;$('b-aggiorna').disabled=$('file').disabled=false;if(aperto)disegnaGioco();if(ancora){ancora=false;completa()}
}
$('b-aggiorna').onclick=()=>io.bgg?aggiorna():$('b-nome').focus();
$('f-bgg').onsubmit=async e=>{e.preventDefault();const bggN=$('b-nome').value.trim();try{await api('PUT','/api/bgg',{bgg:bggN});io.bgg=bggN;toast('Nome utente BGG salvato.');aggiorna()}catch(x){$('b-stato').textContent=x.message}};

/* ---------- account ---------- */
$('esci').onclick=async()=>{try{await api('POST','/api/esci',{})}catch{}location.hash='';location.reload()};
$('f-pass').onsubmit=async e=>{e.preventDefault();const m=t=>$('p-err').textContent=t,er=debole($('p-n1').value,$('p-n2').value);if(er)return m(er);m('Un attimo...');
  try{await api('POST','/api/password',{attuale:await deriva(io.nome,$('p-att').value),nuova:await deriva(io.nome,$('p-n1').value)});e.target.reset();if(io.provvisoria)return location.reload();m('Password cambiata. Gli altri dispositivi dovranno rientrare.')}catch(x){m(x.message)}};
const provvisoria=()=>{const a='abcdefghjkmnpqrstuvwxyz23456789';let s='';while(s.length<14){const x=crypto.getRandomValues(new Uint8Array(1))[0];if(x<a.length*8)s+=a[x%a.length]}return s};
const consegna=(nome,p)=>finestra(`<h2>Account ${esc(nome)}</h2><p>Password provvisoria, visibile solo adesso:</p><input readonly value="${esc(p)}" aria-label="Password provvisoria"><p class="dim">Passala alla persona: al primo accesso ne sceglierà una sua.</p><button class="p" data-x>Fatto</button>`);
async function utenti(){
  const {utenti:l,aperte,massimo}=await api('GET','/api/utenti');$('n-aperte').checked=aperte;
  $('utenti').innerHTML=`<p class="dim" style="margin-block:14px">${plur(l.length,'account','account')} su ${num(massimo)} posti.</p>`+l.map(x=>`<div class="c g"><div><b>${esc(x.nome)}</b><br><span class="sm dim">${x.admin?'amministratore':x.provvisoria?'da attivare':'attivo'}${x.bgg?', BGG: '+esc(x.bgg):''}, dal ${new Date(x.creato).toLocaleDateString('it-IT')}</span></div>${x.nome===io.nome?'':`<div class="row" style="flex:none"><button data-reset="${esc(x.nome)}">Nuova password</button><button data-via="${esc(x.nome)}">Elimina</button></div>`}</div>`).join('');
}
$('f-nuovo').onsubmit=async e=>{e.preventDefault();const nome=$('n-nome').value.trim().toLowerCase(),p=provvisoria();$('n-err').textContent='';
  try{await api('POST','/api/utenti',{nome,chiave:await deriva(nome,p)});e.target.reset();consegna(nome,p);utenti()}catch(x){$('n-err').textContent=x.message}};
$('utenti').onclick=e=>{const {reset,via}=e.target.dataset,nome=reset||via;if(!nome)return;
  finestra(`<h2>${reset?'Nuova password per':'Eliminare'} ${esc(nome)}?</h2><p>${reset?'La password attuale smette di funzionare subito.':'Si cancellano anche i suoi giochi e le sue scorte. Non si può annullare.'}</p><div class="row"><button class="p" id="d-si">${reset?'Crea password':'Elimina'}</button><button class="l" data-x>Annulla</button></div>`);
  $('d-si').onclick=async()=>{$('dlg').close();try{if(reset){const p=provvisoria();await api('PUT','/api/utenti',{nome,chiave:await deriva(nome,p)});consegna(nome,p)}else await api('DELETE','/api/utenti',{nome});utenti()}catch(x){$('n-err').textContent=x.message}}};

$('n-aperte').onchange=async()=>{const aperte=$('n-aperte').checked;try{await api('PUT','/api/utenti/iscrizioni',{aperte});toast(aperte?'Iscrizioni aperte.':'Iscrizioni chiuse: chi è già iscritto continua a entrare.')}catch(x){$('n-aperte').checked=!aperte;$('n-err').textContent=x.message}};

/* ---------- recupero, esportazione, eliminazione ---------- */
function chiediPassword(titolo,testo,azione,fai){
  finestra(`<h2>${titolo}</h2><p>${testo}</p><form id="d-f"><label>La tua password<input id="d-pw" type="password" autocomplete="current-password" required></label><p id="d-err" class="bad" role="alert"></p><div class="row" style="margin-top:12px"><button class="p" id="d-ok">${azione}</button><button type="button" class="l" data-x>Annulla</button></div></form>`);
  $('d-f').onsubmit=async e=>{e.preventDefault();$('d-ok').disabled=true;$('d-err').textContent='';try{await fai(await deriva(io.nome,$('d-pw').value))}catch(x){if($('d-err')){$('d-err').textContent=x.message;$('d-ok').disabled=false}}};
}
$('c-codice').onclick=()=>chiediPassword('Nuovo codice di recupero','Serve per rientrare se dimentichi la password. Se ne avevi già uno, smette di valere.','Crea codice',async chiave=>{
  const {codice}=await api('POST','/api/codice',{chiave});$('c-avviso').hidden=true;$('dlg').close();
  finestra(`<h2>Il tuo codice di recupero</h2><p>Salvalo, per esempio nel gestore di password: lo vedi solo adesso.</p><input id="d-rec" readonly value="${esc(codice)}" aria-label="Codice di recupero" style="text-align:center;font-weight:600"><div class="row"><button id="d-copia">Copia</button><button class="p" data-x>L'ho salvato</button></div>`);
  $('d-copia').onclick=()=>copiaTesto($('d-rec'),$('d-copia'))});
$('c-elimina').onclick=()=>chiediPassword('Eliminare l’account?','Si cancellano la collezione, le scorte e tutto quello che hai segnato. Non si può annullare. Se ti serve una copia, prima usa Scarica i miei dati.','Elimina per sempre',async chiave=>{await api('DELETE','/api/account',{chiave});location.hash='';location.reload()});
$('c-scarica').onclick=async()=>{try{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({utente:io.nome,bgg:io.bgg,...await api('GET','/api/dati')},null,1)],{type:'application/json'}));a.download='bustine-gdt.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)}catch(x){$('p-err').textContent=x.message}};
async function copiaTesto(campo,b){try{await navigator.clipboard.writeText(campo.value);b.textContent='Copiato'}catch{campo.select()}}

/* ---------- ingresso e avvio ---------- */
function ingresso(st){
  const V={
    entra:{t:'Entra',ok:'Entra',via:'/api/entra'},
    registra:{t:'Crea un account',ok:'Crea account',via:'/api/registra',due:1,eta:1},
    recupera:{t:'Recupera l’accesso',ok:'Imposta la nuova password',via:'/api/recupera',due:1,codice:'Codice di recupero',pass:'Nuova password'},
    primo:{t:'Crea il primo account',ok:'Crea account',via:'/api/primo',due:1,codice:'Codice di attivazione'}};
  let modo;const err=t=>$('i-err').textContent=t;
  const mostraModo=m=>{modo=m;const v=V[m];$('i-titolo').textContent=v.t;$('i-ok').textContent=v.ok;$('i-pass-t').textContent=v.pass||(v.due?'Password, almeno 10 caratteri':'Password');
    $('i-codice-l').hidden=!v.codice;$('i-codice-t').textContent=v.codice||'';$('i-pass2-l').hidden=!v.due;$('i-ok14-l').hidden=!v.eta;$('i-ok14-l').style.display=v.eta?'flex':'none';
    $('i-pass').autocomplete=v.due?'new-password':'current-password';$('i-pass').value=$('i-pass2').value=$('i-codice').value='';
    $('i-perso').hidden=m!=='entra';$('i-altro').hidden=m==='primo'||(m==='entra'&&st.iscrizioni!=='aperte');$('i-altro').textContent=m==='entra'?'Crea un account':'Ho già un account';err('')};
  $('i-altro').onclick=()=>mostraModo(modo==='entra'?'registra':'entra');$('i-perso').onclick=()=>mostraModo('recupera');
  mostraModo(st.primo?'primo':location.hash==='#registrati'&&st.iscrizioni==='aperte'?'registra':'entra');
  if(st.primo&&!st.codice)err('Prima imposta il segreto CODICE_SETUP su Cloudflare, poi ricarica.');
  $('ingresso').hidden=false;
  $('i-copia').onclick=()=>copiaTesto($('i-rec'),$('i-copia'));$('i-avanti').onclick=()=>{location.hash='';location.reload()};
  $('f-ingresso').onsubmit=async e=>{e.preventDefault();const v=V[modo],nome=$('i-nome').value.trim().toLowerCase(),p=$('i-pass').value;
    if(v.due){const er=debole(p,$('i-pass2').value);if(er)return err(er);if(p.toLowerCase().includes(nome)&&nome.length>3)return err('La password non deve contenere il nome utente.')}
    if(v.codice&&!$('i-codice').value.trim())return err('Scrivi il codice.');
    if(v.eta&&!$('i-ok14').checked)return err('Per iscriverti conferma l’età e l’informativa privacy.');
    err('');$('i-ok').disabled=true;
    try{const r=await api('POST',v.via,{nome,chiave:await deriva(nome,p),codice:$('i-codice').value.trim(),sito:$('i-sito').value});
      if(!r.codice)return location.reload();
      $('f-ingresso').hidden=true;$('f-ingresso').style.display='none';$('i-rec').value=r.codice;$('i-salva').hidden=false;$('i-avanti').focus()
    }catch(x){err(x.message);$('i-ok').disabled=false}};
}
(async()=>{
  let st;try{st=await api('GET','/api/stato')}catch(e){$('ingresso').hidden=false;$('i-err').textContent=e.message;return}
  if(!st.utente)return ingresso(st);
  io=st.utente;conToken=st.token;
  $('testata').hidden=$('corpo').hidden=false;$('c-nome').textContent=$('p-utente').value=io.nome;$('b-nome').value=io.bgg;if(io.bgg)$('b-link').href='https://boardgamegeek.com/collection/user/'+encodeURIComponent(io.bgg);
  $('b-aggiorna').hidden=!conToken;$('b-token').hidden=conToken;
  if(io.provvisoria){vista='account';for(const v of ['giochi','piano','misure','scorte','importa'])$('s-'+v).hidden=true;$('s-account').hidden=false;document.querySelector('nav').hidden=true;$('v-account').hidden=true;$('riassunto').textContent='Scegli una password tua per continuare.';return}
  $('c-avviso').hidden=!!st.recupero;$('c-elimina').hidden=io.admin;$('amministra').hidden=!io.admin;if(io.admin)utenti().catch(()=>{});
  addEventListener('hashchange',()=>{if(aperto)riduci();mostra();scrollTo(0,0)});
  db=archivio();
  try{await db.ricarica();calcola();mostra()}catch(e){return avviso(e.message)}
  if(conToken&&io.bgg&&(!bgg||Date.now()-bgg.t>864e5))aggiorna(true); // una volta al giorno, da solo
  else if(bgg)completa();
})();
