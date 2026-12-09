const $ = (id) => document.getElementById(id);
const SCENES = ['일반', '식당', '호텔', '교통', '쇼핑', '편의점', '관광'];
let scene = localStorage.scene || '일반';
let talk = [];        // 최근 대화 몇 줄 (답변을 만들 때 참고)
let seq = 0;          // 확정된 말의 순번
let side = 'them';    // them: 상대 말(일본어) 듣기 / me: 내 말(한국어)
let loop = localStorage.loop === 'on'; // 계속 듣기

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
function cardEl(item, cls) {
  const el = document.createElement('div');
  el.className = 'card ' + (cls || '');
  const t = document.createElement('div'); t.className = 't';
  [['han', kanaToHangul(item.yomi)], ['ko', item.ko], ['ja', item.ja]].forEach(([c, text]) => {
    const d = document.createElement('div'); d.className = c; d.textContent = text || ''; t.appendChild(d);
  });
  const a = document.createElement('div'); a.className = 'a';
  const play = document.createElement('button'); play.textContent = '🔊'; play.onclick = () => speak(item.ja);
  const show = document.createElement('button'); show.textContent = '👁';
  show.onclick = () => { $('showJa').textContent = item.ja; $('show').hidden = false; };
  a.append(play, show); el.append(t, a);
  return el;
}
function remember(who, ja) { talk.push(`${who}: ${ja}`); talk = talk.slice(-6); }

// 대화 기록: 문장마다 한 칸씩 아래로 쌓인다. 지난 문장은 지워지지 않는다.
let live = null; // 지금 말하는 중인 칸
function entry(who) {
  $('empty').hidden = true; view(true);
  const el = document.createElement('div'); el.className = 'entry ' + who;
  const lab = document.createElement('div'); lab.className = 'lab'; lab.textContent = who === 'them' ? '상대' : '나';
  const ko = document.createElement('div'); ko.className = 'eko';
  const ja = document.createElement('div'); ja.className = 'eja';
  el.append(lab, ko, ja);
  $('feed').appendChild(el);
  while ($('feed').children.length > 40) $('feed').firstChild.remove();
  return { el, ko, ja, who, final: false };
}
function put(node, text, wait) { node.textContent = text; node.classList.toggle('wait', !!wait); }
function toBottom() { const t = $('talk'); t.scrollTop = t.scrollHeight; }
const openEntry = (who) => (live && live.who === who && !live.final ? live : entry(who));

// 말하는 도중 번역: 멈추기를 기다리지 않고, 앞 번역이 끝나는 대로 가장 최근 글자를 바로 번역한다
let tBusy = false, tNext = null;
function translateLive(e, text) { tNext = { e, text }; pump(); }
async function pump() {
  if (tBusy || !tNext) return;
  const { e, text } = tNext; tNext = null; tBusy = true;
  try {
    const { text: out } = await post('/api/translate', { text, target: e.who === 'them' ? 'ko' : 'ja', scene });
    if (!e.final) { put(e.who === 'them' ? e.ko : e.ja, out, true); toBottom(); }
  } catch {}
  tBusy = false; pump();
}
// 상대가 문장을 끊어 말하면(앞 문장이 끝나고 4초 안에 다시 말하면) 같은 칸에 이어 붙인다
const MERGE_MS = 4000;
let lastThem = null; // 방금 끝난 상대 문장 { e, ja, t }
const liveThem = () => live && live.who === 'them' && !live.final;
function resume(startedAt) {
  if (liveThem() || !lastThem || (startedAt || Date.now()) - lastThem.t > MERGE_MS) return null;
  const e = lastThem.e; e.base = lastThem.ja; e.final = false; lastThem = null;
  seq++; talk.pop(); // 앞 문장만으로 만들던 답변은 버린다
  return e;
}
function onInterim(who, text) {
  if (who === 'them') live = resume() || openEntry('them'); else live = openEntry('me');
  const full = live.base ? live.base + ' ' + text : text;
  if (who === 'them') { put(live.ja, full); if (!live.ko.textContent) put(live.ko, '…', true); }
  else put(live.ko, full);
  translateLive(live, full); toBottom();
}
function stopInterim() { tNext = null; if (live) live.final = true; live = null; }

