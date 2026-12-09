// 일본 여행 통역 앱 중계 서버 (추가 설치 없이 Node 18 이상에서 실행: node server.js)
const http = require('http');
const fs = require('fs');
const path = require('path');

try { process.loadEnvFile(path.join(__dirname, '.env')); } catch {}
const E = process.env;
const PORT = Number(E.PORT || 8787);
const NCP = E.NCP_CLIENT_ID && E.NCP_CLIENT_SECRET;
const STUDIO = E.CLOVA_STUDIO_API_KEY;
// Papago는 별도 상품(유료)이라 키가 따로 있을 때만 쓰고, 없으면 CLOVA Studio로 번역한다.
const PAPAGO = E.PAPAGO_CLIENT_ID && E.PAPAGO_CLIENT_SECRET;
// CLOVA Voice는 켜 두기만 해도 월 기본료가 붙으므로 CLOVA_VOICE=on 일 때만 쓴다. 꺼져 있으면 폰 내장 음성으로 읽는다.
const VOICE = NCP && E.CLOVA_VOICE === 'on';
const URLS = {
  stt: E.CSR_URL || 'https://naveropenapi.apigw.ntruss.com/recog/v1/stt',
  papago: E.PAPAGO_URL || 'https://papago.apigw.ntruss.com/nmt/v1/translation',
  tts: E.TTS_URL || 'https://naveropenapi.apigw.ntruss.com/tts-premium/v1/tts',
  studio: (E.CLOVA_STUDIO_URL || 'https://clovastudio.stream.ntruss.com/v3/chat-completions/') + (E.CLOVA_STUDIO_MODEL || 'HCX-005'),
};
const ncpHeaders = () => ({ 'X-NCP-APIGW-API-KEY-ID': E.NCP_CLIENT_ID, 'X-NCP-APIGW-API-KEY': E.NCP_CLIENT_SECRET });

async function check(r, name) {
  if (!r.ok) throw new Error(`${name} 오류 ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r;
}

async function stt(wav, lang) {
  if (!NCP) return lang === 'Kor' ? '화장실이 어디예요?' : 'お会計はご一緒でよろしいですか？';
  const r = await check(await fetch(`${URLS.stt}?lang=${lang}`, {
    method: 'POST', headers: { ...ncpHeaders(), 'Content-Type': 'application/octet-stream' }, body: wav,
  }), '음성 인식');
  return ((await r.json()).text || '').trim();
}

async function translate(text, source, target, scene) {
  if (!PAPAGO && STUDIO) {
    const names = { ja: '일본어', ko: '한국어' };
    const r = await check(await fetch(URLS.studio, {
      method: 'POST',
      headers: { Authorization: `Bearer ${STUDIO}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [
          { role: 'system', content: `${names[source]} 문장을 자연스러운 ${names[target]}로 번역한다. 입력은 일본 여행 중 점원·직원이 한 말을 음성 인식한 것이라 동음이의어를 잘못 쓴 경우가 있다(예: お持ちを お餅로). 여행 상황에 맞는 뜻으로 번역한다. [상황] 표시는 참고만 하고 번역하지 않는다. 번역문만 출력하고 설명·따옴표·원문은 붙이지 않는다.` },
          { role: 'user', content: (scene && scene !== '일반' ? `[상황: ${scene}]\n` : '') + text },
        ],
        maxTokens: 300, temperature: 0.1,
      }),
    }), '번역');
    return (await r.json()).result.message.content.trim();
  }
  if (!PAPAGO) return source === 'ja' ? '계산은 같이 하시겠어요? (시험용 예시)' : 'トイレはどこですか？';
  const r = await check(await fetch(URLS.papago, {
    method: 'POST', headers: { 'X-NCP-APIGW-API-KEY-ID': E.PAPAGO_CLIENT_ID, 'X-NCP-APIGW-API-KEY': E.PAPAGO_CLIENT_SECRET, 'Content-Type': 'application/json' },
    body: JSON.stringify({ source, target, text }),
  }), '번역');
  return (await r.json()).message.result.translatedText;
}

