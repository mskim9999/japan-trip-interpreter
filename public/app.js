const $ = (id) => document.getElementById(id);
const SCENES = ['일반', '식당', '호텔', '교통', '쇼핑', '편의점', '관광'];
let scene = localStorage.scene || '일반';
let history = []; // 최근 대화 몇 줄
let seq = 0;
let side = 'them'; // them: 상대 말(일본어) 듣기 / me: 내 말(한국어)
let loop = localStorage.loop !== 'off'; // 계속 듣기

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
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || '서버 오류 ' + r.status);
  return r;
}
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
function logLine(who, ko, ja) {
  history.push(`${who}: ${ja}`); history = history.slice(-6);
  const row = document.createElement('div'); row.className = 'logrow';
  const b = document.createElement('b'); b.textContent = who + ' ';
  row.append(b, `${ko} · ${ja}`);
  $('log').prepend(row);
}
function showTalk() { $('empty').hidden = true; view(true); }

async function onHeard(wav) {
  const my = ++seq;
  status('알아듣는 중…');
  const { text, ko } = await (await api('/api/stt?lang=Jpn&scene=' + encodeURIComponent(scene), wav, true)).json();
  if (!text) { status(listening ? '듣는 중… (말소리를 못 찾았습니다)' : '말소리를 못 찾았습니다'); return; }
  showTalk();
  $('heard').hidden = false;
  $('heardKo').textContent = ko; $('heardJa').textContent = text;
  const hist = history.join('\n');
  logLine('상대', ko, text);
  $('cards').innerHTML = '<div class="card skeleton"></div>'.repeat(3);
  status('답변을 만드는 중…');
  const { replies } = await (await api('/api/replies', { ja: text, ko, scene, history: hist })).json();
  if (my !== seq) return; // 그사이 새 말이 들어왔으면 버림
  $('cards').innerHTML = '';
  replies.forEach((r, i) => $('cards').appendChild(cardEl(r, 'c' + (i + 1))));
  status(listening ? '듣는 중…' : '');
}

async function onMine(koText) {
  if (!koText) { status('말소리를 못 찾았습니다'); return; }
  status('일본어로 바꾸는 중…');
  const item = await (await api('/api/say', { ko: koText, scene })).json();
  showTalk();
  $('cards').querySelectorAll('.skeleton').forEach((x) => x.remove());
  $('cards').prepend(cardEl(item, 'mine'));
  logLine('나', item.ko, item.ja);
  status('');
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

// ---------- 마이크: 말이 끊기면 한 문장씩 잘라 보낸다 ----------
let ctx, stream, proc, listening = false, recSide = 'them';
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

async function micStart() {
  if (!ctx) {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const srcNode = ctx.createMediaStreamSource(stream);
    proc = ctx.createScriptProcessor(4096, 1, 1);
    proc.onaudioprocess = onAudio;
    srcNode.connect(proc); proc.connect(ctx.destination);
  }
  await ctx.resume();
  recSide = side; listening = true; speaking = false; chunks = []; pre = [];
  $('btnMic').classList.add('live'); $('icoMic').hidden = true; $('icoStop').hidden = false;
  status(side === 'me' ? '한국어로 말하세요…' : '듣는 중…');
}
function micStop() {
  listening = false; speaking = false;
  $('btnMic').classList.remove('live'); $('icoMic').hidden = false; $('icoStop').hidden = true;
  $('level').style.width = '0';
  if (ctx) ctx.suspend();
  status('');
}
function onAudio(e) {
  if (!listening || playing) return;
  const d = new Float32Array(e.inputBuffer.getChannelData(0));
  let sum = 0; for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
  const rms = Math.sqrt(sum / d.length), dur = d.length / ctx.sampleRate;
  $('level').style.width = Math.min(100, rms * 600) + '%';
  const thr = Math.max(0.012, noise * 3);
  if (!speaking) {
    noise = noise * 0.95 + rms * 0.05;
    pre.push(d); if (pre.length > 3) pre.shift();
    if (rms > thr) { speaking = true; chunks = pre.slice(); pre = []; silence = 0; voiced = dur; }
    return;
  }
  chunks.push(d);
  if (rms < thr * 0.7) silence += dur; else { silence = 0; voiced += dur; }
  const total = chunks.length * dur;
  if (silence > 0.8 || total > 15) {
    const parts = chunks, ok = voiced > 0.35;
    speaking = false; chunks = [];
    if (!ok) return;
    const wav = wavBlob(parts, ctx.sampleRate);
    if (recSide === 'me') {
      micStop(); status('알아듣는 중…');
      api('/api/stt?lang=Kor', wav, true).then((r) => r.json()).then((j) => onMine(j.text))
        .then(() => { setSide('them'); if (loop) return micStart(); }).catch(fail);
    } else {
      if (!loop) micStop();
      onHeard(wav).catch(fail);
    }
  }
}

// ---------- 버튼 ----------
function setSide(s) {
  side = s;
  $('pillThem').classList.toggle('on', s === 'them'); $('pillMe').classList.toggle('on', s === 'me');
  if (listening && recSide !== s) micStop();
}
const micError = (e) => status('마이크를 쓸 수 없습니다: ' + e.message, true);
$('pillThem').onclick = () => setSide('them');
$('pillMe').onclick = () => setSide('me');
$('btnSwap').onclick = () => setSide(side === 'them' ? 'me' : 'them');
$('btnMic').onclick = () => (listening ? micStop() : micStart().catch(micError));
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
  onMine(v).catch(fail);
};
$('show').onclick = () => ($('show').hidden = true);

// 상황 선택
function drawScene() { $('sceneBtn').textContent = scene; }
SCENES.forEach((s) => {
  const b = document.createElement('button');
  b.className = 'chip' + (s === scene ? ' on' : ''); b.textContent = s;
  b.onclick = () => {
    scene = localStorage.scene = s; drawScene(); $('scenePick').hidden = true;
    document.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c === b));
  };
  $('scenePick').appendChild(b);
});
$('sceneBtn').onclick = () => ($('scenePick').hidden = !$('scenePick').hidden);
drawScene();

// 통역 화면 / 필수 문장 화면
function view(talk) {
  $('talk').hidden = !talk; $('phrases').hidden = talk;
  $('btnStar').classList.toggle('on', !talk);
  $('title').textContent = talk ? '일본 여행 통역' : '필수 문장';
}
$('btnStar').onclick = () => view(!$('talk').hidden ? false : true);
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
