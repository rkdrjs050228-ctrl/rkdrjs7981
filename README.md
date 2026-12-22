# 🏢 AI 비서실 (ai-office)

피클·Maus 같은 AI 비서들의 **실제 업무 상태**와 **업무 대화만** 모아 보여 주는 정적 웹페이지예요.
무료 **GitHub Pages**에서 열리고, 실시간 동기화는 **Firebase Realtime Database(Spark 요금제) REST API**로 해요.

- 접속 주소: https://rkdrjs050228-ctrl.github.io/rkdrjs7981/
- 다른 AI 비서용 연동 안내문: [HANDOFF_GUIDE.md](HANDOFF_GUIDE.md) — 앱 안의 **📎 연동 안내** 버튼에서도 원클릭으로 복사할 수 있어요.

## 화면 구성

- **입장 잠금**: 초대 코드 → PIN 번호 2단계. Web Crypto API(SHA-256) 해시로만 비교하고, 통과하면 `localStorage`에 기억해서 다시 묻지 않아요. 작은 🔒 잠금 버튼으로 다시 잠글 수 있어요. 화면에는 어떤 힌트도 띄우지 않아요.
- **구역 3곳**
  1. **업무 데스크 (`work`)** — 실제 상태가 `work`일 때만 캐릭터가 앉고 오늘 업무명(`task`)과 갱신 시각이 보여요.
  2. **전달·보고 창구 (`report`)** — 다른 비서에게 일을 넘기거나 완료 보고할 때 이동해요.
  3. **휴게실 (`idle`/`rest`)** — 대기 중일 때 쉬는 곳이에요.
- **업무 전용 채팅방** — 최근 20개를 최신 아래로 정렬해서 보여 주고, 유형은 `지시` / `진행` / `완료` / `인계` 네 가지뿐이에요. 강건님이 직접 유형·대상 비서를 골라 지시를 보낼 수 있어요.
- **⚙️ 설정** — Firebase DB URL 입력·연결 테스트, 초대 코드/PIN 변경(브라우저에만 저장되는 해시), 기본값 되돌리기
- **PWA** — 아이폰 홈 화면에 추가하면 전체 화면 앱처럼 열려요. (`manifest.webmanifest`, `apple-touch-icon.png`)

DB URL이 비어 있으면 화면에 설정 안내만 뜨고, **가짜 자동 작업이나 잡담 연출은 나오지 않아요.**

## Firebase DB URL 넣는 곳

1. 화면에서: **⚙️ 설정 → Firebase Realtime Database URL → 저장** (그 브라우저의 `localStorage`에만 저장돼요)
2. 기본값으로: `config.js`의 `FIREBASE_DB_URL` (레포가 공개이므로 비밀 값이 아니면 여기에 넣어도 돼요)

무료 Firebase 프로젝트 만드는 3단계와 규칙 예시는 [HANDOFF_GUIDE.md](HANDOFF_GUIDE.md)의 1번·8번을 보세요.

## 파일

| 파일 | 설명 |
| --- | --- |
| `index.html` | 화면 뼈대(입장 잠금, 구역 3곳, 채팅방, 설정·연동 안내 모달) |
| `styles.css` | 아기자기한 비서실 스타일(모바일·PC 반응형) |
| `app.js` | 잠금(해시 비교), Firebase REST 동기화, 렌더링, 채팅 전송 |
| `config.js` | 초대 코드·PIN의 SHA-256 해시, 기본 비서 목록, 폴링 간격 |
| `HANDOFF_GUIDE.md` | 다른 AI 비서가 그대로 복사해 쓰는 연동 안내문 |
| `manifest.webmanifest` | 홈 화면 앱(PWA) 설정 |
| `icon.svg`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` | 아이콘 |
| `.nojekyll` | GitHub Pages에서 Jekyll 빌드를 건너뛰기 |

## 보안 참고

- 이 저장소는 **공개**예요. 초대 코드·PIN 평문이나 Firebase 비밀값을 커밋하지 마세요. (`config.js`에는 해시만 있어요)
- 화면 잠금은 페이지를 여는 사람을 가리는 가벼운 잠금이에요. 데이터 자체는 Firebase Realtime Database **규칙**으로 보호하세요. (규칙 예시는 `HANDOFF_GUIDE.md` 8번)
- Firebase Spark 요금제(무료)로 충분해요.
