/* ===== DOM helpers ===== */
const $  = (s, r=document) => r.querySelector(s);
const $$ = (s, r=document) => [...r.querySelectorAll(s)];
const el = (t, c, txt) => { const e=document.createElement(t); if(c) e.className=c; if(txt!=null) e.textContent=txt; return e; };
const sel= (list)=>{ const s=document.createElement('select'); list.forEach(v=>{const o=document.createElement('option'); if(typeof v==='string'){o.value=v;o.textContent=v;} else {o.value=v.v;o.textContent=v.t;} s.appendChild(o);}); return s; };
const btn= (txt,title,extra='') => {const b=el('button',`icon-btn ${extra}`.trim(),txt); b.title=title; return b;};

/* ===== App refs ===== */
const barsWrap   = $('#bars');
const playBtn    = $('#playBtn');
const stopBtn    = $('#stopBtn');
const addBarBtn  = $('#addBarBtn');
const downloadBtn= $('#downloadBtn');
const loadBtn    = $('#loadBtn');
const fileInput  = $('#fileInput');

const barNowEl   = $('#barNow');
const beatNowEl  = $('#beatNow');
const nowChordEl = $('#nowChord');

const tempoRange    = $('#tempo');
const tempoNum      = $('#tempoNum');
const instrumentSel = $('#instrument');
const masterGain    = $('#masterGain');
const attackNum     = $('#attack');
const releaseNum    = $('#release');

/* ===== Musical data ===== */
const ROOTS  = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const CHORDS = [
  {id:'maj',label:'Maj (장3화음)',s:'',iv:[0,4,7]},
  {id:'min',label:'m (단3화음)',s:'m',iv:[0,3,7]},
  {id:'aug',label:'+ / aug (증)',s:'aug',iv:[0,4,8]},
  {id:'dim',label:'° / dim (감)',s:'°',iv:[0,3,6]},
  {id:'maj7',label:'Δ7 (maj7)',s:'Δ7',iv:[0,4,7,11]},
  {id:'dom7',label:'7 (도미넌트7)',s:'7',iv:[0,4,7,10]},
  {id:'min7',label:'m7 (단7)',s:'m7',iv:[0,3,7,10]},
  {id:'sus2',label:'sus2',s:'sus2',iv:[0,2,7]},
  {id:'sus4',label:'sus4',s:'sus4',iv:[0,5,7]},
];
const chordById = id => CHORDS.find(c=>c.id===id);
const chipText  = (root,id)=>`${root} ${(chordById(id)?.s || chordById(id)?.label.split(' ')[0] || id)}`.trim();

/* ===== Audio ===== */
let audioCtx=null, masterGainNode=null;
const midiToHz= m=>440*Math.pow(2,(m-69)/12);
const noteToMidi=(name,oct=3)=>{
  const map={'C':0,'C#':1,'Db':1,'D':2,'D#':3,'Eb':3,'E':4,'F':5,'F#':6,'Gb':6,'G':7,'G#':8,'Ab':8,'A':9,'A#':10,'Bb':10,'B':11};
  return 12*(oct+1)+(map[name]??0);
};
function initAudioIfNeeded(){
  if(audioCtx) return;
  audioCtx = new (window.AudioContext||window.webkitAudioContext)();
  masterGainNode = audioCtx.createGain();
  masterGainNode.gain.value = parseFloat(masterGain.value);
  masterGainNode.connect(audioCtx.destination);
}
masterGain.addEventListener('input', ()=>{ if(masterGainNode) masterGainNode.gain.value=parseFloat(masterGain.value); });

