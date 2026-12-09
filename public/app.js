const $ = (id) => document.getElementById(id);
const SCENES = ['일반', '식당', '호텔', '교통', '쇼핑', '편의점', '관광'];
let scene = localStorage.scene || '일반';
let talk = [];        // 최근 대화 몇 줄 (답변을 만들 때 참고)
let seq = 0;          // 확정된 말의 순번
let iseq = 0, itimer; // 말하는 도중 번역의 순번
let current = null;   // 아래 칸에 크게 띄운 일본어 문장
let hasReplies = false;

// 주소 끝에 #server=https://… 를 붙여 열면 서버 주소를 저장한다 (GitHub Pages에서 쓸 때)
const hash = new URLSearchParams(location.hash.slice(1));
if (hash.get('server')) { localStorage.server = hash.get('server'); location.hash = ''; }
const apiBase = () => (localStorage.server || '').trim().replace(/\/+$/, '');

// ---------- 서버 호출 ----------
async function api(path, body, isAudio) {
  const headers = { 'x-pin': localStorage.pin || '' };
  if (!isAudio) headers['Content-Type'] = 'application/json';
  let r;
  try {
    r = await fetch(apiBase() + path, { method: 'POST', headers, body: isAudio ? body : JSON.stringify(body) });
  } catch {
    throw new Error('서버에 연결하지 못했습니다. ⚙에서 서버 주소를 확인하세요');
  }
  if (r.status === 401) { openSettings(); throw new Error('앱 비밀번호가 맞지 않습니다. ⚙에서 입력하세요'); }
  if (r.status === 405 || r.status === 404) throw new Error('서버 주소가 비었거나 틀렸습니다. ⚙에서 서버 주소를 넣으세요');
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || '서버 오류 ' + r.status);
  return r;
}
const post = async (path, body) => (await api(path, body)).json();
function status(msg, err) { $('status').textContent = msg || ''; $('status').className = err ? 'err' : ''; }
const fail = (e) => status(e.message, true);

// ---------- 화면 ----------
function setText(el, text, extra) {
  const n = [...text].length;
  el.textContent = text;
  el.className = 'text' + (n <= 10 ? '' : n <= 24 ? ' s2' : n <= 50 ? ' s3' : ' s4') + (extra ? ' ' + extra : '');
}
function showJa(item) { // 아래 칸: 일본어 문장 + 한글 발음
  current = item;
  setText($('themText'), item.ja);
  $('themHan').textContent = item.yomi ? kanaToHangul(item.yomi) : '';
  $('btnPlay').hidden = false;
}
function remember(who, ja) { talk.push(`${who}: ${ja}`); talk = talk.slice(-6); }
function openSheet() { $('sheet').hidden = false; $('btnReplies').hidden = true; }
function closeSheet() { $('sheet').hidden = true; $('btnReplies').hidden = !hasReplies; }

function cardEl(item, cls) {
  const el = document.createElement('div');
  el.className = 'card ' + (cls || '');
  const t = document.createElement('div'); t.className = 't';
  [['han', kanaToHangul(item.yomi)], ['ja', item.ja], ['ko', item.ko]].forEach(([c, text]) => {
    const d = document.createElement('div'); d.className = c; d.textContent = text || ''; t.appendChild(d);
  });
  const play = document.createElement('button'); play.className = 'play'; play.textContent = '🔊';
  play.onclick = (e) => { e.stopPropagation(); speak(item.ja); };
  el.append(t, play);
  el.onclick = () => { // 고른 답을 크게 띄운다
    setText($('meText'), item.ko); showJa(item); remember('나', item.ja);
    closeSheet(); $('phrases').hidden = true; status('');
  };
  return el;
}

// 말하는 도중: 들리는 대로 보여 주고, 잠깐 멈출 때마다 번역을 갱신한다
function onInterim(who, text) {
  if (who === 'them') { setText($('themText'), text); $('themHan').textContent = ''; $('btnPlay').hidden = true; }
  else setText($('meText'), text);
  const my = ++iseq;
  clearTimeout(itimer);
  itimer = setTimeout(async () => {
    try {
      const { text: out } = await post('/api/translate', { text, target: who === 'them' ? 'ko' : 'ja', scene });
      if (my !== iseq) return;
      if (who === 'them') setText($('meText'), out, 'wait'); else { setText($('themText'), out, 'wait'); $('themHan').textContent = ''; }
    } catch {}
  }, 350);
}
function stopInterim() { iseq++; clearTimeout(itimer); }