// HCX-005는 JSON 형식을 자주 어겨서, 답변 카드는 구조화 출력(responseFormat)을 지원하는 HCX-007로 만든다.
const JSON_MODEL = E.CLOVA_STUDIO_JSON_MODEL || 'HCX-007';
const JSON_URL = (E.CLOVA_STUDIO_URL || 'https://clovastudio.stream.ntruss.com/v3/chat-completions/') + JSON_MODEL;
const CARD = { type: 'object', properties: {
  ko: { type: 'string', description: '한국어 뜻' },
  ja: { type: 'string', description: '일본어 문장' },
  yomi: { type: 'string', description: 'ja의 읽는 법. 히라가나만, 단어 사이 띄어쓰기, 조사 は→わ へ→え を→お' },
}, required: ['ko', 'ja', 'yomi'] };
const SCHEMA_REPLIES = { type: 'object', properties: { replies: { type: 'array', minItems: 3, maxItems: 3, items: CARD } }, required: ['replies'] };
const SCHEMA_SAY = { type: 'object', properties: { ja: CARD.properties.ja, yomi: CARD.properties.yomi }, required: ['ja', 'yomi'] };

// 답변 내용은 HCX-005가 더 자연스러워 먼저 쓰고, JSON이 깨지면 HCX-007 구조화 출력으로 다시 만든다.
async function studioJson(system, user, schema, ok) {
  try { const out = await studio(system, user); if (ok(out)) return out; } catch {}
  return studio(system, user, schema);
}

