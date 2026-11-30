# 교사 인증 함수 (Cloud Functions)

클래스벨(goldenbellteacher)과 같은 Firebase 프로젝트에 올립니다. Cloud Functions를 쓰므로 Blaze 요금제가 필요합니다.

## 처음 한 번 설정

    firebase functions:secrets:set GMAIL_USER        # 보내는 구글 계정
    firebase functions:secrets:set GMAIL_APP_PASSWORD  # 구글 앱 비밀번호(일반 비밀번호 아님)

## 테스트

    cd functions && npm install && npm test

## 배포

    firebase deploy --only functions,firestore:rules

## 관리자 권한 주기

관리자는 커스텀 클레임 `admin`으로 구분합니다. 서비스 계정 키로 한 번만 실행합니다. 이 저장소에는 키를 넣지 않습니다.

    admin.auth().setCustomUserClaims(uid, { admin: true })