// 상대 말이 끝났을 때: 번역과 답변 3개를 동시에 만든다. 번역은 그 문장 칸에 그대로 남는다.
async function finishThem(ja, koKnown, startedAt) {
  const e = resume(startedAt) || openEntry('them'); e.final = true; live = null; tNext = null;
  if (e.base) { ja = e.base + ' ' + ja; koKnown = ''; e.base = ''; } // 앞 문장과 합친 전체로 번역·답변한다
  const my = ++seq, ver = (e.ver = (e.ver || 0) + 1);
  put(e.ja, ja);
  if (koKnown) put(e.ko, koKnown);
  else if (!e.ko.textContent || e.ko.textContent === '…') put(e.ko, '번역 중…', true);
  else put(e.ko, e.ko.textContent, true); // 도중 번역이 있으면 흐리게 그대로 둔다
  lastThem = { e, ja, t: Date.now() };
  const past = talk.join('\n');
  remember('상대', ja);
  $('cards').innerHTML = '<div class="card skeleton"></div>'.repeat(3);
  status('답변을 만드는 중…'); toBottom();
  if (!koKnown) post('/api/translate', { text: ja, target: 'ko', scene }).then(({ text }) => { if (e.ver === ver && e.final) put(e.ko, text); }).catch(fail);
  const { replies } = await post('/api/replies', { ja, ko: koKnown || '', scene, history: past });
  if (my !== seq) return; // 그사이 새 문장이 끝났으면 새 문장의 답변만 보여 준다
  $('cards').innerHTML = '';
  // 상대 말에 질문이 여러 개면: 위에 질문 목록(누르면 그 질문의 답만 보임, 다시 누르면 전체), 아래에 질문별 답 3개
  const topics = [...new Set(replies.map((r) => r.topic || ''))];
  if (topics.length < 2) replies.forEach((r, i) => $('cards').appendChild(cardEl(r, 'c' + ((i % 3) + 1))));
  else {
    const btns = [], groups = [];
    let picked = -1;
    const draw = () => {
      btns.forEach((b, i) => b.classList.toggle('on', i === picked));
      groups.forEach((g, i) => { g.hidden = picked >= 0 && i !== picked; g.firstChild.hidden = picked >= 0; });
      toBottom();
    };
    topics.forEach((t, i) => {
      const b = document.createElement('button'); b.className = 'qbtn'; b.textContent = t;
      b.onclick = () => { picked = picked === i ? -1 : i; draw(); };
      btns.push(b); $('cards').appendChild(b);
    });
    topics.forEach((t) => {
      const g = document.createElement('div'); g.className = 'qgroup';
      const h = document.createElement('div'); h.className = 'topic'; h.textContent = t;
      g.appendChild(h);
      replies.filter((r) => (r.topic || '') === t).forEach((r, k) => g.appendChild(cardEl(r, 'c' + ((k % 3) + 1))));
      groups.push(g); $('cards').appendChild(g);
    });
  }
  status(who ? '듣는 중…' : ''); toBottom();
}

