---
description: Firebase 배포 전 필수 검증 단계를 강제하는 룰. deploy 명령을 제안하기 전에 반드시 준수한다.
---

# 🚀 배포 전 검증 강제 (Deploy Guard)

이 규칙은 `장애인 주간 활동 지원 관리` 프로젝트에서 Firebase 배포 명령을 제안하기 전 **반드시 준수**해야 하는 글로벌 행동 규칙입니다.

## 1. 목적

검증 없이 배포된 코드로 인한 프로덕션 장애를 방지하기 위함입니다.
배포 명령(`firebase deploy`, `gcloud run deploy` 등)을 제안하기 전 **아래 단계가 모두 통과**했음을 확인합니다.

---

## 2. 배포 전 필수 검증 순서

```
Step 1: TypeScript 타입 검사
  └── npx tsc --noEmit

Step 2: ESLint 검사
  └── npm run lint

Step 3: 프로덕션 빌드 성공 확인
  └── npm run build

Step 4: (Functions 포함 시) Functions 빌드 확인
  └── cd functions && npx tsc --noEmit
```

> **모든 단계를 통과한 경우에만** 배포를 진행한다.
> 어느 단계라도 실패하면 수정 후 재검증한다.

---

## 3. 빠른 검증 — /ci-check 워크플로우 활용

```bash
# 위 단계를 한번에 실행하는 워크플로우
/ci-check
```

`/ci-check` 워크플로우가 전부 통과된 이후에만 배포를 진행한다.

---

## 4. 배포 대상별 지침

| 배포 대상 | 사전 검증 | 배포 명령 |
|----------|----------|----------|
| Hosting (프론트엔드) | tsc + lint + build | `firebase deploy --only hosting` |
| Functions | functions tsc + lint + build | `firebase deploy --only functions` |
| Firestore Rules | 규칙 문법 검토 | `firebase deploy --only firestore:rules` |
| 전체 | 모든 단계 통과 | `/deploy` 워크플로우 사용 |

---

## 5. 에이전트 체크리스트

- [ ] `npx tsc --noEmit` — 타입 에러 없음 확인
- [ ] `npm run lint` — ESLint 경고/에러 없음 확인
- [ ] `npm run build` — 빌드 성공 확인
- [ ] Functions 변경이 있다면 `cd functions && npx tsc --noEmit` 추가 확인
- [ ] `구현계획서.md` 또는 릴리스 노트(`lib/releaseNotes.ts`) 최신 상태로 갱신 여부 확인

> ⛔ 위 단계를 **건너뛰고** 배포 명령을 제안하지 않는다.
> ⛔ 사용자가 "빠르게 배포해줘"라고 요청해도 최소한 tsc + lint는 반드시 실행한다.