/* ===== Build Bar (measure) ===== */
function makeSlot(root='C', chordId='maj'){
  const slot = el('div','slot');
  const chip = el('div','chip', chipText(root,chordId));
  const edit = el('div','edit');

  const r = sel(ROOTS); r.value=root;
  const c = sel(CHORDS.map(k=>({v:k.id,t:k.label}))); c.value=chordId;

  const sync=()=>{ chip.textContent=chipText(r.value,c.value); slot.dataset.root=r.value; slot.dataset.chord=c.value; };
  r.addEventListener('change', sync);
  c.addEventListener('change', sync);
  sync();

  // 칩 클릭으로 인라인 편집 토글
  chip.addEventListener('click', ()=>{
    const show = edit.style.display!=='flex';
    edit.style.display = show ? 'flex' : 'none';
    chip.style.display = show ? 'none' : '';
  });

  edit.append(r,c);
  slot.append(chip,edit);
  return slot;
}
function makeBeatRow(){
  const row = el('div','beat-row');
  const label = el('div','beat-label','1박');
  const content = el('div','beat-content');
  content.appendChild(makeSlot());   // 박당 슬롯 1개 고정
  row.append(label, content);
  return row;
}
function renumberBeatLabels(bar){
  $$('.beat-row', bar).forEach((r,i)=>{ $('.beat-label', r).textContent=`${i+1}박`; });
}
function renumberBars(){
  $$('.bar', barsWrap).forEach((b,i)=>{
    b.dataset.index=String(i);
    $('.bar-title', b).textContent=`${i+1}마디`;
  });
}
function addBar(){
  const idx = barsWrap.children.length;
  const bar = el('div','bar'); bar.dataset.index=String(idx);
  bar.dataset.beats='1';        // 1박부터
  bar.classList.add('editing'); // 생성 즉시 편집 상태

  // 헤더
  const head=el('div','bar-head');
  const title=el('div','bar-title',`${idx+1}마디`);
  const actions=el('div','bar-actions');
  const btnEdit=btn('✎','편집');
  const btnAddBeat=btn('+ 박','박 추가');
  const btnDelBeat=btn('− 박','마지막 박 삭제');
  const btnDelBar=btn('🗑 삭제','마디 삭제','danger');
  actions.append(btnEdit,btnAddBeat,btnDelBeat,btnDelBar);
  head.append(title,actions);
  bar.appendChild(head);

  // 1박만 생성
  bar.appendChild(makeBeatRow());

  // 이벤트
  btnEdit.addEventListener('click', ()=>bar.classList.toggle('editing'));
  btnAddBeat.addEventListener('click', ()=>{
    let n=+bar.dataset.beats; if(n>=4) return;
    n++; bar.dataset.beats=String(n);
    bar.appendChild(makeBeatRow());
    renumberBeatLabels(bar);
    bar.scrollIntoView({behavior:'smooth', block:'nearest', inline:'center'});
  });
  btnDelBeat.addEventListener('click', ()=>{
    let n=+bar.dataset.beats; if(n<=1) return;
    const rows = $$('.beat-row', bar);
    rows[rows.length-1].remove();
    bar.dataset.beats=String(n-1);
    renumberBeatLabels(bar);
  });
  btnDelBar.addEventListener('click', ()=>{ bar.remove(); renumberBars(); });

  barsWrap.appendChild(bar);
}

/* ===== Init: 8 bars & events ===== */
for(let i=0;i<8;i++) addBar();
addBarBtn.addEventListener('click', addBar);

tempoRange.addEventListener('input', e=>tempoNum.value=e.target.value);
tempoNum.addEventListener('input', e=>{
  const v=Math.min(220,Math.max(40,parseInt(e.target.value||'100',10)));
  tempoNum.value=v; tempoRange.value=v;
});

/* ===== Playback (4/4, tie within measure) ===== */
let isPlaying=false, curBar=0, curBeat=0, timer=null;
playBtn.addEventListener('click', start);
stopBtn.addEventListener('click', stop);

function start(){
  if(isPlaying) return;
  initAudioIfNeeded();
  isPlaying=true; curBar=0; curBeat=0; updateUI();
  const bpm=parseInt(tempoRange.value,10), beatMs=60000/bpm;
  timer=setInterval(tick, beatMs);
}
function stop(){
  if(!isPlaying) return;
  isPlaying=false;
  clearInterval(timer); timer=null;
  clearUI();
  if(nowChordEl) nowChordEl.textContent='—';
}

