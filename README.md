# 일본 여행 통역 앱

상대의 일본어를 듣고 한국어로 보여준 뒤, 답변 3개를 한글 발음과 함께 내놓는 웹앱이다.

## 실행

```powershell
node server.js
```

브라우저에서 http://localhost:8787 을 연다. 키가 없으면 시험용 예시 문장으로 동작한다.

## 키 넣기

`.env.example`을 `.env`로 복사해 음성 인식(CSR)과 CLOVA Studio 키를 넣는다.

- 음성 인식: CLOVA Speech Recognition (AI·NAVER API > Application > 인증 정보). 새 Application에서는 CSR을 고를 수 없어 기존 것을 쓴다.
- 번역·답변: CLOVA Studio (번역 HCX-005, 답변 HCX-005 → 실패 시 HCX-007).
- 한글 발음: Google 로마자 표기를 히라가나로 바꿔 변환(한자 읽기를 AI보다 정확하게). 안 되면 AI가 쓴 읽기를 쓴다.
- 소리(🔊): 폰 내장 일본어 음성. CLOVA Voice는 켜 두기만 해도 월 기본료가 있어 기본으로 끔(`CLOVA_VOICE=off`).
- Papago: 별도 유료 상품이라 쓰지 않음. 쓰려면 `PAPAGO_CLIENT_ID/SECRET`을 넣는다.

폰에서 열기 전에 `APP_PIN`에 접속 비밀번호를 정하고 서버를 다시 실행한다.

## 폰에서 쓰기

마이크는 https 주소에서만 켜진다. 집 PC를 켜 두고 Tailscale로 연결하는 방법이 가장 간단하다.

```powershell
tailscale serve --bg 8787
```

출력된 `https://...ts.net` 주소를 Tailscale이 켜진 폰에서 열고, 브라우저 메뉴의 「홈 화면에 추가」로 설치한다.

## 파일

- `server.js`: 네이버 클라우드 API 중계 서버
- `public/kana.js`: 히라가나 읽기 → 한글 발음 변환 규칙
- `public/phrases.js`: 인터넷 없이 쓰는 필수 문장
- `public/app.js`: 마이크, 화면 동작

## GitHub Pages로 쓰기

화면(`public/`)은 GitHub Pages에 자동으로 올라간다. 키를 가진 서버(`server.js`)는 올라가지 않으므로 따로 켜 두어야 한다.

1. 서버를 켠 PC에서 `tailscale serve --bg 8787` 로 https 주소를 만든다.
2. 폰에서 Pages 주소를 열고 ⚙ 설정에 서버 주소와 앱 비밀번호를 넣는다.
   주소 끝에 `#server=https://서버주소` 를 붙여 열면 서버 주소가 자동으로 저장된다.
