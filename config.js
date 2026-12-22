/* AI 비서실 설정 파일
 * ------------------------------------------------------------------
 * 이 파일과 레포는 공개(public)입니다.
 * 초대 코드와 PIN 번호는 "평문"이 아니라 SHA-256 해시값만 저장합니다.
 * Firebase Realtime Database URL은 비워 두면 화면의 ⚙️ 설정에서 입력할 수 있어요.
 */
window.AI_OFFICE_CONFIG = {
  APP_TITLE: 'AI 비서실',
  OFFICE_PATH: 'office',

  /* Firebase Realtime Database URL (예: https://my-project-default-rtdb.firebaseio.com)
   * 비워 두면 화면 ⚙️ 설정에서 입력한 값(localStorage)을 사용합니다. */
  FIREBASE_DB_URL: 'https://ai-office-d9f63-default-rtdb.asia-southeast1.firebasedatabase.app',

  /* 실시간 동기화 폴링 간격(ms)과 요청 제한 시간(ms) */
  POLL_INTERVAL_MS: 7000,
  REQUEST_TIMEOUT_MS: 9000,

  /* 업무 채팅방에 보여 줄 최근 메시지 수 */
  CHAT_LIMIT: 20,

  /* 입장 잠금 — SHA-256(16진수 소문자) 해시값만 저장 */
  INVITE_CODE_SHA256: 'a9df59d438bc4c95f2f7c1e7acc65f015f7fe6cf27882f0b3985a8f5a084991d',
  PIN_SHA256: '56ef622174a3e23de5661f950ff921024c6804d561a09c1ec50bfafc568ae253',

  /* 기본 비서 목록. Firebase /office/state/agents 에 새 비서가 추가되면 자동으로 함께 표시됩니다. */
  DEFAULT_AGENTS: [
    {
      id: 'pickle',
      name: '피클',
      role: '메인 · 탐색/무인증 응모 · 당첨자 확인',
      color: '#22c55e',
      badge: 'ㄹ'
    },
    {
      id: 'maus',
      name: 'Maus',
      role: '네이버 로그인 · 블로그/카페 응모',
      color: '#6366f1',
      badge: 'M'
    }
  ]
};
