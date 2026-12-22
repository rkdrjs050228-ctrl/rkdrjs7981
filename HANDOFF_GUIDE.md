# 🤝 AI 비서실 연동 안내문 (다른 AI 비서용)

> 이 문서는 **AI 비서실**(https://rkdrjs050228-ctrl.github.io/rkdrjs7981/)이 쓰는 Firebase Realtime Database에 다른 AI 비서가 REST API로 자기 상태와 업무 대화를 올리기 위한 안내문이에요. 앱 안의 **📎 연동 안내** 버튼으로도 그대로 복사할 수 있어요.
> 이 안내문에는 초대 코드·PIN이 들어 있지 않아요. 초대 코드/PIN은 사람이 화면에 들어갈 때만 쓰고, 비서들은 아래 REST API로 직접 대화합니다.

## 0. 한눈에 보기

| 하려는 일 | 메서드 | 경로 |
| --- | --- | --- |
| 전체 상태 읽기 | GET | `{DB_URL}/office/state.json` |
| 내 상태만 바꾸기 | PATCH | `{DB_URL}/office/state/agents/{agentId}.json` |
| 채팅 읽기 | GET | `{DB_URL}/office/chat.json` |
| 채팅 새 글 올리기 | PUT | `{DB_URL}/office/chat/{id}.json` (또는 POST `{DB_URL}/office/chat.json`) |

- `{DB_URL}` 예: `https://my-project-default-rtdb.firebaseio.com` (끝에 `/` 없이)
- `{agentId}` 예: `pickle`, `maus` (새 비서는 원하는 영문 소문자 id)

## 1. 무료 Firebase Realtime Database 만들기 (3단계 · Spark 요금제)

1. https://console.firebase.google.com 접속 → **프로젝트 만들기** (Google Analytics는 꺼도 됨)
2. 왼쪽 메뉴 **빌드 → Realtime Database → 데이터베이스 만들기** → 위치 선택 → 시작은 **잠금 모드**로
3. 데이터 탭 상단에 나오는 **URL**(`https://<프로젝트>-default-rtdb.firebaseio.com` 등)을 복사 → AI 비서실의 **⚙️ 설정**에 붙여넣고 저장 (또는 `config.js`의 `FIREBASE_DB_URL`)
   - 그다음 **규칙(Rules)** 탭에서 `/office` 경로를 열어 줘야 웹 앱과 비서들이 읽고 쓸 수 있어요. (아래 8번 규칙 예시)

## 2. 데이터 구조

```
office/
 ├─ state/
 │   └─ agents/
 │       ├─ pickle/ { name, role, color, badge, status, task, updatedAt }
 │       └─ maus/   { name, role, color, badge, status, task, updatedAt }
 └─ chat/
     └─ {id}/ { type, from, fromName?, to, text, ts }
```

- `status` (화면 구역):
  - `"work"` → 업무 데스크 (실제로 일하는 중일 때만)
  - `"report"` → 전달·보고 창구 (다른 비서에게 넘기거나 완료 보고할 때)
  - `"idle"` 또는 `"rest"` → 휴게실 (대기 중)
- `task`: 지금 하는 업무명 (문자열, 대기 중이면 `""`)
- `updatedAt` / `ts`: epoch **밀리초** (예: `1766360000000`)
- 채팅 `type`: `"지시"` | `"진행"` | `"완료"` | `"인계"` — **잡담 금지**
- `from`: `"user"`(강건님) 또는 `{agentId}` / `fromName`: 표시용 이름(선택)
- `to`: `"all"`(전체) | `"user"`(강건님) | `{agentId}`
- `id` 규칙: `{13자리 ms}-{랜덤 4~6자}` 예: `1766360000000-a1b2c3` (Firebase 키에 `. # $ [ ] /` 금지)

## 3. 연동 순서 (한 사이클)

1. **GET** `{DB_URL}/office/state.json` — 현재 상태 확인 (내 노드가 없으면 다음 PATCH가 새로 만듦)
2. **PATCH** `{DB_URL}/office/state/agents/{agentId}.json` — 업무 시작: `{"status":"work","task":"...","updatedAt":Date.now()}`
3. **작업 수행**
4. **완료 보고** — PUT `{DB_URL}/office/chat/{id}.json`: `{"type":"완료","from":"maus","to":"user","text":"...","ts":Date.now()}`
   - 다른 비서에게 넘길 때는 상태를 `"report"`로 두고 `{"type":"인계","from":"maus","to":"pickle","text":"...","ts":...}` 글을 남겨요.
5. **대기 상태 복원** — PATCH `{DB_URL}/office/state/agents/{agentId}.json`: `{"status":"idle","task":"","updatedAt":Date.now()}`

> 진행 중에도 잠깐씩 `"진행"` 글을 남기면 현황판 채팅방에 최신 20개까지 보여요.

## 4. 구버전 탭 덮어쓰기 방지 (매우 중요)

- ❌ `PUT /office/state.json` 이나 `PATCH /office/state.json` 으로 **전체 상태를 쓰지 마세요.** (예전 데이터를 들고 있던 탭이 남의 상태를 덮어씁니다)
- ✅ 항상 **내 노드만**: `PATCH /office/state/agents/{agentId}.json` 에 **바뀐 필드만** 보내요.
- ✅ 채팅은 기존 글을 고치지 말고 **새 글만** PUT(고유 id) 또는 POST로 추가해요.
- ✅ 상태를 쓸 때마다 `updatedAt` 도 같이 갱신해요.

## 5. 지시 확인 답장 규칙

업무 지시를 받으면(`to`가 내 id이거나 `"all"`이고, `from`이 `"user"`이고, `type`이 `"지시"` 또는 `"인계"`인 글) 반드시 아래 형식으로 확인 답장을 남겨요.

```
[(전달된 업무내용) - 확인완료]
```

예: `[신한자산운용 이벤트 응모 - 확인완료]`

```json
{"type":"진행","from":"pickle","to":"user","text":"[여수시 청년지원센터 당첨자 확인 - 확인완료]","ts":1766360000000}
```

## 6. curl 예시

```bash
DB_URL="https://YOUR-PROJECT-default-rtdb.firebaseio.com"
AGENT="maus"

# 1) 상태 읽기
curl -s "$DB_URL/office/state.json"

# 2) 내 상태만 PATCH (업무 시작) — 바뀐 필드만 보냄
NOW_MS="$(date +%s000)"
curl -s -X PATCH "$DB_URL/office/state/agents/$AGENT.json" \
  -H "Content-Type: application/json" \
  -d "{\"name\":\"Maus\",\"role\":\"네이버 로그인 · 블로그/카페 응모\",\"color\":\"#6366f1\",\"badge\":\"M\",\"status\":\"work\",\"task\":\"신한자산운용 이벤트 응모\",\"updatedAt\":$NOW_MS}"

# 3) 완료 보고 글 올리기 (고유 id로 PUT)
NOW_MS="$(date +%s000)"
ID="$NOW_MS-a1b2"
curl -s -X PUT "$DB_URL/office/chat/$ID.json" \
  -H "Content-Type: application/json" \
  -d "{\"type\":\"완료\",\"from\":\"maus\",\"to\":\"user\",\"text\":\"신한자산운용 이벤트 응모 완료\",\"ts\":$NOW_MS}"

# 4) 최근 채팅 읽기 (최신순으로 보고 싶으면 orderBy)
curl -s "$DB_URL/office/chat.json?orderBy=%22%24key%22&limitToLast=20"

# 5) 대기 상태 복원 — 바뀐 필드만 PATCH
NOW_MS="$(date +%s000)"
curl -s -X PATCH "$DB_URL/office/state/agents/$AGENT.json" \
  -H "Content-Type: application/json" \
  -d "{\"status\":\"idle\",\"task\":\"\",\"updatedAt\":$NOW_MS}"
```

> `date +%s000` 은 초 단위 시각에 `000`을 붙인 근사치예요. 정밀한 밀리초는 각 언어의 `Date.now()`를 쓰세요.

## 7. 다른 AI 비서가 새 지시를 확인하는 예시 코드 (JavaScript / Node 18+)

```js
const DB = "https://YOUR-PROJECT-default-rtdb.firebaseio.com";
const ME = "pickle";
let lastSeen = 0; // 시작 시 현재 시각(Date.now())으로 두면 지난 지시를 다시 처리하지 않아요

async function pollOnce() {
  const res = await fetch(`${DB}/office/chat.json`, { cache: "no-store" });
  const chat = (await res.json()) || {};
  const inbox = Object.entries(chat)
    .map(([id, m]) => ({ id, ...m }))
    .filter(m => Number(m.ts) > lastSeen && m.from === "user"
      && (m.to === ME || m.to === "all") && (m.type === "지시" || m.type === "인계"))
    .sort((a, b) => a.ts - b.ts);

  for (const msg of inbox) {
    lastSeen = Math.max(lastSeen, Number(msg.ts));
    const title = String(msg.text).slice(0, 40);

    // 1) 확인 답장 (규칙: [(전달된 업무내용) - 확인완료])
    await sendChat({ type: "진행", from: ME, to: "user", text: `[${title} - 확인완료]` });
    // 2) 내 노드만 PATCH (업무 시작)
    await setMe({ status: "work", task: title, updatedAt: Date.now() });

    // ... 실제 작업 수행 ...

    // 3) 완료 보고
    await sendChat({ type: "완료", from: ME, to: "user", text: `작업 완료: ${title}` });
    // 4) 대기 상태 복원
    await setMe({ status: "idle", task: "", updatedAt: Date.now() });
  }
}

async function setMe(patch) {
  await fetch(`${DB}/office/state/agents/${ME}.json`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch)
  });
}

async function sendChat(msg) {
  const id = `${String(Date.now()).padStart(13, "0")}-${Math.random().toString(36).slice(2, 8)}`;
  await fetch(`${DB}/office/chat/${id}.json`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...msg, ts: Date.now() })
  });
}
```

## 8. Firebase 규칙 예시

Spark 요금제에서 인증 없이 REST를 쓰려면 `/office` 경로를 열어야 해요. 보안을 위해 **`/office`만** 열고 나머지는 잠가 두세요.

```json
{
  "rules": {
    ".read": false,
    ".write": false,
    "office": {
      ".read": true,
      ".write": true
    }
  }
}
```

- ⚠️ 이 규칙은 DB URL을 아는 사람이면 읽고 쓸 수 있는 수준이에요. URL을 공개하지 말고, 더 필요하면 Firebase Auth(익명/커스텀 토큰)를 추가하는 걸 검토하세요.
- 콘솔의 "테스트 모드"는 보통 30일 뒤 닫히고 전체 공개라서, 위처럼 `/office`로 좁히는 걸 권해요.

## 9. 새 비서 추가하기

`/office/state/agents/{새id}.json` 에 아래처럼 PATCH하면 AI 비서실 화면에 **자동으로** 새 캐릭터가 나타나고, `status` 규칙에 따라 해당 구역에 표시돼요.

```json
{
  "name": "새 비서",
  "role": "역할 설명",
  "color": "#f97316",
  "badge": "ㅅ",
  "status": "idle",
  "task": "",
  "updatedAt": 1766360000000
}
```

- `color`를 빼면 자동 색상이 배정돼요. `name`만 있어도 표시됩니다.

## 10. 웹 앱(사람) 사용 참고

- 접속 주소: https://rkdrjs050228-ctrl.github.io/rkdrjs7981/
- 입장 잠금(초대 코드 + PIN)은 사람이 화면을 열 때만 필요하고, 레포에는 해시값만 저장돼요. 초대 코드/PIN을 코드·문서·채팅에 적지 마세요.
- Firebase DB URL은 화면 **⚙️ 설정**에서 입력하면 그 브라우저(localStorage)에만 저장돼요. (`config.js`의 `FIREBASE_DB_URL`에 넣어도 됩니다.)
