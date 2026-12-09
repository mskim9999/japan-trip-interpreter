// 히라가나·가타카나 읽기 → 한글 발음(들리는 대로) 변환
// 규칙: 어두 か·た·ぱ행은 ㅋ·ㅌ·ㅍ, 어중은 ㄲ·ㄸ·ㅃ / 장음은 "-" / っ·ん은 받침
(function (root) {
  const ROWS = {
    '': 'あいうえお', k: 'かきくけこ', g: 'がぎぐげご', s: 'さしすせそ', z: 'ざじずぜぞ',
    t: 'たちつてと', d: 'だぢづでど', n: 'なにぬねの', h: 'はひふへほ', b: 'ばびぶべぼ',
    p: 'ぱぴぷぺぽ', m: 'まみむめも', r: 'らりるれろ',
  };
  const BASE = {};
  for (const c in ROWS) [...ROWS[c]].forEach((ch, i) => (BASE[ch] = [c, 'aiueo'[i]]));
  Object.assign(BASE, {
    ち: ['ch', 'i'], つ: ['ts', 'u'], じ: ['j', 'i'], ぢ: ['j', 'i'], づ: ['z', 'u'],
    や: ['y', 'a'], ゆ: ['y', 'u'], よ: ['y', 'o'], わ: ['w', 'a'], を: ['', 'o'], ゔ: ['b', 'u'],
  });
  const SMALL_Y = { ゃ: 'a', ゅ: 'u', ょ: 'o' };
  const SMALL_V = { ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o' };
  // 초성: [어두, 어중]
  const CHO = {
    '': [11, 11], k: [15, 1], g: [0, 0], s: [9, 9], z: [12, 12], j: [12, 12], t: [16, 4],
    ch: [14, 13], ts: [14, 13], d: [3, 3], n: [2, 2], h: [18, 18], b: [7, 7], p: [17, 8],
    m: [6, 6], r: [5, 5], y: [11, 11], w: [11, 11],
  };
  const JUNG = { a: 0, i: 20, u: 13, e: 5, o: 8, ya: 2, yu: 17, yo: 12, ye: 7, wa: 9, wi: 16, we: 15, wo: 14, eu: 18 };
  const PUNCT = { '、': ', ', '。': '. ', '？': '?', '！': '!', '　': ' ', '・': ' ', '「': '"', '」': '"' };

  function toHira(s) {
    return s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  }

  function kanaToHangul(input) {
    const src = toHira(String(input || '')).replace(/(こんにち|こんばん)は/g, '$1わ').replace(/(^|\s)は(?=\s|$)/g, '$1わ').replace(/(^|\s)へ(?=\s|$)/g, '$1え');
    const chars = [...src];
    const out = []; // {i,m,f,c,bv} 또는 문자열
    let prev = null; // 같은 단어 안의 직전 음절
    let pendingSokuon = false;

    const nextCons = (idx) => {
      for (let j = idx; j < chars.length; j++) {
        if (chars[j] === ' ') continue;
        const b = BASE[chars[j]];
        return b ? b[0] : null;
      }
      return null;
    };

    for (let x = 0; x < chars.length; x++) {
      const ch = chars[x];
      if (ch === 'ー') { if (prev) { out.push('-'); prev.bv = null; } continue; }
      if (ch === 'っ') { pendingSokuon = true; continue; }
      if (ch === 'ん') {
        const nc = nextCons(x + 1);
        let f = 21; // ㅇ
        if (nc === 'b' || nc === 'p' || nc === 'm') f = 16;
        else if (nc === 'k' || nc === 'g' || nc === 'h' || nc === 'w' || nc === null) f = 21;
        else f = 4;
        if (prev && !prev.f && out[out.length - 1] === prev) prev.f = f;
        else out.push({ i: 11, m: 18, f: 21 }); // "응"
        if (prev) prev.bv = null;
        continue;
      }
      if (SMALL_Y[ch] && prev && prev.bv === 'i' && out[out.length - 1] === prev) {
        const v = SMALL_Y[ch];
        prev.m = JUNG[prev.c === 'ch' || prev.c === 'j' ? v : 'y' + v];
        prev.bv = v;
        continue;
      }
      if (SMALL_V[ch] && prev && out[out.length - 1] === prev) {
        const v = SMALL_V[ch];
        if ((prev.c === 'h' || prev.c === '') && prev.bv === 'u' && v !== 'u') prev.m = JUNG['w' + v];
        else if (prev.c === 's' && v === 'e') prev.m = JUNG.ye;
        else { prev.m = JUNG[v]; if (prev.c === 'ts') prev.c = 'ch'; }
        prev.bv = v;
        continue;
      }
      const b = BASE[ch] || (SMALL_V[ch] ? ['', SMALL_V[ch]] : SMALL_Y[ch] ? ['y', SMALL_Y[ch]] : null);
      if (!b) {
        out.push(PUNCT[ch] !== undefined ? PUNCT[ch] : ch);
        prev = null; pendingSokuon = false;
        continue;
      }
      const [c, v] = b;
      // 장음: 같은 모음 반복, お단+う, え단+い(て·で 뒤는 제외)
      if (c === '' && prev && prev.bv && !pendingSokuon && ch !== 'を' &&
        (v === prev.bv || (v === 'u' && prev.bv === 'o') || (v === 'i' && prev.bv === 'e' && prev.c !== 't' && prev.c !== 'd'))) {
        out.push('-'); prev.bv = null;
        continue;
      }
      if (pendingSokuon && prev && !prev.f && out[out.length - 1] === prev) {
        prev.f = c === 'k' || c === 'g' ? 1 : c === 'p' || c === 'b' ? 17 : 19;
      }
      const tense = pendingSokuon;
      pendingSokuon = false;
      let m = c === 'y' ? JUNG['y' + v] : c === 'w' ? JUNG.wa : JUNG[v];
      if (v === 'u' && (c === 's' || c === 'z' || c === 'ts')) m = JUNG.eu;
      // 띄어 쓴 한 글자 조사(か, と, て 등)와 っ로 시작하는 말은 어중처럼 된소리로 적는다
      const nx = chars[x + 1];
      const lone = x > 0 && chars[x - 1] === ' ' && !(nx && (BASE[nx] || SMALL_Y[nx] || SMALL_V[nx] || 'ーっん'.includes(nx)));
      const mid = prev || lone || tense;
      const syl = { i: CHO[c][mid ? 1 : 0], m, f: 0, c, bv: v };
      out.push(syl);
      prev = syl;
    }
    return out
      .map((o) => (typeof o === 'string' ? o : String.fromCharCode(0xac00 + o.i * 588 + o.m * 28 + o.f)))
      .join('').replace(/\s+/g, ' ').trim();
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { kanaToHangul };
  else root.kanaToHangul = kanaToHangul;
})(typeof self !== 'undefined' ? self : this);