// 내 말이 끝났을 때: 그 칸에 일본어와 한글 발음 카드를 붙인다
async function finishMe(ko) {
  const e = openEntry('me'); e.final = true; live = null; tNext = null; lastThem = null;
  const my = ++seq;
  put(e.ko, ko);
  $('cards').innerHTML = '';
  status('일본어로 바꾸는 중…'); toBottom();
  const item = await post('/api/say', { ko, scene });
  e.ko.remove(); e.ja.remove();
  e.el.appendChild(cardEl(item, 'mine'));
  remember('나', item.ja);
  if (my === seq) status('');
  toBottom();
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
let rec = null, who = null; // who: 지금 듣고 있는 쪽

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
    rec = null;
    if (!done && last) { done = true; finish(last); }
    const quiet = !err || err === 'no-speech';
    if (w === 'them' && loop && quiet && !playing && !r.manual) return startSR(w); // 계속 듣기
    micOff();
    if (w === 'me' && done) setSide('them');
    if (done || r.manual) return status(done ? $('status').textContent : '');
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
function onAudio(e) {
  if (!vadOn || playing) return;
  const d = new Float32Array(e.inputBuffer.getChannelData(0));
  let sum = 0; for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
  const rms = Math.sqrt(sum / d.length), dur = d.length / ctx.sampleRate;
  $('level').style.width = Math.min(100, rms * 600) + '%';
  const thr = Math.max(0.012, noise * 3);
  if (!speaking) {
    noise = noise * 0.95 + rms * 0.05;
    pre.push(d); if (pre.length > 3) pre.shift();
    if (rms > thr) { speaking = true; speechStart = Date.now(); chunks = pre.slice(); pre = []; silence = 0; voiced = dur; }
    return;
  }
  chunks.push(d);
  if (rms < thr * 0.7) silence += dur; else { silence = 0; voiced += dur; }
  if (silence > 0.8 || chunks.length * dur > 15) flushVAD(false);
}
let speechStart = 0;
function flushVAD(manual) { // 지금까지 녹음한 말을 서버로 보낸다
  const parts = chunks, ok = voiced > (manual ? 0.15 : 0.35), w = who, started = speechStart;
  speaking = false; chunks = [];
  if (manual || !(w === 'them' && loop)) micOff();
  if (!ok) { if (manual) status(''); return; }
  status('알아듣는 중…');
  const wav = wavBlob(parts, ctx.sampleRate);
  const q = w === 'them' ? '/api/stt?lang=Jpn&scene=' + encodeURIComponent(scene) : '/api/stt?lang=Kor';
  api(q, wav, true).then((r) => r.json()).then((j) => {
    if (!j.text) return status(who ? '듣는 중… (말소리를 못 찾았습니다)' : '말소리를 못 찾았습니다');
    if (w === 'them') return finishThem(j.text, j.ko, started);
    return finishMe(j.text).then(() => setSide('them'));
  }).catch(fail);
}

// ---------- 마이크 버튼 ----------
function micOff() {
  if (rec) { const r = rec; rec = null; r.onend = null; try { r.abort(); } catch {} }
  vadOn = false; speaking = false; if (ctx) ctx.suspend();
  who = null;
  $('btnMic').classList.remove('live'); $('icoMic').hidden = false; $('icoStop').hidden = true;
  $('level').style.width = '0';
}
function micStop() { // 듣는 도중에 누르면: 거기까지 들은 말로 번역하고 답변을 만든다
  if (rec) {
    const r = rec; r.manual = true;
    $('btnMic').classList.remove('live'); $('icoMic').hidden = false; $('icoStop').hidden = true;
    status('마무리하는 중…');
    try { r.stop(); } catch {}
    setTimeout(() => { if (rec === r && r.onend) r.onend(); }, 2500); // 인식기가 끝났다고 알려 주지 않을 때
    return;
  }
  if (vadOn && speaking && chunks.length) return flushVAD(true);
  micOff(); status('');
}
async function micOn() {
  micOff(); stopInterim();
  who = side;
  $('btnMic').classList.add('live'); $('icoMic').hidden = true; $('icoStop').hidden = false;
  status(side === 'me' ? '한국어로 말하세요…' : '듣는 중…');
  try { if (useSR) startSR(side); else await startVAD(); }
  catch (e) { micOff(); status('마이크를 쓸 수 없습니다: ' + e.message, true); }
}
function setSide(s) {
  side = s;
  $('pillThem').classList.toggle('on', s === 'them'); $('pillMe').classList.toggle('on', s === 'me');
  if (s === 'me') lastThem = null;
  if (who && who !== s) { micOff(); status(''); }
}
$('pillThem').onclick = () => setSide('them');
$('pillMe').onclick = () => setSide('me');
$('btnSwap').onclick = () => setSide(side === 'them' ? 'me' : 'them');
$('btnMic').onclick = () => (who ? micStop() : micOn());
function setLoop(v) { loop = v; localStorage.loop = v ? 'on' : 'off'; $('btnLoop').classList.toggle('on', v); }
$('btnLoop').onclick = () => setLoop(!loop);
setLoop(loop);

$('btnType').onclick = () => {
  const open = $('typeForm').hidden;
  $('typeForm').hidden = !open; $('btnType').classList.toggle('on', open);
  if (open) $('typeInput').focus();
};
$('typeForm').onsubmit = (e) => {
  e.preventDefault();
  const v = $('typeInput').value.trim(); if (!v) return;
  $('typeInput').value = ''; $('typeInput').blur();
  finishMe(v).catch(fail);
};
$('show').onclick = () => ($('show').hidden = true);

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

// 통역 화면 / 필수 문장 화면
function view(isTalk) {
  $('talk').hidden = !isTalk; $('phrases').hidden = isTalk;
  $('btnStar').classList.toggle('on', !isTalk);
  $('title').textContent = isTalk ? '일본 여행 통역' : '필수 문장';
}
$('btnStar').onclick = () => view($('talk').hidden);
for (const g in PHRASES) {
  const h = document.createElement('div'); h.className = 'group'; h.textContent = g;
  $('phrases').appendChild(h);
  PHRASES[g].forEach(([ko, ja, yomi]) => $('phrases').appendChild(cardEl({ ko, ja, yomi })));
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