// 상대 말이 끝났을 때: 번역과 답변 3개를 동시에 만든다
async function finishThem(ja, koKnown) {
  stopInterim();
  const my = ++seq;
  setText($('themText'), ja); $('themHan').textContent = ''; $('btnPlay').hidden = true; current = null;
  const past = talk.join('\n');
  remember('상대', ja);
  hasReplies = false;
  $('cards').innerHTML = '<div class="card skeleton"></div>'.repeat(3);
  openSheet(); status('답변을 만드는 중…');
  const tr = koKnown ? Promise.resolve({ text: koKnown }) : post('/api/translate', { text: ja, target: 'ko', scene });
  tr.then(({ text }) => { if (my === seq) setText($('meText'), text); }).catch(fail);
  const { replies } = await post('/api/replies', { ja, ko: koKnown || '', scene, history: past });
  if (my !== seq) return;
  $('cards').innerHTML = '';
  replies.forEach((r, i) => $('cards').appendChild(cardEl(r, 'c' + (i + 1))));
  hasReplies = true; status('');
}

// 내 말이 끝났을 때: 일본어와 한글 발음으로 바꾼다
async function finishMe(ko) {
  stopInterim();
  const my = ++seq;
  setText($('meText'), ko); closeSheet(); status('일본어로 바꾸는 중…');
  const item = await post('/api/say', { ko, scene });
  if (my !== seq) return;
  showJa(item); remember('나', item.ja); status('');
}

// ---------- 소리 내기 ----------
let playing = false;
async function speak(text) {
  playing = true;
  try {
    const r = await api('/api/tts', { text });
    const audio = new Audio(URL.createObjectURL(await r.blob()));
    await new Promise((res, rej) => { audio.onended = res; audio.onerror = rej; audio.play().catch(rej); });
  } catch {
    if ('speechSynthesis' in window) { // 서버 음성이 없으면 폰 내장 일본어 음성
      await new Promise((res) => {
        const u = new SpeechSynthesisUtterance(text); u.lang = 'ja-JP'; u.rate = 0.9;
        u.onend = u.onerror = res; speechSynthesis.speak(u);
      });
    }
  }
  setTimeout(() => (playing = false), 300);
}

// ---------- 듣기 ①: 실시간 인식 (말하는 도중에 글자가 나온다) ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let useSR = !!SR;
let rec = null, who = null;
const micBtn = (w) => $(w === 'them' ? 'micThem' : 'micMe');

function startSR(w) {
  const r = (rec = new SR());
  r.lang = w === 'them' ? 'ja-JP' : 'ko-KR';
  r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
  let last = '', done = false, err = '';
  const finish = (text) => (w === 'them' ? finishThem(text) : finishMe(text)).catch(fail);
  r.onresult = (e) => {
    let t = '', fin = true;
    for (const res of e.results) { t += res[0].transcript; if (!res.isFinal) fin = false; }
    last = t.trim();
    if (!last) return;
    if (fin) { done = true; finish(last); } else onInterim(w, last);
  };
  r.onerror = (e) => { err = e.error; };
  r.onend = () => {
    if (rec !== r) return;
    rec = null; who = null; micBtn(w).classList.remove('live');
    if (done) return;
    if (last) return finish(last);
    if (err === 'not-allowed' || err === 'service-not-allowed') status('마이크 사용을 허용해 주세요', true);
    else if (err && err !== 'no-speech' && err !== 'aborted') { useSR = false; status('실시간 인식을 쓸 수 없어 일반 인식으로 바꿨습니다. 마이크를 다시 눌러 주세요', true); }
    else status('말소리를 못 찾았습니다');
  };
  r.start();
}

// ---------- 듣기 ②: 일반 인식 (말이 끝나면 통째로 서버에 보낸다) ----------
let ctx, proc, vadOn = false;
let speaking = false, chunks = [], pre = [], silence = 0, voiced = 0, noise = 0.005;

function wavBlob(parts, inRate) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const all = new Float32Array(total); let o = 0;
  parts.forEach((p) => { all.set(p, o); o += p.length; });
  const ratio = inRate / 16000, n = Math.floor(total / ratio);
  const buf = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (pos, s) => [...s].forEach((c, i) => buf.setUint8(pos + i, c.charCodeAt(0)));
  str(0, 'RIFF'); buf.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); buf.setUint32(16, 16, true);
  buf.setUint16(20, 1, true); buf.setUint16(22, 1, true); buf.setUint32(24, 16000, true);
  buf.setUint32(28, 32000, true); buf.setUint16(32, 2, true); buf.setUint16(34, 16, true);
  str(36, 'data'); buf.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio), b = Math.max(a + 1, Math.floor((i + 1) * ratio));
    let s = 0; for (let j = a; j < b; j++) s += all[j];
    s = Math.max(-1, Math.min(1, s / (b - a)));
    buf.setInt16(44 + i * 2, s * 32767, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}