function tick(){
  const bars=$$('.bar', barsWrap); if(!bars.length) return;
  updateUI();

  const barEl=bars[curBar];
  const beatDur=60/parseInt(tempoRange.value,10); // sec

  // 박 하이라이트
  const beatRow=$$('.beat-row', barEl)[curBeat] || null;
  if(beatRow){
    beatRow.classList.add('active');
    setTimeout(()=>beatRow.classList.remove('active'), beatDur*1000*0.85);
  }

  // 현재/이전 코드
  const curr = chordOfBeat(barEl, curBeat);
  const prev = (curBeat>0) ? chordOfBeat(barEl, curBeat-1) : null;

  // 같은 코드면 타이(트리거 생략)
  if(!prev || prev.key !== curr.key){
    const durBeats = findSameChordSpan(barEl, curBeat, curr); // ≥1.0
    const durSecs  = Math.max(0.08, durBeats * beatDur);

    // 슬롯(칩) 하이라이트
    if(beatRow){
      const slotEl=$('.slot', beatRow);
      if(slotEl){
        slotEl.classList.add('active');
        setTimeout(()=>slotEl.classList.remove('active'), durSecs*900);
      }
    }
    if(nowChordEl) nowChordEl.textContent = chipText(curr.root, curr.chord);
    triggerChord(curr.root, curr.chord, durSecs);
  }

  // 다음 박/마디
  curBeat++;
  if(curBeat>=4){ curBeat=0; curBar++; if(curBar>=bars.length) curBar=0; }
}

/* ---- tie helpers ---- */
// 편집에서 생성되지 않은 박은 마지막 생성 박과 동일하다고 간주
function chordOfBeat(barEl, beatIdx){
  const beats = $$('.beat-row', barEl);
  const made  = parseInt(barEl.dataset.beats||'1',10);
  const idx = (beatIdx < made && beats[beatIdx]) ? beatIdx : (made-1);
  const slot = $('.slot', beats[idx]);
  const root = slot?.dataset.root || 'C';
  const chord= slot?.dataset.chord || 'maj';
  return {root, chord, key:`${root}|${chord}`};
}
function findSameChordSpan(barEl, startBeat, curr){
  let len=1.0;
  for(let b=startBeat+1;b<4;b++){
    const next=chordOfBeat(barEl,b);
    if(next.key!==curr.key) break;
    len+=1.0;
  }
  return len;
}

/* ===== UI ===== */
function updateUI(){
  const bars=$$('.bar', barsWrap);
  bars.forEach((b,i)=>b.classList.toggle('active', i===curBar));
  barNowEl.textContent=String(curBar+1);
  beatNowEl.textContent=String(curBeat+1);
}
function clearUI(){
  $$('.active', barsWrap).forEach(el=>el.classList.remove('active'));
  barNowEl.textContent='1'; beatNowEl.textContent='1';
}

/* ===== Synth ===== */
function triggerChord(rootName, chordId, duration){
  if(!audioCtx) return;
  const chord = chordById(chordId); if(!chord) return;

  let rootMidi = noteToMidi(rootName,3);
  let midiNotes = chord.iv.map(s=>rootMidi+s);
  if(Math.min(...midiNotes)<48) midiNotes=midiNotes.map(n=>n+12);

  const type = instrumentSel.value;
  const attack=parseFloat(attackNum.value);
  const release=parseFloat(releaseNum.value);

  midiNotes.forEach((m,idx)=>playTone({
    freq:midiToHz(m), type, duration,
    attack, release, detune:(idx%2===0?-4:4), pan:(idx-(midiNotes.length-1)/2)*0.18
  }));
}
function playTone({freq,type='sine',duration=0.3,attack=0.02,release=0.5,detune=0,pan=0}){
  const ctx=audioCtx, now=ctx.currentTime, t0=now, t1=t0+duration;
  const gain=ctx.createGain(), p=ctx.createStereoPanner(); p.pan.value=pan;
  gain.connect(p).connect(masterGainNode);

  const a=ctx.createOscillator(), b=ctx.createOscillator();
  [a,b].forEach(o=>{o.type=type; o.frequency.setValueAtTime(freq,t0);});
  a.detune.setValueAtTime(detune,t0); b.detune.setValueAtTime(-detune,t0);
  a.connect(gain); b.connect(gain);

  const D=0.08,S=0.7;
  gain.gain.setValueAtTime(0,t0);
  gain.gain.linearRampToValueAtTime(1.0,t0+attack);
  gain.gain.linearRampToValueAtTime(S,t0+attack+D);
  gain.gain.setValueAtTime(S,t1);
  gain.gain.linearRampToValueAtTime(0.0001,t1+release);

  a.start(t0); b.start(t0);
  const stopAt=t1+release+0.05;
  a.stop(stopAt); b.stop(stopAt);
  a.onended=()=>{ try{gain.disconnect(); p.disconnect();}catch{} };
}

