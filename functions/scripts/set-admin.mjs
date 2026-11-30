// 관리자 권한(admin 클레임)을 이메일 계정에 붙이거나 뗀다.
// 사용법(PC에서, functions 폴더 기준):
//   node scripts/set-admin.mjs 이메일          → admin 부여
//   node scripts/set-admin.mjs 이메일 --remove → admin 제거
// 인증은 gcloud의 application-default 로그인을 쓴다. 키 파일은 저장소에 두지 않는다.
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

const [, , email, flag] = process.argv;
if (!email || !email.includes("@")) {
  console.error("사용법: node scripts/set-admin.mjs 이메일 [--remove]");
  process.exit(1);
}

initializeApp({ credential: applicationDefault(), projectId: "goldenbellteacher" });
const auth = getAuth();

const user = await auth.getUserByEmail(email.trim().toLowerCase());
const claims = { ...(user.customClaims ?? {}) };

if (flag === "--remove") {
  delete claims.admin;
} else {
  claims.admin = true;
}

await auth.setCustomUserClaims(user.uid, claims);
console.log(`${email} : admin ${claims.admin ? "부여" : "제거"} 완료`);
console.log("주의: 적용은 해당 계정이 로그아웃 후 다시 로그인하면 됩니다.");
