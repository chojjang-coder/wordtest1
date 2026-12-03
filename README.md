# 워드스냅 (WordSnap)

학원 단어 프린트를 사진으로 찍으면 영어 단어와 뜻을 자동으로 정리하고, 플래시카드·4지선다로 외울 수 있는 웹앱(PWA)입니다.

> **가장 쉬운 방법: Claude 공유 페이지 버전** — `artifact/wordsnap.html`을 Claude 공유 페이지로 올려 링크만 나누면 됩니다. 서버·API 키·백업 저장소 설정이 필요 없고, 사진 인식은 링크를 연 사람의 Claude 계정으로, 저장은 그 사람의 Claude 계정 공간(초대받은 사람) 또는 그 기기 브라우저(공개 링크로 들어온 사람)에 됩니다. 시험: `NODE_PATH=$(npm root -g) node tests/artifact-sim.cjs`
>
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
| `ANTHROPIC_WORKSPACE_ID` | 콘솔에서 `sk-ant-usr-…`(개인 키)가 나올 때 필요할 수 있는 워크스페이스 ID(`wrkspc_…`). 요청마다 `anthropic-workspace-id` 헤더로 보냄 | 없음 |
| `CLAUDE_MODEL` | 사진 인식 모델 | `claude-sonnet-5-5` |
| `PORT` | 포트 | 3000 |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | 서버 자동 백업용 Upstash Redis 접속 값(없으면 백업 꺼짐). [DEPLOY.md](DEPLOY.md) 참고 | 없음 |
| `TRUST_PROXY=1` | Render·Fly.io 등 프록시 뒤에 둘 때 켬(접속 코드 잠금이 실제 사용자 주소 기준으로 동작) | 꺼짐 |
| `MOCK_EXTRACT=1` | 테스트용. API 호출 없이 예시 단어 반환 | 꺼짐 |

- 화면 테스트만 할 때: `npm run dev:mock` (접속 코드 `test`)
- 비용을 더 줄이려면 `CLAUDE_MODEL=claude-haiku-5-5` 로 바꿔 인식 정확도와 비교해 보세요.
- API 키 콘솔에서 월 사용 한도(예: 5천~1만 원)를 꼭 걸어 두세요.

## 사용 방법 (단어장 폴더)
- 사진을 찍어 저장할 때마다 **`날짜-숫자` 폴더**(예: `2026-12-02-1`)가 새로 만들어집니다. 같은 날 또 찍으면 `-2`, `-3`으로 이어집니다.
- 한 프린트를 두 장으로 나눠 찍었다면, 저장할 때 **"○○에 추가"**를 골라 앞 폴더에 이어 붙일 수 있습니다.
- **단어장 탭:** 폴더를 열어 단어를 보며 외웁니다. **뜻 가리기 / 영어 가리기**로 스스로 확인하고, 칸을 누르면 답이 보입니다.
- **학습 탭:** 폴더를 골라 **플립카드 / 4지선다**를 합니다. 그 폴더의 단어만 출제되고, 끝나면 **틀린 단어만 다시** 풀 수 있습니다.
- 복습 간격(1·3·7·14·30일)은 단어마다 따로 관리되고, **오늘 복습 모아 풀기**로 폴더 구분 없이 복습할 단어를 풀 수도 있습니다.
- 이전 버전에서 모은 단어는 처음 열 때 **추가한 날짜별 폴더로 자동 정리**됩니다(학습 기록 유지).

## 폰에서 쓰기
1. 서버를 인터넷에서 접속 가능한 곳(Render, Fly.io, Railway 등)에 올립니다. 카메라는 **HTTPS** 주소에서만 동작합니다.
2. 폰 브라우저로 접속 → 아이폰은 Safari 공유 → "홈 화면에 추가", 안드로이드는 "앱 설치".
3. 설정에서 접속 코드를 한 번 입력합니다.

## 개인정보
- 단어·학습 기록은 폰(localStorage)에 저장됩니다. 서버는 사진과 변환 결과를 저장하지 않습니다.
- **서버 자동 백업을 켜면** 단어·뜻·단어장 이름·학습 기록이 Upstash에 복사됩니다(사진·이름 없음, 접속 코드로만 접근). 켜지 않으면 서버에 남는 것은 하루 사용 횟수(`data/usage.json`)뿐입니다.
- 브라우저 데이터를 지우면 기록이 사라지므로 설정의 "내보내기"로 가끔 백업하세요.

## 점검용 시뮬레이션
```bash
node tests/server-suite.mjs            # 서버 74개 항목 (가짜 Anthropic API 사용, 키 불필요)
PORT=3113 DAILY_LIMIT=50 npm run dev:mock &          # 테스트용 서버 실행
NODE_PATH=$(npm root -g) node tests/browser-sim.cjs   # 화면·학습 흐름 62개 항목 (Playwright 필요)
NODE_PATH=$(npm root -g) node tests/backup-sim.cjs    # 서버 자동 백업·서버 상태 41개 항목 (가짜 Upstash 사용, 서버는 알아서 띄움)
NODE_PATH=$(npm root -g) node tests/appupdate-sim.cjs # 새 버전 감지·업데이트 12개 항목 (서버는 알아서 띄움)
```

## 구성
- `backup.mjs` : 서버 자동 백업(Upstash REST). 충돌 검사(rev), 날짜별 사본 30일, 빈 단어장 거부
- `server.mjs` : 정적 파일 + `/api/extract`(사진→단어) + `/api/status`. 접속 코드 확인, 오입력 5회 15분 잠금, 하루 횟수 제한
- `public/app.js` : 화면, 복습 간격(1·3·7·14·30일), 점수·배지·연속 학습일, 발음(브라우저 TTS)