async function studio(system, user, schema) {
  const r = await check(await fetch(schema ? JSON_URL : URLS.studio, {
    method: 'POST',
    headers: { Authorization: `Bearer ${STUDIO}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(schema ? {
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      maxCompletionTokens: 800, temperature: 0.3, thinking: { effort: 'none' },
      responseFormat: { type: 'json', schema },
    } : {
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      maxTokens: 700, temperature: 0.3,
    }),
  }), '답변 생성');
  const content = (await r.json()).result.message.content;
  const m = content.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('답변 생성 결과를 읽지 못했습니다: ' + content.slice(0, 200));
  return JSON.parse(m[0]);
}

// ---------- 읽는 법: 한자 읽기는 AI가 자주 틀려서 Google 로마자 표기를 히라가나로 바꿔 쓴다 ----------
const ROMA = {
  kya: 'きゃ', kyu: 'きゅ', kyo: 'きょ', gya: 'ぎゃ', gyu: 'ぎゅ', gyo: 'ぎょ', sha: 'しゃ', shu: 'しゅ', sho: 'しょ', she: 'しぇ',
  cha: 'ちゃ', chu: 'ちゅ', cho: 'ちょ', che: 'ちぇ', nya: 'にゃ', nyu: 'にゅ', nyo: 'にょ', hya: 'ひゃ', hyu: 'ひゅ', hyo: 'ひょ',
  bya: 'びゃ', byu: 'びゅ', byo: 'びょ', pya: 'ぴゃ', pyu: 'ぴゅ', pyo: 'ぴょ', mya: 'みゃ', myu: 'みゅ', myo: 'みょ', rya: 'りゃ', ryu: 'りゅ', ryo: 'りょ',
  ja: 'じゃ', ju: 'じゅ', jo: 'じょ', je: 'じぇ', shi: 'し', chi: 'ち', tsu: 'つ', ji: 'じ', fu: 'ふ', fa: 'ふぁ', fi: 'ふぃ', fe: 'ふぇ', fo: 'ふぉ',
  ti: 'てぃ', di: 'でぃ', tu: 'とぅ', du: 'どぅ', wi: 'うぃ', we: 'うぇ', wo: 'うぉ', va: 'ゔぁ', vi: 'ゔぃ', vu: 'ゔ', ve: 'ゔぇ', vo: 'ゔぉ',
};
'aiueo'.split('').forEach((v, i) => {
  ROMA[v] = 'あいうえお'[i];
  const rows = { k: 'かきくけこ', g: 'がぎぐげご', s: 'さしすせそ', z: 'ざじずぜぞ', t: 'たちつてと', d: 'だぢづでど', n: 'なにぬねの',
    h: 'はひふへほ', b: 'ばびぶべぼ', p: 'ぱぴぷぺぽ', m: 'まみむめも', r: 'らりるれろ', y: 'やいゆえよ', w: 'わううえお' };
  for (const c in rows) if (!ROMA[c + v]) ROMA[c + v] = rows[c][i];
});
function romajiToHira(src) {
  let s = src.toLowerCase().normalize('NFC')
    .replace(/[āâ]/g, 'aー').replace(/[īî]/g, 'iー').replace(/[ūû]/g, 'uー').replace(/[ēê]/g, 'eー').replace(/[ōô]/g, 'oー')
    .replace(/(\w)-(\w)/g, '$1$2');
  let out = '';
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === 'n' && s[i + 1] === "'") { out += 'ん'; i += 2; continue; }
    if (c === 'n' && !/[aiueoy]/.test(s[i + 1] || '')) { out += 'ん'; i++; continue; }
    if (/[bcdfghjkmprstvwz]/.test(c) && (s[i + 1] === c || (c === 't' && s[i + 1] === 'c'))) { out += 'っ'; i++; continue; }
    let hit = false;
    for (const len of [3, 2, 1]) {
      const k = s.slice(i, i + len);
      if (ROMA[k]) { out += ROMA[k]; i += len; hit = true; break; }
    }
    if (hit) continue;
    out += { ',': '、', '.': '。', '?': '？', '!': '！', "'": '' }[c] ?? c;
    i++;
  }
  return out.replace(/\s+/g, ' ').trim();
}
async function yomiOf(ja) {
  try {
    const r = await fetch('https://translate.googleapis.com/translate_a/single?client=gtx&sl=ja&tl=ko&dt=rm&q=' + encodeURIComponent(ja), { signal: AbortSignal.timeout(2500) });
    if (!r.ok) return null;
    const rm = ((await r.json())[0] || []).map((x) => x[3]).filter(Boolean).join(' ');
    return rm ? romajiToHira(rm) : null;
  } catch { return null; }
}
async function fixYomi(item) {
  if (item && item.ja) item.yomi = (await yomiOf(item.ja)) || item.yomi;
  return item;
}

// 글자만 받는 짧은 호출
async function chat(system, user, maxTokens) {
  const r = await check(await fetch(URLS.studio, {
    method: 'POST',
    headers: { Authorization: `Bearer ${STUDIO}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], maxTokens, temperature: 0.3 }),
  }), '답변 생성');
  return (await r.json()).result.message.content.trim();
}
// 읽는 법 붙이기: Google 로마자 표기를 먼저 쓰고, 안 된 문장만 AI에게 한 번에 묻는다
async function withYomi(list) {
  await Promise.all(list.map(async (x) => { x.yomi = (await yomiOf(x.ja)) || ''; }));
  const miss = list.filter((x) => !x.yomi);
  if (miss.length) {
    try {
      const out = (await chat('일본어 문장의 읽는 법을 적는다. ' + YOMI_RULE.replace('yomi에는 ja 문장', '각 줄에는 그 문장') + ' 입력과 같은 줄 수로, 읽는 법만 출력한다.',
        miss.map((x) => x.ja).join('\n'), 300)).split('\n').filter((l) => l.trim());
      miss.forEach((x, i) => { x.yomi = (out[i] || '').trim(); });
    } catch {}
  }
  return list;
}

const YOMI_RULE =
  'yomi에는 ja 문장 전체의 읽는 법을 히라가나로만 적는다. 한자·가타카나·숫자·영문도 모두 히라가나로 바꾼다. ' +
  '단어와 단어 사이는 한 칸 띄운다. 조사 は는 わ, へ는 え, を는 お처럼 실제 발음대로 적는다.';

// 상대 말에 질문이 여러 개 들어 있으면 질문마다 나눈다 (최대 3개). 질문이 하나 이하면 나누지 않는다.
function splitQuestions(text) {
  const parts = String(text)
    .replace(/(ですか|ますか|でしょうか|ませんか)(?=[^。？?！!\s])/g, '$1？') // 문장부호 없이 이어진 질문
    .split(/(?<=[。？?！!])|\s+/).map((s) => s.trim()).filter(Boolean);
  const qs = parts.filter((p) => /(か|？|\?)[。？?！!]*$/.test(p));
  return qs.length >= 2 ? qs.slice(0, 3) : [];
}
// 질문이 여러 개면 질문마다 답 3개씩을 동시에 만든다. 걸리는 시간은 하나일 때와 비슷하다.
async function replies(data) {
  const qs = STUDIO ? splitQuestions(data.ja) : [];
  if (!qs.length) return repliesOne(data);
  const groups = await Promise.all(qs.map(async (q) => {
    const [topic, list] = await Promise.all([
      translate(q, 'ja', 'ko', data.scene).catch(() => q),
      repliesOne({ ja: q, ko: '', scene: data.scene, history: data.history }),
    ]);
    return list.map((x) => ({ ...x, topic }));
  }));
  return groups.flat();
}