async function startVAD() {
  if (!ctx) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const srcNode = ctx.createMediaStreamSource(stream);
    proc = ctx.createScriptProcessor(4096, 1, 1);
    proc.onaudioprocess = onAudio;
    srcNode.connect(proc); proc.connect(ctx.destination);
  }
  await ctx.resume();
  vadOn = true; speaking = false; chunks = []; pre = [];
}
function stopVAD() { vadOn = false; speaking = false; if (ctx) ctx.suspend(); }
function onAudio(e) {
  if (!vadOn || playing) return;
  const d = new Float32Array(e.inputBuffer.getChannelData(0));
  let sum = 0; for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
  const rms = Math.sqrt(sum / d.length), dur = d.length / ctx.sampleRate;
  const thr = Math.max(0.012, noise * 3);
  if (!speaking) {
    noise = noise * 0.95 + rms * 0.05;
    pre.push(d); if (pre.length > 3) pre.shift();
    if (rms > thr) { speaking = true; chunks = pre.slice(); pre = []; silence = 0; voiced = dur; }
    return;
  }
  chunks.push(d);
  if (rms < thr * 0.7) silence += dur; else { silence = 0; voiced += dur; }
  if (silence > 0.8 || chunks.length * dur > 15) {
    const parts = chunks, ok = voiced > 0.35, w = who;
    speaking = false; chunks = [];
    if (!ok) return;
    stopAll(); status('알아듣는 중…');
    const wav = wavBlob(parts, ctx.sampleRate);
    const q = w === 'them' ? '/api/stt?lang=Jpn&scene=' + encodeURIComponent(scene) : '/api/stt?lang=Kor';
    api(q, wav, true).then((r) => r.json()).then((j) => {
      if (!j.text) return status('말소리를 못 찾았습니다');
      return w === 'them' ? finishThem(j.text, j.ko) : finishMe(j.text);
    }).catch(fail);
  }
}

// ---------- 마이크 버튼 ----------
function stopAll() {
  if (rec) { const r = rec; rec = null; r.onend = null; try { r.abort(); } catch {} }
  stopVAD();
  $('micThem').classList.remove('live'); $('micMe').classList.remove('live');
  who = null;
}
async function start(w) {
  stopAll(); stopInterim();
  who = w; micBtn(w).classList.add('live'); closeSheet();
  status(w === 'them' ? '상대 말을 듣는 중…' : '한국어로 말하세요…');
  try { if (useSR) startSR(w); else await startVAD(); }
  catch (e) { stopAll(); status('마이크를 쓸 수 없습니다: ' + e.message, true); }
}
$('micThem').onclick = () => (who === 'them' ? (stopAll(), status('')) : start('them'));
$('micMe').onclick = () => (who === 'me' ? (stopAll(), status('')) : start('me'));
$('btnPlay').onclick = () => current && speak(current.ja);
$('btnReplies').onclick = openSheet;
$('sheetClose').onclick = closeSheet;

$('btnType').onclick = () => {
  const open = $('typeForm').hidden;
  $('typeForm').hidden = !open;
  if (open) $('typeInput').focus();
};
$('typeForm').onsubmit = (e) => {
  e.preventDefault();
  const v = $('typeInput').value.trim(); if (!v) return;
  $('typeInput').value = ''; $('typeInput').blur(); $('typeForm').hidden = true;
  finishMe(v).catch(fail);
};

// 상황 선택
SCENES.forEach((s) => {
  const b = document.createElement('button');
  b.className = 'chip' + (s === scene ? ' on' : ''); b.textContent = s;
  b.onclick = () => {
    scene = localStorage.scene = s; $('sceneBtn').textContent = s; $('scenePick').hidden = true;
    document.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c === b));
  };
  $('scenePick').appendChild(b);
});
$('sceneBtn').textContent = scene;
$('sceneBtn').onclick = () => ($('scenePick').hidden = !$('scenePick').hidden);

// 필수 문장
$('btnStar').onclick = () => ($('phrases').hidden = false);
$('phrasesClose').onclick = () => ($('phrases').hidden = true);
for (const g in PHRASES) {
  const h = document.createElement('div'); h.className = 'group'; h.textContent = g;
  $('phraseList').appendChild(h);
  PHRASES[g].forEach(([ko, ja, yomi]) => $('phraseList').appendChild(cardEl({ ko, ja, yomi })));
}

// 설정
function openSettings() {
  $('setServer').value = localStorage.server || ''; $('setPin').value = localStorage.pin || '';
  $('settings').hidden = false;
}
$('btnGear').onclick = openSettings;
$('setCancel').onclick = () => ($('settings').hidden = true);
$('setForm').onsubmit = (e) => {
  e.preventDefault();
  localStorage.server = $('setServer').value.trim(); localStorage.pin = $('setPin').value;
  $('settings').hidden = true; status('저장했습니다');
};

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (!window.isSecureContext) status('주의: https 주소로 열어야 마이크를 쓸 수 있습니다', true);
else if (location.hostname.endsWith('github.io') && !apiBase()) { status('⚙에서 서버 주소와 비밀번호를 넣으세요', true); openSettings(); }
