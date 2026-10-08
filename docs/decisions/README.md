# 결정 기록 (ADR) · 알려진 아키텍처 부채

이 디렉터리는 코드만 봐서는 알 수 없는 **아키텍처 결정의 배경**과 **의도적으로 안고 가는 부채(debt)**를
레포에 박제한다. 이전에는 이런 지식이 개인 메모리·과거 PR 설명·구두로만 존재해, 새 기여자나 다른
에이전트 세션에서는 보이지 않았다. (관련: `OPERATIONS.md`, `ROLLBACK.md` — 운영/장애 플레이북)

## 컨벤션

- 파일명: `NNNN-kebab-제목.md` (4자리 일련번호)
- 상태(Status): `Accepted`(채택·적용 완료) · `진행 중`(부분 적용, 남은 단계 있음) · `부채`(미해결, 의식적으로 안고 감) · `Superseded`(다른 ADR로 대체)
- 한 결정/부채당 한 파일. 상황이 바뀌면 해당 파일의 "현재 상태"·"남은 작업"을 갱신한다.
- 새 ADR을 추가하면 아래 인덱스에 한 줄 추가.

## 인덱스

| # | 제목 | 상태 |
|---|------|------|
| [0001](0001-deploy-env-and-secret-hardening.md) | 배포 파이프라인 가드 — .env 검증 + Secret Manager 키 분리 | Accepted |
| [0002](0002-activityplans-unify-per-beneficiary.md) | activityPlans 이용자 단위 모델 통일 | 진행 중 |
| [0003](0003-voucherpayments-parallel-paths.md) | voucherPayments 평행 조회 경로·타입 미통합 | Accepted (필드명 통합 2026-10-07) |
| [0004](0004-city-group-type-settlement.md) | 시비 그룹형태(단가) 설정 + 통계 시비 정산표 | Accepted |
| [0005](0005-monthly-delta-cache-phased.md) | 월 데이터 델타 캐시 단계적 도입 (Phase 0~3 완료 — 하이브리드 리스너) | 채택 |
| [0006](0006-personal-data-audit-logging.md) | 개인정보 접속기록·변경 로그 (단계적 도입) | 완료 (Phase 0~3, 2026-08-03) |
| [0007](0007-dashboard-full-scan-cost.md) | 슈퍼관리자 대시보드 통계의 전체 기간 풀스캔 | 안 A 완료 (2026-08-22) · 안 B 부채 |
| [0008](0008-appcheck-auth-unknown-origin.md) | App Check — Authentication 미확인 요청 62% (원인 미규명) + enforce 보류 | 부분 해소 (Firestore enforce 2026-08-19) |
| [0009](0009-billing-basis-first-of-month.md) | 서비스 이용료 과금 기준 — 매월 1일 재적 인원 | Accepted |
| [0010](0010-activity-composition-ratio-denominator.md) | 활동 구성비(내부·외부·협력기관)의 분모 — 총 활동시간 | Accepted |
| [0011](0011-weekend-exclusion-single-source.md) | 주말·공휴일 제외 설정의 단일 진실 — scheduleSettings 이력 | Accepted |
| [0012](0012-scheduled-termination-and-entry-block.md) | 예정 종결일 허용과 종결일 이후 입력 차단 | Accepted |
| [0013](0013-beneficiary-hard-delete-guard.md) | 이용자 하드 삭제 차단 — 캐스케이드 대신 종결 처리로 유도 | Accepted |
| [0014](0014-backup-retention-90-days.md) | Firestore 백업 보존기간 90일 — 파기 의무가 기준 | Accepted |
| [0015](0015-org-auto-approval-strict-criteria.md) | 기관 신청 자동승인 — 엄격 기준, 미통과는 pending 유지(자동 반려 없음) | Accepted |
| [0016](0016-access-revocation-requires-claims-and-token.md) | 접근 회수 = claims 삭제 + refresh token 폐기 + Auth disable (status 는 권한이 아니다) | Accepted |
| [0017](0017-native-print-over-dom-capture-pdf.md) | 인쇄·PDF 를 네이티브 인쇄로 일원화 (DOM 캡처 폐기) | Accepted |
| [0018](0018-invite-code-server-only-lifecycle.md) | 초대코드는 서버만 발급하고, 가입이 권한을 주지 않는다 | Accepted |
| [0019](0019-midnight-crossover-counts-as-zero.md) | 역순 시각(자정 넘김) 활동기록은 0시간 — 계산 정본 하나, 플래그 없음 | Accepted |
| [0020](0020-backup-verified-before-purge.md) | 백업 성공이 확인된 주에만 영구 삭제 — 요청 접수는 성공이 아니다 | Accepted |
| [0021](0021-voucher-cancel-pairing-single-rule.md) | 바우처 승인취소는 원결제와 짝지어 뺀다 — 대조와 월 합계가 같은 규칙 | Accepted |
