# 워드스냅 (WordSnap)

학원 단어 프린트를 사진으로 찍으면 영어 단어와 뜻을 자동으로 정리하고, 플래시카드·4지선다로 외울 수 있는 웹앱(PWA)입니다.

> 아이폰에 설치하는 방법은 **[DEPLOY.md](DEPLOY.md)** 를 보세요.

## 실행 방법

```bash
npm install
ANTHROPIC_API_KEY=sk-ant-... ACCESS_CODE=가족만아는코드 npm start
```

| 환경변수 | 설명 | 기본값 |
|---|---|---|
| `ANTHROPIC_API_KEY` | Anthropic API 키 (서버에만 보관) | 필수 |
| `ACCESS_CODE` | 사진 변환 접속 코드 | 필수 |
| `DAILY_LIMIT` | 하루 사진 변환 횟수 (한국 시간 기준) | 10 |
| `CLAUDE_MODEL` | 사진 인식 모델 | `claude-sonnet-5-5` |
| `PORT` | 포트 | 3000 |
| `TRUST_PROXY=1` | Render·Fly.io 등 프록시 뒤에 둘 때 켬(접속 코드 잠금이 실제 사용자 주소 기준으로 동작) | 꺼짐 |
| `MOCK_EXTRACT=1` | 테스트용. API 호출 없이 예시 단어 반환 | 꺼짐 |

- 화면 테스트만 할 때: `npm run dev:mock` (접속 코드 `test`)
- 비용을 더 줄이려면 `CLAUDE_MODEL=claude-haiku-5-5` 로 바꿔 인식 정확도와 비교해 보세요.
- API 키 콘솔에서 월 사용 한도(예: 5천~1만 원)를 꼭 걸어 두세요.

## 폰에서 쓰기
1. 서버를 인터넷에서 접속 가능한 곳(Render, Fly.io, Railway 등)에 올립니다. 카메라는 **HTTPS** 주소에서만 동작합니다.
2. 폰 브라우저로 접속 → 아이폰은 Safari 공유 → "홈 화면에 추가", 안드로이드는 "앱 설치".
3. 설정에서 접속 코드를 한 번 입력합니다.

## 개인정보
- 단어·학습 기록은 폰(localStorage)에만 저장됩니다. 서버는 사진과 결과를 저장하지 않습니다.
- 서버에 남는 것은 하루 사용 횟수(`data/usage.json`)뿐입니다.
- 브라우저 데이터를 지우면 기록이 사라지므로 설정의 "내보내기"로 가끔 백업하세요.

## 점검용 시뮬레이션
```bash
node tests/server-suite.mjs            # 서버 20개 항목 (가짜 Anthropic API 사용, 키 불필요)
PORT=3113 DAILY_LIMIT=50 npm run dev:mock &          # 테스트용 서버 실행
NODE_PATH=$(npm root -g) node tests/browser-sim.cjs   # 화면·학습 흐름 25개 항목 (Playwright 필요)
```

## 구성
- `server.mjs` : 정적 파일 + `/api/extract`(사진→단어) + `/api/status`. 접속 코드 확인, 오입력 5회 15분 잠금, 하루 횟수 제한
- `public/app.js` : 화면, 복습 간격(1·3·7·14·30일), 점수·배지·연속 학습일, 발음(브라우저 TTS)
