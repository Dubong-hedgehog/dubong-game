# 두봉이 키우기

2~4명이 실시간으로 하는 웹 보드게임. 순수 HTML/JS + Firebase Realtime Database(익명 로그인).

## 파일
- `index.html` — 화면 전체 (입장 · 대기실 · 게임 · 종료)
- `js/rules.js` — 게임 규칙 (카드, 성장, 특수카드, 봉인, 턴)
- `js/game.js` — 화면 그리기 + Firebase 동기화
- `firebase-config.js` — **게임 전용 Firebase 설정 (직접 채우기)**
- `database.rules.json` — Realtime Database 보안 규칙
- `img/` — 카드·두봉이 그림, 앱 아이콘

## Firebase 설정 (처음 한 번)
1. https://console.firebase.google.com 에서 새 프로젝트 만들기 (예: `dubong-game`, 무료 Spark 요금제)
2. 빌드 → Authentication → 시작하기 → 로그인 방법에서 **익명** 사용 설정
3. 빌드 → Realtime Database → 데이터베이스 만들기 (위치: 싱가포르 asia-southeast1) → 잠금 모드로 시작
4. Realtime Database → 규칙 탭에 `database.rules.json` 내용을 붙여넣고 게시
5. 프로젝트 설정(톱니) → 내 앱 → 웹 앱 추가 → 나오는 `firebaseConfig` 값을 `firebase-config.js`에 붙여넣기
6. 배포한 주소(예: `dubong-game.vercel.app`)를 Authentication → 설정 → 승인된 도메인에 추가

## 배포 (Vercel)
새 GitHub 레포에 이 폴더를 그대로 올리고 Vercel에서 Import → 설정 없이 Deploy.

## 테스트
- Firebase 없이 화면 확인: 주소 뒤에 `?mock=1` → 같은 브라우저에서 탭 2개를 열면 2인 플레이 가능
- `firebase-config.js`를 안 채우면 자동으로 이 테스트 모드로 동작
