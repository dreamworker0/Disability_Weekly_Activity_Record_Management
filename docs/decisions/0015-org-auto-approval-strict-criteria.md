# ADR-0015: 기관 신청 자동승인 재도입 — 통과 기준을 좁히고, 미통과는 반려하지 않는다

- **상태**: Accepted
- **날짜**: 2026-07-22 (재도입), 2026-09-05 (기록)

## 맥락

기관 가입 신청은 `submitOrgApplication` 이 `organizations` 문서를 `status: 'pending'` 으로
만드는 것으로 시작한다. 그다음 superAdmin 이 증빙서류(고유번호증 등)를 눈으로 확인하고
승인하면 초대코드가 발급되고 알림톡이 나간다.

이 수동 심사가 병목이었다. 신청은 업무시간과 무관하게 들어오는데 승인은 사람이 붙어야만
났다. 기관 입장에서는 "신청했는데 아무 일도 안 일어나는" 시간이 길었고, 그 사이 문의가 왔다.

**자동승인은 이전에 한 번 있었다가 제거됐다.** 판정이 느슨해 엉뚱한 문서로도 통과했기
때문이다. 승인은 되돌리기 비싼 동작이다 — 초대코드가 나가고 알림톡이 발송되고, 그 코드로
직원이 가입하기 시작하면 되돌릴 때 이용자 데이터가 이미 쌓여 있다.

## 결정

**자동승인을 재도입하되, 통과 기준을 "확실할 때만" 으로 좁힌다.**

`functions/src/triggers/autoApproveOrgApplication.ts` 가 `organizations` onCreate 에서
증빙 이미지를 Gemini 로 읽고, **네 조건을 모두** 만족할 때만 승인한다:

| 조건 | 왜 |
|---|---|
| 기관명 일치(`nameMatch`) | 신청서의 기관명과 서류의 기관명이 같아야 한다. 표기 차이는 `normalizeName`(공백 제거·소문자화)이 흡수한다 |
| 고유번호 추출 성공 | 번호를 읽지 못했다는 것은 서류를 제대로 못 읽었다는 뜻이다 |
| 비영리 문서로 판정 | `isNonProfitDocument` — 고유번호증·사회복지시설 신고증 등 |
| 같은 고유번호의 기존 기관 없음 | 중복 등록·기관 탈취 방지 |

### 미통과는 `pending` 을 유지한다 — 자동 반려하지 않는다

이것이 이 결정의 핵심이다. 조건을 하나라도 놓치면 **아무 일도 하지 않고 사람 심사로 넘긴다.**

자동 반려를 넣지 않은 이유: OCR 은 스캔 품질·서류 양식에 따라 얼마든지 틀린다. 정상 기관이
자동으로 반려당하면 그 기관은 "우리가 뭘 잘못했는지" 를 알 수 없고, 서비스 입장에서는
정당한 고객을 잃는다. **거짓 승인과 거짓 반려의 비용이 비대칭이 아니라, 둘 다 비싸다** —
그래서 확실하지 않으면 판단을 미룬다.

같은 원칙이 `submitOrgApplication` 의 저장 전 서류 게이트에도 있다: 증서가 아닌 것으로
읽히면 거부하지만, **유형을 못 읽거나 OCR 자체가 실패하면 접수시킨다**
(`submitOrgApplicationDocumentGate.test.ts` 의 "불확실할 때는 막지 않는다" 그룹).

## 결과

- 명확한 신청은 사람 개입 없이 몇 초 안에 승인된다.
- 애매한 신청은 그대로 대기열에 남아 superAdmin 화면에 뜬다 — 예전과 같은 경험이다.
- 자동승인 경로도 초대코드를 `allocateInviteCode`(CSPRNG + 트랜잭션 중복 확인)로 발급한다.
  수동 승인(`approveOrganization`)·재발급(`regenerateInviteCode`)과 같은 함수다(R15).

## 남은 작업 / 주의

- **비용**: 이 트리거는 `submitOrgApplication` 의 저장 전 OCR 과 **별개로 한 번 더** Gemini 를
  호출한다. 즉 신청 1건 = OCR 2회다. 512MiB/120s 설정이며,
  `submitOrgApplication` 의 레이트리밋(이메일·IP·전역 3겹)이 그 상한을 정한다.
- **트리거는 onCreate 뿐이다.** 문서가 만들어진 뒤 증빙 파일이 바뀌어도 재심사가 돌지 않는다.
  Storage 의 `organizations/**` 클라이언트 쓰기를 닫은 것(R17)이 그 짝이다.
- 기준을 완화하려는 요청이 오면 **거짓 승인의 비용**(초대코드 발급 → 직원 가입 → 이용자
  민감정보 적재)을 먼저 계산한다. 되돌리기 어려운 방향이다.

## 관련

- `functions/src/triggers/autoApproveOrgApplication.ts` · `functions/src/utils/orgDocumentOcr.ts`
- [ADR-0016](0016-access-revocation-requires-claims-and-token.md) — 승인의 반대편(회수)
- [do-not-reintroduce.md](../../.agent/rules/do-not-reintroduce.md) R15 — 초대코드 발급 경로
