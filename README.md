# teachers-board

교사 인증을 거친 선생님만 쓰는 **익명 게시판의 서버 쪽 저장소**입니다. Cloud Functions, Firestore 보안 규칙, 테스트가 들어 있습니다. 화면(HTML·JS)은 별도 저장소 `Teachers`의 `landing/`에 있습니다.

- 서비스: [교무실 서랍](https://teacher.me.kr) 안의 교사 게시판
- Firebase 프로젝트: `goldenbellteacher` (클래스벨과 함께 씁니다)

## 목차

1. [소개](#1-소개)
2. [주요 기능](#2-주요-기능)
3. [설계 원칙](#3-설계-원칙)
4. [기술 스택](#4-기술-스택)
5. [시스템 구조](#5-시스템-구조)
6. [데이터와 보안](#6-데이터와-보안)
7. [폴더 구조](#7-폴더-구조)
8. [시작하기](#8-시작하기)
9. [배포](#9-배포)
10. [개발 과정과 규칙](#10-개발-과정과-규칙)
11. [개선 계획](#11-개선-계획)
12. [라이선스·문의](#12-라이선스문의)

## 1. 소개

학교에서 교사끼리 업무 고민을 편하게 나눌 곳이 마땅치 않다는 문제의식에서 시작했습니다. 실명이 드러나면 말하기 어렵고, 아무나 들어오는 익명 공간에서는 믿고 이야기하기 어렵습니다. 그래서 **교육청 메일로 교사임을 확인하되, 화면에서는 익명으로** 쓰는 게시판을 만들었습니다.

이 저장소는 그중 서버 로직을 담당합니다. 인증번호 발송과 확인, 교사 인증 클레임 발급, 신고 처리, 회원 탈퇴, 관리자 기능, 정리 작업이 여기에 있습니다.

## 2. 주요 기능

- **교사 인증**: 교육청 공직 메일로 6자리 인증번호를 보내고 확인합니다. 인증이 끝나면 메일 원문은 지우고 도메인만 남깁니다.
- **익명 글·답변**: 인증된 교사만 읽고 씁니다. 글은 작성 후 24시간 안에서만 고칠 수 있습니다.
- **신고와 가림**: 서로 다른 교사 3명이 신고하면 목록에서 숨깁니다. 자기 글 신고와 중복 신고는 서버에서 막습니다.
- **제재**: 관리자가 계정을 삭제하면 같은 메일로 다시 가입하지 못하게 차단 기록을 남깁니다.
- **관리자 기능**: 신고 처리, 공지 작성, 회원 목록·검색, 인증 연장·해제, 계정 삭제
- **회원 탈퇴**: 탈퇴하면 글, 답변, 인증 기록, 신고 기록이 함께 삭제됩니다.
- **정리 작업**: 글이나 방이 삭제될 때 하위 데이터를 함께 정리하고, 오래된 클래스벨 방을 매일 정리합니다.

## 3. 설계 원칙

- **최소 수집**: 인증에 쓴 메일 원문은 확인 후 삭제하고 도메인만 보관합니다. 인증번호는 원문 대신 해시로만 저장합니다.
- **익명성과 운영의 균형**: 화면에는 작성자를 보여 주지 않으며, 관리자 화면에서도 글과 작성자를 연결해 보는 기능이 없습니다. 회원 목록에는 닉네임, 메일 도메인, 가입일, 인증 만료일만 나옵니다. (글 문서에는 서버가 권한 확인에 쓰는 내부 식별자 `authorUid`가 들어 있습니다.)
- **서버가 판정**: 신고 가능 여부, 인증번호 검증, 회원 판정 같은 규칙은 순수 함수(`functions/lib/`)로 분리하고 테스트로 고정했습니다.
- **키는 저장소 밖에**: 메일 계정과 앱 비밀번호는 Secret Manager에만 둡니다.

## 4. 기술 스택

| 구분 | 사용 기술 |
| --- | --- |
| 서버 | Firebase Cloud Functions (Node.js 24, 2세대, 서울 리전 `asia-northeast3`) |
| 인증 | Firebase Authentication (구글 로그인), 커스텀 클레임 |
| 데이터베이스 | Cloud Firestore, 보안 규칙 |
| 메일 | nodemailer (Gmail SMTP, 앱 비밀번호) |
| 스케줄 | Cloud Scheduler (`onSchedule`) |
| 테스트 | Node.js 내장 테스트 러너 (`node --test`) |

## 5. 시스템 구조

```mermaid
flowchart LR
  U[교사 브라우저<br/>Teachers/landing] -->|로그인| A[Firebase Auth]
  U -->|읽기·쓰기| F[(Firestore)]
  U -->|호출| C[Cloud Functions]
  C -->|인증번호 메일| M[Gmail SMTP]
  C -->|클레임 발급| A
  C -->|기록·정리| F
  S[Cloud Scheduler] -->|매일 04:00| C
```

교사 인증 흐름은 다음과 같습니다.

1. 교사가 교육청 메일 주소를 입력하면 `sendTeacherCode`가 허용 도메인인지 확인한 뒤 인증번호를 보냅니다. 재발송은 1분 뒤부터 가능합니다.
2. 교사가 번호를 입력하면 `verifyTeacherCode`가 검증합니다. 유효 시간은 5분이고, 5번 틀리면 번호가 무효가 됩니다.
3. 통과하면 `teacherVerifications`에 만료일을 기록하고, 계정에 `teacherUntil` 클레임을 붙입니다.
4. 이후 보안 규칙과 함수는 이 만료일을 기준으로 접근을 허용합니다.

## 6. 데이터와 보안

주요 컬렉션은 아래와 같습니다. 클래스벨 관련 컬렉션(`rooms`, `questions` 등)도 같은 규칙 파일에 있습니다.

| 컬렉션 | 내용 | 접근 |
| --- | --- | --- |
| `users` | 닉네임, 가입일 | 본인만 읽기·수정 |
| `teacherVerifications` | 인증 만료일 | 본인 읽기, 쓰기는 서버만 |
| `emailCodes` | 인증번호 해시, 시도 횟수 | 서버만 |
| `bannedAccounts` | 재가입 차단 기록 | 서버만 |
| `posts`, `posts/*/comments` | 글, 답변 | 인증 교사 읽기·쓰기, 관리자 가림 복구·삭제 |
| `notices` | 공지 | 인증 교사·관리자 읽기, 쓰기는 관리자 |
| `reports` | 신고 기록 | 관리자 읽기, 쓰기는 서버만 |
| `moderationLog` | 관리자 삭제 기록 | 관리자 추가만, 수정·삭제 불가 |

- **권한 기준**: 커스텀 클레임 `admin`, `teacherUntil`(인증 만료 시각, ms)
- **쓰기 검증**: 글은 제목 80자, 본문 2000자, 답변은 500자 이내로 규칙에서 막습니다.
- **정리 작업**: 글 삭제 시 답변 정리(`onPostDeleted`), 답변 수 갱신, 방 삭제 시 하위 데이터 정리(`onRoomDeleted`), 매일 04:00(서울) 오래된 방 정리(`cleanOldRooms`, 한 번에 최대 300개)
- **허용 도메인**: `functions/lib/domains.js`에 17개 교육청과 공직자 메일 도메인이 있습니다.

주요 Cloud Functions

| 함수 | 역할 |
| --- | --- |
| `sendTeacherCode`, `verifyTeacherCode`, `syncTeacherClaim` | 교사 인증 |
| `reportContent` | 신고 접수와 자동 가림 |
| `deleteMyAccount`, `adminDeleteAccount` | 회원 탈퇴, 관리자 계정 삭제 |
| `adminListMembers`, `adminSetVerification` | 회원 목록, 인증 연장·해제 |
| `onPostDeleted`, `onCommentCreated`, `onCommentDeleted` | 글·답변 연동 처리 |
| `onRoomDeleted`, `cleanOldRooms` | 클래스벨 방 정리 |

## 7. 폴더 구조

```
teachers-board/
├─ firebase.json           # Functions, Firestore, 에뮬레이터 설정
├─ firestore.rules         # 보안 규칙 (GoldenbellTeacher 저장소와 동일하게 유지)
├─ firestore.indexes.json
└─ functions/
   ├─ index.js             # Cloud Functions 진입점
   ├─ lib/                 # 순수 함수 (판정 로직)
   │  ├─ code.js           # 인증번호 생성·검증
   │  ├─ domains.js        # 허용 교육청 메일 도메인
   │  ├─ report.js         # 신고 판정·가림 기준
   │  ├─ account.js        # 계정 삭제·차단 키
   │  ├─ members.js        # 회원 상태 판정
   │  └─ rooms.js          # 방 정리 판정
   ├─ test/                # 단위 테스트
   └─ scripts/set-admin.mjs  # 관리자 권한 부여·제거
```

## 8. 시작하기

**필요한 것**: Node.js 24, Firebase CLI, `goldenbellteacher` 프로젝트 접근 권한(Functions를 쓰므로 Blaze 요금제 필요)

```bash
cd functions
npm install
npm test
```

비밀 값은 처음 한 번만 설정합니다. 값은 저장소나 채팅에 남기지 마세요.

```bash
firebase functions:secrets:set GMAIL_USER           # 보내는 구글 계정
firebase functions:secrets:set GMAIL_APP_PASSWORD   # 구글 앱 비밀번호(일반 비밀번호 아님)
```

로컬 에뮬레이터(Auth 9099, Firestore 8080, Functions 5001, UI 4000):

```bash
firebase emulators:start
```

**관리자 권한 주기**: 관리자는 커스텀 클레임 `admin`으로 구분합니다. 서비스 계정 키는 저장소에 넣지 않고, gcloud 로그인(application-default)을 씁니다.

```bash
cd functions
node scripts/set-admin.mjs 이메일            # 부여
node scripts/set-admin.mjs 이메일 --remove   # 제거
```

적용하려면 해당 계정이 로그아웃했다가 다시 로그인해야 합니다.

## 9. 배포

```bash
npm test --prefix functions
firebase deploy --only functions:techerboard,firestore:rules --project goldenbellteacher
```

- `firestore.rules`는 클래스벨 저장소(`GoldenbellTeacher`)의 규칙 파일과 **항상 같은 내용**이어야 합니다. 한쪽을 고치면 다른 쪽에도 같이 반영하세요.
- 정리 작업(`cleanOldRooms`)을 처음 배포하면 Cloud Scheduler 설정이 추가됩니다.
- 화면 배포는 `Teachers/landing`에서 Firebase Hosting으로 따로 합니다.

## 10. 개발 과정과 규칙

- 기본 브랜치는 `develop`이고, 기능마다 브랜치를 만들어 Pull Request로 합칩니다.
- 브랜치 이름: `feature/…`, `chore/…`
- 커밋 메시지: `feat: …`, `chore: …` (한글 한 줄 요약)
- 핵심 판정 로직은 `functions/lib/`에 두고 `functions/test/`에서 테스트합니다. 로직을 바꾸면 테스트부터 확인합니다.

## 11. 개선 계획

- 글 도배 방지 (작성 간격 제한)
- 신고 사유 선택
- 인증 만료 전 안내 메일
- 규칙 에뮬레이터 테스트 추가
- 예전 교사 목록(`teachers`)을 없애고 교사 인증으로 일원화

## 12. 라이선스·문의

라이선스는 아직 정하지 않았습니다. 버그와 제안은 이 저장소의 Issues에 남겨 주세요.
