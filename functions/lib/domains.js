// 교사 가입이 허용되는 교육청 공직 메일 도메인. 온도(D:\\DEV3\\Ondo)의 TeacherEmailDomains 목록과 같다.
export const TEACHER_EMAIL_DOMAINS = Object.freeze([
  "sen.go.kr", "pen.go.kr", "dge.go.kr", "ice.go.kr", "gen.go.kr", "dje.go.kr",
  "use.go.kr", "sje.go.kr", "goe.go.kr", "kwe.go.kr", "gwe.go.kr", "cbe.go.kr", "cne.go.kr",
  "jbe.go.kr", "jbedu.kr", "jne.go.kr", "jge.go.kr", "gbe.kr", "gne.go.kr", "jje.go.kr", "korea.kr"
]);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(email) {
  return String(email ?? "").trim().toLowerCase();
}

export function isAllowedTeacherEmail(email) {
  const value = normalizeEmail(email);
  if (!EMAIL_PATTERN.test(value)) {
    return false;
  }
  const domain = value.slice(value.lastIndexOf("@") + 1);
  return TEACHER_EMAIL_DOMAINS.includes(domain);
}
