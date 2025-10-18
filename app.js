/* =============================================================
   Timing Fix: Play per-beat segments (not fixed 4 ticks)
   - Each bar is divided into `beats` equal segments.
   - Segment duration = beatDur * (4 / beats) seconds (4/4 base).
   - Ties computed across segments (even across bars).
   - UI/controls unchanged.
   ============================================================= */

const $ = sel => document.querySelector(sel);
const $$ = sel => Array.from(document.querySelectorAll(sel));
function el(name, attrs={}, ...children){
  const node = document.createElement(name);
  for(const [k,v] of Object.entries(attrs)) {
    if(k === "class") node.className = v;
    else if(k === "dataset") Object.assign(node.dataset, v);
    else if(k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for(const c of children){
    if(typeof c === "string") node.appendChild(document.createTextNode(c));
    else if(c) node.appendChild(c);
  }
  return node;
}

// ---------- Controls
const tempoNum = $("#tempoNum");
const tempoRange = $("#tempoRange");
const instSel = $("#instSel");
const masterVol = $("#masterVol");
const envA = $("#envA");
const envR = $("#envR");
const tripleMapSel = $("#tripleMapSel"); // kept for compatibility (no effect now)
const barsWrap = $("#bars");
const btnPlay = $("#btnPlay");
const btnStop = $("#btnStop");
const btnAddBar = $("#btnAddBar");
const btnSave = $("#btnSave");
const btnLoad = $("#btnLoad");
const fileLoad = $("#fileLoad");
const btnRecord = $("#btnRecord");
const downloadLink = $("#downloadLink");
const nowInfo = $("#nowInfo");
const codecNote = $("#codecNote");

// ---------- Data model
const ROOTS = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
const TYPE_LABELS = [
  ["maj","Maj (장3화음)"], ["min","Min (단3화음)"], ["7","7"],
  ["maj7","Maj7"], ["m7","m7"], ["sus2","Sus2"],
  ["sus4","Sus4"], ["dim","Dim (감7)"], ["aug","Aug (증)"]
];
function makeBeat(){ return { root:"C", type:"maj" }; }
function makeBar(){ return { beats:1, beatsData:[makeBeat()] }; }
let bars = Array.from({length:8}, makeBar);

// ---------- Audio
let audioCtx, masterGain;
let isPlaying=false, schedTimer=null, nextTime=null, beatDur=null, curBar=0, curSeg=0;
let ACTIVE_VOICES = [];
function killAllVoices(){
  const now = audioCtx ? audioCtx.currentTime : 0;
  while(ACTIVE_VOICES.length > 0){
    const v = ACTIVE_VOICES.pop();
    if (v.gain && v.gain.gain) {
      v.gain.gain.cancelScheduledValues(now);
      v.gain.gain.setValueAtTime(0, now);
    }
    try{ v.osc?.stop?.(now); }catch{}
    try{ v.osc2?.stop?.(now); }catch{}
    try{ v.noise?.stop?.(now); }catch{}
  }
}
function resetPlayhead(){
  curBar=0; curSeg=0;
  updateHighlight();
  try{
    const first = getChordAtSeg(0,0);
    if(first) nowInfo.textContent = `Now: 1마디, 1박 — ${first.root} ${first.type}`; else nowInfo.textContent = "Now: —";
  }catch{ nowInfo.textContent = "Now: —"; }
}

let mediaRecorder, chunks=[], dest;
function initAudioIfNeeded(){
  if(audioCtx) return;
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  masterGain = audioCtx.createGain();
  dest = audioCtx.createMediaStreamDestination();
  masterGain.connect(audioCtx.destination);
  masterGain.connect(dest);
  masterGain.gain.value = parseFloat(masterVol.value);

  const mimeList = ["audio/webm;codecs=opus","audio/ogg;codecs=opus"];
  let chosen="";
  for(const m of mimeList) if (MediaRecorder?.isTypeSupported?.(m)) { chosen=m; break; }
  const mimeTypeUsed = chosen || "default (브라우저 기본)";
  
  if (MediaRecorder) {
    mediaRecorder = new MediaRecorder(dest.stream, chosen ? {mimeType: chosen} : undefined);
    mediaRecorder.ondataavailable = ev => { if(ev.data && ev.data.size>0) chunks.push(ev.data); };
    mediaRecorder.onstop = () => {
      const blob = new Blob(chunks, { type: mediaRecorder.mimeType });
      chunks = [];
      const url = URL.createObjectURL(blob);
      const ts = new Date().toISOString().replace(/[:.]/g,"-");
      const ext = (mediaRecorder.mimeType||"audio/webm").split("/")[1].split(";")[0];
      
      const a = document.createElement("a");
      a.href = url;
      a.download = `sequence_${ts}.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      btnRecord.disabled = false;
      btnRecord.textContent = "음원 다운로드";
    };
  }
}

const ROOT_INDEX = Object.fromEntries(ROOTS.map((r,i)=>[r,i]));
function noteToFreq(root, octave=4){
  const idx = ROOT_INDEX[root] ?? 0;
  const midi = 12*(octave+1) + idx; // C4=60
  return 440 * Math.pow(2, (midi-69)/12);
}

function envApply(gainNode, t0, a, r, total){
  const g = gainNode.gain;
  g.cancelScheduledValues(t0);
  g.setValueAtTime(0, t0);
  g.linearRampToValueAtTime(1, t0 + a);
  g.linearRampToValueAtTime(0, t0 + total + r);
}

function playToneSynth(ctx, dest, freq, t0, duration){
  const osc1 = ctx.createOscillator();
  const osc2 = ctx.createOscillator();
  const g = ctx.createGain();
  osc1.type = instSel.value;
  osc2.type = instSel.value;
  osc1.frequency.setValueAtTime(freq, t0);
  osc2.frequency.setValueAtTime(freq*2, t0);
  osc2.detune.setValueAtTime(+7, t0);
  osc1.connect(g); osc2.connect(g); g.connect(dest);
  const A=parseFloat(envA.value), R=parseFloat(envR.value);
  envApply(g, t0, A, R, duration);
  osc1.start(t0); osc2.start(t0);
  const stopAt=t0+duration+R+0.01;
  osc1.stop(stopAt); osc2.stop(stopAt);

  if (ctx.constructor.name !== "OfflineAudioContext") {
      const voice = { gain: g, osc: osc1, osc2: osc2, disconnect: () => {
        try{osc1.disconnect();osc2.disconnect();g.disconnect();}catch{}
      }};
      ACTIVE_VOICES.push(voice);
      osc2.onended=()=>{
        voice.disconnect();
        const idx = ACTIVE_VOICES.indexOf(voice);
        if (idx > -1) ACTIVE_VOICES.splice(idx, 1);
      };
  }
}
function playPiano(ctx, dest, freq,t0,duration){
  const osc=ctx.createOscillator();
  const g=ctx.createGain();
  const lp=ctx.createBiquadFilter();
  lp.type="lowpass"; lp.frequency.setValueAtTime(2000,t0);
  osc.type="triangle"; osc.frequency.setValueAtTime(freq,t0);
  osc.connect(g); g.connect(lp); lp.connect(dest);
  const A=Math.max(0.005,parseFloat(envA.value));
  const R=Math.max(0.2,parseFloat(envR.value));
  envApply(g,t0,A,R,duration);
  osc.start(t0);
  const stopAt=t0+duration+R+0.02;
  osc.stop(stopAt);

  if (ctx.constructor.name !== "OfflineAudioContext") {
    const voice = { gain: g, osc: osc, disconnect: () => {
      try{osc.disconnect();g.disconnect();lp.disconnect();}catch{}
    }};
    ACTIVE_VOICES.push(voice);
    osc.onended=()=>{
      voice.disconnect();
      const idx = ACTIVE_VOICES.indexOf(voice);
      if (idx > -1) ACTIVE_VOICES.splice(idx, 1);
    };
  }
}
function playGuitar(ctx, dest, freq,t0,duration){
  const mixGain = ctx.createGain();
  const bp = ctx.createBiquadFilter();
  const bpGain = ctx.createGain();
  const noiseGain = ctx.createGain();
  const oscGain = ctx.createGain();
  const p = ctx.createStereoPanner();

  const buffer = ctx.createBuffer(1, ctx.sampleRate*0.2, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for(let i=0;i<data.length;i++) data[i] = (Math.random()*2-1)*Math.exp(-i/data.length*8);
  const noise = ctx.createBufferSource(); noise.buffer = buffer;

  const osc = ctx.createOscillator();
  osc.type="triangle"; osc.frequency.setValueAtTime(freq,t0);

  bp.type="bandpass"; bp.frequency.setValueAtTime(freq*2,t0); bp.Q.value=3;
  bpGain.gain.value=0.6; noiseGain.gain.value=0.3; oscGain.gain.value=0.6; mixGain.gain.value=1.0;

  noise.connect(noiseGain).connect(bp).connect(bpGain).connect(mixGain);
  osc.connect(oscGain).connect(mixGain);
  mixGain.connect(p).connect(dest);

  const A=Math.max(0.005,parseFloat(envA.value));
  const R=Math.max(0.15,parseFloat(envR.value));
  envApply(mixGain,t0,A,R,duration);
  noise.start(t0);
  noise.stop(t0+Math.min(0.05,duration*0.6));
  osc.start(t0);
  const stopAt=t0+duration+R+0.05;
  osc.stop(stopAt);

  if (ctx.constructor.name !== "OfflineAudioContext") {
    const allNodes = [mixGain,bp,bpGain,noiseGain,oscGain,p];
    const voice = { gain: mixGain, osc: osc, noise: noise, disconnect: () => {
      allNodes.forEach(n => {try{n.disconnect()}catch{}});
    }};
    ACTIVE_VOICES.push(voice);
    osc.onended=()=>{
      voice.disconnect();
      const idx = ACTIVE_VOICES.indexOf(voice);
      if (idx > -1) ACTIVE_VOICES.splice(idx, 1);
    };
  }
}
function triggerVoice(ctx, dest, root,type,t0,duration){
  const freq = noteToFreq(root,4);
  const inst = instSel.value;
  if(inst==="piano") return playPiano(ctx, dest, freq,t0,duration);
  if(inst==="guitar") return playGuitar(ctx, dest, freq,t0,duration);
  return playToneSynth(ctx, dest, freq,t0,duration);
}

// ---------- Rendering (bar UI already patched in index/style)
function render(){
  barsWrap.innerHTML = "";
  bars.forEach((bar, bIdx)=>{
    const node = $("#barTpl").content.firstElementChild.cloneNode(true);
    node.querySelector(".bar-title").textContent = `${bIdx+1}마디`;

    node.querySelector('[data-action="addBeat"]').addEventListener("click", ()=>{
      if(bar.beats>=4) return;
      bar.beats += 1;
      bar.beatsData.push({root:"C",type:"maj"});
      render();
    });
    node.querySelector('[data-action="removeBeat"]').addEventListener("click", ()=>{
      if(bar.beats<=1) return;
      bar.beats -= 1;
      bar.beatsData.pop();
      render();
    });
    node.querySelector('[data-action="deleteBar"]').addEventListener("click", ()=>{
      bars.splice(bIdx,1);
      if(!bars.length) bars.push(makeBar());
      render();
    });

    const list = node.querySelector(".beat-list");
    list.innerHTML = "";
    for(let i=0;i<bar.beats;i++){
      const row = $("#beatRowTpl").content.firstElementChild.cloneNode(true);
      row.querySelector(".beat-label").textContent = `${i+1}박`;
      const selRoot = row.querySelector(".sel-root");
      ROOTS.forEach(r=>{
        const opt = el("option",{value:r}, r);
        if(r===bar.beatsData[i].root) opt.selected = true;
        selRoot.appendChild(opt);
      });
      selRoot.addEventListener("change",(e)=> bar.beatsData[i].root = e.target.value);
      const selType = row.querySelector(".sel-type");
      TYPE_LABELS.forEach(([val, lab])=>{
        const opt = el("option",{value:val}, lab);
        if(val===bar.beatsData[i].type) opt.selected = true;
        selType.appendChild(opt);
      });
      selType.addEventListener("change",(e)=> bar.beatsData[i].type = e.target.value);
      list.appendChild(row);
    }
    barsWrap.appendChild(node);
  });
}

// ---------- Segment-based scheduler
function segCount(barIdx){ return bars[barIdx].beats; }
function segLenSeconds(barIdx){
  // base bar is 4 quarter-notes; divide equally by beats
  return beatDur * (4 / segCount(barIdx));
}
function getChordAtSeg(barIdx, segIdx){
  const bar = bars[barIdx];
  return bar.beatsData[segIdx];
}
function advanceSeg(barIdx, segIdx, add){
  let b = barIdx, s = segIdx + add;
  while (b < bars.length && s >= segCount(b)) { s -= segCount(b); b++; }
  if (b >= bars.length) return null;
  return {bar:b, seg:s};
}
function sameChord(a,b){ return a && b && a.root===b.root && a.type===b.type; }

function findSameChordSpanSegments(barIdx, segIdx){
  const here = getChordAtSeg(barIdx, segIdx);
  if(!here) return 1;
  let span = 1;
  for(let i=1;i<64;i++){
    const pos = advanceSeg(barIdx, segIdx, i);
    if(!pos) break;
    const there = getChordAtSeg(pos.bar, pos.seg);
    if(!sameChord(here, there)) break;
    span++;
  }
  return span;
}

function scheduleStart(){
  if(isPlaying) return;
  initAudioIfNeeded();
  killAllVoices();
  resetPlayhead();
  isPlaying = true;
  setTempo(parseInt(tempoRange.value,10));
  nextTime = audioCtx.currentTime;
  scheduleLoop();
}
function scheduleLoop(){
  const lookahead=0.12;
  while (nextTime < audioCtx.currentTime + lookahead) {
    if (!isPlaying) break;
    tickAt(nextTime);
    // increment by current segment length
    nextTime += segLenSeconds(curBar);
  }
  if (isPlaying) schedTimer = setTimeout(scheduleLoop, 25);
}
function scheduleStop(){
  if(!isPlaying) { $$(".beat-row.playing").forEach(n=>n.classList.remove("playing")); resetPlayhead(); return; }
  isPlaying=false;
  clearTimeout(schedTimer); schedTimer=null;
  killAllVoices();
  $$(".beat-row.playing").forEach(n=>n.classList.remove("playing"));
  resetPlayhead();
  document.dispatchEvent(new CustomEvent('playbackfinished'));
}
function tickAt(t0){
  updateHighlight();
  const beatObj = getChordAtSeg(curBar, curSeg);
  const span = findSameChordSpanSegments(curBar, curSeg);
  // Sum durations of each spanned segment (bars may differ in beats)
  let total = 0;
  for(let i=0;i<span;i++){
    const pos = advanceSeg(curBar, curSeg, i);
    if(!pos) break;
    total += segLenSeconds(pos.bar);
  }
  triggerVoice(audioCtx, masterGain, beatObj.root, beatObj.type, t0, Math.max(0.05, total));
  nowInfo.textContent = `Now: ${curBar+1}마디, ${curSeg+1}박 — ${beatObj.root} ${beatObj.type}`;

  // advance 1 segment
  curSeg++;
  if(curSeg >= segCount(curBar)){
    curSeg = 0;
    curBar++;
    if (curBar >= bars.length) {
      isPlaying = false;
      document.dispatchEvent(new CustomEvent('playbackfinished'));
    }
  }
}

function updateHighlight(){
  $$(".beat-row.playing").forEach(n=>n.classList.remove("playing"));
  const barNode = barsWrap.children[curBar];
  if(!barNode) return;
  const rows = barNode.querySelectorAll(".beat-row");
  rows[curSeg]?.classList.add("playing");
}

// ---------- Tempo & settings
function clampInt(v, lo, hi, d){
  v = parseInt(v,10);
  if(!Number.isFinite(v)) return d;
  return Math.min(hi, Math.max(lo, v));
}
function setTempo(bpm){
  bpm = clampInt(bpm, 40, 220, 100);
  tempoNum.value = bpm;
  tempoRange.value = bpm;
  beatDur = 60 / bpm;
}
tempoNum.addEventListener("change", ()=> setTempo(tempoNum.value));
tempoRange.addEventListener("input", ()=> setTempo(tempoRange.value));
masterVol.addEventListener("input", ()=>{ if(masterGain) masterGain.gain.value=parseFloat(masterVol.value); });


// ---------- Save / Load (unchanged schema)
function serialize(){
  return {
    version: "v3-segment",
    settings: {
      tempo: parseInt(tempoRange.value,10),
      instrument: instSel.value,
      volume: parseFloat(masterVol.value),
      envA: parseFloat(envA.value),
      envR: parseFloat(envR.value)
    },
    bars
  };
}
function sanitizeLoaded(data){
  const clamp=(v,lo,hi,d)=>Number.isFinite(+v)?Math.min(hi,Math.max(lo,+v)):d;
  data ||= {};
  data.settings ||= {};
  data.settings.tempo = clamp(data.settings.tempo,40,220,100);
  const okInst = new Set(["sine","triangle","square","sawtooth","piano","guitar"]);
  if(!okInst.has(data.settings.instrument)) data.settings.instrument="piano";
  data.settings.volume = clamp(data.settings.volume,0,1,0.6);
  data.settings.envA = clamp(data.settings.envA,0,0.5,0.02);
  data.settings.envR = clamp(data.settings.envR,0,1.2,0.3);
  if(!Array.isArray(data.bars) || !data.bars.length){
    data.bars = Array.from({length:8}, makeBar);
  } else {
    data.bars = data.bars.map(b=>{
      const beats = clamp(b.beats,1,4,1);
      let beatsData = Array.isArray(b.beatsData) ? b.beatsData.slice(0,beats) : [];
      while(beatsData.length<beats) beatsData.push(makeBeat());
      beatsData = beatsData.map(x=> ({
        root: ROOTS.includes(x.root)? x.root : "C",
        type: TYPE_LABELS.find(t=>t[0]===x.type)?.[0] ?? "maj"
      }));
      return { beats, beatsData };
    });
  }
  return data;
}
function applyLoaded(data){
  setTempo(data.settings.tempo);
  instSel.value = data.settings.instrument;
  masterVol.value = data.settings.volume;
  envA.value = data.settings.envA;
  envR.value = data.settings.envR;
  bars = data.bars;
  masterGain && (masterGain.gain.value = parseFloat(masterVol.value));
  render();
}
btnSave.addEventListener("click", ()=>{
  const data = serialize();
  const blob = new Blob([JSON.stringify(data,null,2)], {type:"application/json"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const ts = new Date().toISOString().replace(/[:.]/g,"-");
  a.href = url; a.download = `sequence_${ts}.json`; a.click();
  setTimeout(()=>URL.revokeObjectURL(url), 1000);
});
btnLoad.addEventListener("click", ()=> fileLoad.click());
fileLoad.addEventListener("change", async (e)=>{
  const f = e.target.files[0];
  if(!f) return;
  try{
    const text = await f.text();
    const raw = JSON.parse(text);
    const data = sanitizeLoaded(raw);
    applyLoaded(data);
  }catch(err){
    alert("JSON을 읽는 중 오류가 발생했습니다.");
    console.error(err);
  }finally{ fileLoad.value = ""; }
});

// ---------- Bars add
btnAddBar.addEventListener("click", ()=>{ bars.push(makeBar()); render(); });

// ---------- Transport
btnPlay.addEventListener("click", scheduleStart);
btnStop.addEventListener("click", scheduleStop);
btnRecord.addEventListener("click", () => {
    if (!mediaRecorder || isPlaying) return;

    btnRecord.disabled = true;
    btnRecord.textContent = "음원 생성중...";

    document.addEventListener('playbackfinished', () => {
        if (mediaRecorder.state === "recording") {
            mediaRecorder.stop();
        }
    }, { once: true });

    chunks = [];
    mediaRecorder.start();
    btnPlay.click();
});

const btnDownloadMp3 = $("#btnDownloadMp3");
btnDownloadMp3.addEventListener("click", async () => {
  if (isPlaying) {
    alert("재생 중에는 MP3를 만들 수 없습니다.");
    return;
  }
  if (typeof lamejs === "undefined") {
    alert("MP3 인코더 라이브러리를 로드하지 못했습니다.");
    return;
  }

  btnDownloadMp3.disabled = true;
  btnDownloadMp3.textContent = "MP3 생성중...";

  try {
    const buffer = await renderOffline();
    const mp3Blob = await encodeMp3(buffer);

    const url = URL.createObjectURL(mp3Blob);
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const a = document.createElement("a");
    a.href = url;
    a.download = `sequence_${ts}.mp3`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

  } catch (err) {
    console.error("MP3 생성 오류:", err);
    alert("MP3 파일을 만드는 중 오류가 발생했습니다.");
  } finally {
    btnDownloadMp3.disabled = false;
    btnDownloadMp3.textContent = "MP3 다운로드";
  }
});

async function renderOffline() {
  const bpm = clampInt(tempoNum.value, 40, 220, 100);
  const localBeatDur = 60 / bpm;
  let totalDuration = 0;
  for (const bar of bars) {
    totalDuration += localBeatDur * 4;
  }

  if (totalDuration === 0) throw new Error("연주할 내용이 없습니다.");

  const offlineCtx = new OfflineAudioContext(2, 44100 * totalDuration, 44100);
  const offlineMasterGain = offlineCtx.createGain();
  offlineMasterGain.connect(offlineCtx.destination);
  offlineMasterGain.gain.value = parseFloat(masterVol.value);

  let t0 = 0;
  for (let barIdx = 0; barIdx < bars.length; barIdx++) {
    const bar = bars[barIdx];
    for (let segIdx = 0; segIdx < bar.beats; segIdx++) {
      const beatObj = getChordAtSeg(barIdx, segIdx);
      if (!beatObj) continue;

      const prevPos = advanceSeg(barIdx, segIdx, -1);
      const prevChord = prevPos ? getChordAtSeg(prevPos.bar, prevPos.seg) : null;

      if (!sameChord(beatObj, prevChord)) {
        const span = findSameChordSpanSegments(barIdx, segIdx);
        let noteDuration = 0;
        for (let i = 0; i < span; i++) {
          const pos = advanceSeg(barIdx, segIdx, i);
          if (!pos) break;
          noteDuration += (60 / bpm) * (4 / bars[pos.bar].beats);
        }
        triggerVoice(offlineCtx, offlineMasterGain, beatObj.root, beatObj.type, t0, Math.max(0.05, noteDuration));
      }
      t0 += (60 / bpm) * (4 / bar.beats);
    }
  }
  return await offlineCtx.startRendering();
}

function encodeMp3(audioBuffer) {
  return new Promise((resolve, reject) => {
    try {
      const sampleRate = audioBuffer.sampleRate;
      const channels = audioBuffer.numberOfChannels;
      const pcm_l = audioBuffer.getChannelData(0);
      const pcm_r = channels > 1 ? audioBuffer.getChannelData(1) : pcm_l;

      const mp3encoder = new lamejs.Mp3Encoder(channels, sampleRate, 128); // 128kbps
      const mp3Data = [];

      const sampleBlockSize = 1152;
      const pcm_l_int = new Int16Array(pcm_l.length);
      const pcm_r_int = new Int16Array(pcm_r.length);

      const convert = (pcm) => {
          const int16Array = new Int16Array(pcm.length);
          for(let i = 0; i < pcm.length; i++){
              int16Array[i] = pcm[i] * 32767;
          }
          return int16Array;
      }

      const left = convert(pcm_l);
      const right = convert(pcm_r);

      for (let i = 0; i < left.length; i += sampleBlockSize) {
        const leftChunk = left.subarray(i, i + sampleBlockSize);
        const rightChunk = channels > 1 ? right.subarray(i, i + sampleBlockSize) : leftChunk;
        const mp3buf = mp3encoder.encodeBuffer(leftChunk, rightChunk);
        if (mp3buf.length > 0) {
          mp3Data.push(mp3buf);
        }
      }
      const mp3buf = mp3encoder.flush();
      if (mp3buf.length > 0) {
        mp3Data.push(mp3buf);
      }

      const blob = new Blob(mp3Data, { type: 'audio/mp3' });
      resolve(blob);
    } catch (e) {
      reject(e);
    }
  });
}


// ---------- Boot
render();
setTempo(100);