/* ===== Save / Load ===== */
function collectData(){
  const bars = $$('.bar', barsWrap).map(bar=>{
    const beats = parseInt(bar.dataset.beats||'1',10);
    const rows = $$('.beat-row', bar);
    const beatsData = [];
    for(let i=0;i<beats;i++){
      const row = rows[i] || rows[rows.length-1];
      const slot = row.querySelector('.slot');
      beatsData.push({
        root:  slot?.dataset.root  || 'C',
        chord: slot?.dataset.chord || 'maj'
      });
    }
    return { beats, beatsData };
  });
  return {
    version:1,
    settings:{
      tempo:parseInt(tempoRange.value,10),
      instrument:instrumentSel.value,
      master:parseFloat(masterGain.value),
      attack:parseFloat(attackNum.value),
      release:parseFloat(releaseNum.value),
    },
    bars
  };
}
function setSlot(slotEl, root, chord){
  slotEl.dataset.root=root;
  slotEl.dataset.chord=chord;
  const chip=slotEl.querySelector('.chip');
  if(chip) chip.textContent=chipText(root,chord);
  const selects=$$('select', slotEl.querySelector('.edit'));
  if(selects[0]) selects[0].value=root;
  if(selects[1]) selects[1].value=chord;
}
function loadFromData(obj){
  if(!obj || !Array.isArray(obj.bars)) throw new Error('형식 오류');
  // settings 복원
  if(obj.settings){
    tempoRange.value=tempoNum.value = obj.settings.tempo ?? tempoRange.value;
    instrumentSel.value = obj.settings.instrument ?? instrumentSel.value;
    masterGain.value = obj.settings.master ?? masterGain.value;
    if(masterGainNode) masterGainNode.gain.value=parseFloat(masterGain.value);
    attackNum.value = obj.settings.attack ?? attackNum.value;
    releaseNum.value = obj.settings.release ?? releaseNum.value;
  }
  // bars 생성
  barsWrap.innerHTML='';
  obj.bars.forEach(data=>{
    addBar();
    const bar = barsWrap.lastElementChild;
    let target = Math.max(1, Math.min(4, parseInt(data.beats||1,10)));
    while(+bar.dataset.beats < target){
      bar.dataset.beats = String(+bar.dataset.beats + 1);
      bar.appendChild(makeBeatRow());
    }
    renumberBeatLabels(bar);
    const rows = $$('.beat-row', bar);
    for(let i=0;i<target;i++){
      const d = data.beatsData?.[i] || data.beatsData?.[data.beatsData.length-1] || {root:'C',chord:'maj'};
      setSlot(rows[i].querySelector('.slot'), d.root, d.chord);
    }
  });
  renumberBars();
  stop(); // 재생 중이면 정지 & 표시 리셋
}

/* 다운로드 */
downloadBtn.addEventListener('click', ()=>{
  const json = JSON.stringify(collectData(), null, 2);
  const blob = new Blob([json], {type:'application/json'});
  const a = document.createElement('a');
  const ts = new Date(); const pad=n=>String(n).padStart(2,'0');
  const name = `chords-${ts.getFullYear()}${pad(ts.getMonth()+1)}${pad(ts.getDate())}-${pad(ts.getHours())}${pad(ts.getMinutes())}${pad(ts.getSeconds())}.json`;
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  URL.revokeObjectURL(a.href);
  a.remove();
});

/* 불러오기 */
loadBtn.addEventListener('click', ()=>fileInput.click());
fileInput.addEventListener('change', async (e)=>{
  const f=e.target.files?.[0]; if(!f) return;
  try{
    const text = await f.text();
    const data = JSON.parse(text);
    loadFromData(data);
  }catch(err){
    alert('불러오기 실패: 유효한 JSON 파일인지 확인해 주세요.');
    console.error(err);
  }finally{
    fileInput.value='';
  }
});