async function repliesOne({ ja, ko, scene, history }) {
  if (!STUDIO) return [
    { ko: '네, 같이 계산해 주세요', ja: 'はい、一緒でお願いします', yomi: 'はい、 いっしょで おねがいします' },
    { ko: '아니요, 따로 계산해 주세요', ja: 'いいえ、別々でお願いします', yomi: 'いいえ、 べつべつで おねがいします' },
    { ko: '카드로 계산할 수 있나요?', ja: 'カードで払えますか？', yomi: 'かーどで はらえますか？' },
  ];
  const system =
    '너는 일본을 여행 중인 한국인 여행자 본인이다. 일본인 점원·직원이 너에게 말을 했다. 여행자가 그 말에 대답으로 소리 내어 말할 일본어 문장 3개를 만든다.\n' +
    '- 1번은 긍정·수락, 2번은 거절·다른 선택, 3번은 짧은 되묻기나 추가 요청. 상황에 맞지 않으면 가장 자연스러운 서로 다른 답 3개.\n' +
    '- 일본인의 말은 음성 인식 결과라 동음이의어 오류가 있을 수 있으니 상황에 맞게 이해한다.\n' +
    '- 상대의 질문을 따라 하거나 점원 입장의 말을 하지 않는다. 예) 점원: 店内でお召し上がりですか → はい、ここで食べます / いいえ、持ち帰りでお願いします\n' +
    '- 공손한 です・ます체로, 한 문장, 되도록 짧게. 자기 행동에는 お를 붙이지 않는다(×お食べします → ○食べます).\n' +
    '- ko에는 그 답변의 한국어 뜻을 적는다.\n- ' + YOMI_RULE + '\n' +
    '- 설명 없이 JSON만 출력한다: {"replies":[{"ko":"","ja":"","yomi":""},{"ko":"","ja":"","yomi":""},{"ko":"","ja":"","yomi":""}]}';
  const user =
    `상황: ${scene || '일반'}\n` + (history ? `앞선 대화:\n${history}\n` : '') +
    `일본인이 한 말: ${ja}` + (ko ? `\n한국어 번역: ${ko}` : '');
  // 빠른 길: 읽는 법 없이 「일본어 | 한국어 뜻」 3줄만 받는다(글자 수가 줄어 빨라진다). 읽는 법은 따로 붙인다.
  try {
    const fast = system.replace(/- ko에는[\s\S]*$/, '') +
      '- 출력은 정확히 3줄. 각 줄은 「일본어 문장 | 한국어 뜻」 형식으로만 쓴다. 뜻은 반드시 한국어로 쓴다. 번호·설명·따옴표·읽는 법은 쓰지 않는다.';
    const lines = (await chat(fast, user, 220)).split('\n')
      .map((l) => l.replace(/^[\s\-*\d.)]+/, '').split('|').map((s) => s.trim().replace(/^[「"']|[」"']$/g, '')))
      .filter((p) => p.length >= 2 && /[぀-ヿ一-鿿]/.test(p[0]) && p[1]);
    if (lines.length >= 3) return withYomi(lines.slice(0, 3).map(([j, k]) => ({ ko: k, ja: j, yomi: '' })));
  } catch (e) { console.error('빠른 답변 실패:', e.message); }
  const list =(await studioJson(system, user, SCHEMA_REPLIES, (o) => Array.isArray(o.replies) && o.replies.length >= 3 && o.replies.every((x) => x && x.ja && x.ko))).replies || [];
  return Promise.all(list.slice(0, 3).map((x) => fixYomi(typeof x === 'string' ? { ko: '', ja: x, yomi: '' } : x)));
}

async function say({ ko, scene }) {
  if (!STUDIO) return { ko, ja: 'トイレはどこですか？', yomi: 'といれわ どこですか？' };
  const system =
    '너는 일본을 여행 중인 한국인 여행자의 통역 도우미다. 여행자가 한국어로 한 말을, 일본 현지에서 자연스럽고 공손한(です・ます체) 일본어 한두 문장으로 옮긴다.\n' +
    '- ' + YOMI_RULE + '\n- 설명 없이 JSON만 출력한다: {"ja":"","yomi":""}';
  try { // 빠른 길: 일본어 문장만 받고 읽는 법은 따로 붙인다
    const ja = (await chat(system.replace(/\n- [\s\S]*$/, '\n- 번역한 일본어 문장만 출력한다. 설명·따옴표·읽는 법은 쓰지 않는다.'),
      `상황: ${scene || '일반'}\n여행자가 하려는 말: ${ko}`, 150)).split('\n')[0].replace(/^[「"']|[」"']$/g, '');
    if (/[぀-ヿ一-鿿]/.test(ja)) return (await withYomi([{ ko, ja, yomi: '' }]))[0];
  } catch (e) { console.error('빠른 변환 실패:', e.message); }
  const out = await studioJson(system, `상황: ${scene || '일반'}\n여행자가 하려는 말: ${ko}`, SCHEMA_SAY, (o) => o && o.ja);
  return fixYomi({ ko, ja: out.ja, yomi: out.yomi });
}

async function tts(text) {
  if (!VOICE) return null;
  const r = await check(await fetch(URLS.tts, {
    method: 'POST', headers: { ...ncpHeaders(), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ speaker: E.TTS_SPEAKER || 'dtomoko', text, format: 'mp3', speed: E.TTS_SPEED || '1' }),
  }), '음성 합성');
  return Buffer.from(await r.arrayBuffer());
}

function readBody(req, limit = 3e6) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('요청이 너무 큽니다')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const PUB = path.join(__dirname, 'public');

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  try {
    if (url.pathname.startsWith('/api/')) {
      // 화면을 다른 주소(GitHub Pages)에 올려도 이 서버를 부를 수 있게 한다. 접근은 APP_PIN으로 막는다.
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'x-pin, content-type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      if (E.APP_PIN && req.headers['x-pin'] !== E.APP_PIN) return json(401, { error: '비밀번호가 필요합니다' });
      if (url.pathname === '/api/status') return json(200, { ncp: !!NCP, studio: !!STUDIO, papago: !!PAPAGO, voice: !!VOICE });
      if (req.method !== 'POST') return json(405, { error: 'POST만 됩니다' });
      const body = await readBody(req);
      if (url.pathname === '/api/stt') {
        const lang = url.searchParams.get('lang') === 'Kor' ? 'Kor' : 'Jpn';
        const text = await stt(body, lang);
        const ko = text && lang === 'Jpn' ? await translate(text, 'ja', 'ko', url.searchParams.get('scene') || '') : '';
        return json(200, { text, ko });
      }
      const data = JSON.parse(body.toString('utf8') || '{}');
      if (url.pathname === '/api/translate') {
        const toKo = data.target !== 'ja';
        return json(200, { text: await translate(String(data.text || '').slice(0, 500), toKo ? 'ja' : 'ko', toKo ? 'ko' : 'ja', data.scene) });
      }
      if (url.pathname === '/api/replies') return json(200, { replies: await replies(data) });
      if (url.pathname === '/api/say') return json(200, await say(data));
      if (url.pathname === '/api/tts') {
        const mp3 = await tts(String(data.text || '').slice(0, 500));
        if (!mp3) return json(503, { error: '음성 합성 키가 없습니다' });
        res.writeHead(200, { 'Content-Type': 'audio/mpeg' }); return res.end(mp3);
      }
      return json(404, { error: '없는 주소' });
    }
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const file = path.join(PUB, rel);
    if (!file.startsWith(PUB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    console.error(e.message);
    if (!res.headersSent) json(500, { error: e.message });
  }
}).listen(PORT, () => {
  console.log(`통역 앱 서버: http://localhost:${PORT}`);
  console.log(`네이버 클라우드 키: ${NCP ? '있음' : '없음(시험용 예시로 동작)'} / CLOVA Studio 키: ${STUDIO ? '있음' : '없음(시험용 예시로 동작)'}`);
});
