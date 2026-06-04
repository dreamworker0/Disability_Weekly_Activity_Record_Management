# /rollback — Firebase 배포 롤백 워크플로우

배포 후 문제가 발생했을 때 **이전 버전으로 신속하게 롤백**하는 절차입니다.

---

## 1. Hosting 롤백 (프론트엔드)

### 1-1. 최근 배포 이력 확인

```powershell
firebase hosting:releases:list --limit 10
```

출력 예시:
```
VERSION   CREATED_AT            STATUS    SIZE
v10       2026-06-04T03:30:00Z  ACTIVE    1.2MB
v9        2026-06-03T14:00:00Z  FINALIZED 1.1MB
v8        2026-06-02T10:00:00Z  FINALIZED 1.1MB
```

### 1-2. 특정 버전으로 롤백

```powershell
# 버전 ID는 위 이력에서 확인 (예: sites/disability-record-app/releases/v9)
firebase hosting:clone disability-record-app:v9 disability-record-app:live
```

또는 Firebase Console에서:
> **Hosting → 배포 이력 → 해당 버전 클릭 → "이 버전 롤백"** 버튼

---

## 2. Functions 롤백

Cloud Functions는 직접 롤백 명령이 없습니다. **이전 코드로 재배포**하는 방식을 사용합니다.

```powershell
# 1. 롤백하려는 커밋으로 이동 (로컬)
git log --oneline -10

# 2. 해당 커밋 체크아웃 (임시)
git stash          # 현재 변경사항 임시 저장
git checkout <commit-hash> -- functions/src/

# 3. Functions 재배포
firebase deploy --only functions

# 4. 복구 후 원래 상태로 돌아오기
git checkout HEAD -- functions/src/
git stash pop
```

---

## 3. Firestore Rules 롤백

```powershell
# 보안 규칙 이전 버전 확인
firebase firestore:rules:releases:list

# 이전 규칙을 firestore.rules에 붙여넣은 후 재배포
firebase deploy --only firestore:rules
```

---

## 4. 롤백 판단 기준

| 상황 | 조치 |
|------|------|
| 프론트엔드 흰 화면 / JS 에러 | Hosting 롤백 (1-2) |
| 로그인 불가 / 인증 오류 | Hosting 롤백 → Auth 규칙 확인 |
| Firestore 권한 거부 대량 발생 | Firestore Rules 롤백 (3) |
| Cloud Function 500 에러 | Functions 롤백 (2) + `/logs` 워크플로우로 원인 확인 |
| 데이터 오염 | 롤백 전 `/db-export` 워크플로우로 현재 상태 백업 후 진행 |

---

## 5. 롤백 후 체크리스트

- [ ] 사용자 접속 정상 확인
- [ ] Sentry 에러 대시보드에서 신규 에러 감소 확인
- [ ] `/logs` 워크플로우로 Functions 로그 확인
- [ ] 원인 분석 후 수정 코드 준비
- [ ] `/ci-check` 통과 후 재배포
