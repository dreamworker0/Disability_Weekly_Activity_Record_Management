---
description: Cloud Storage의 임시 폴더에 쌓이는 데이터에 수명 주기를 설정하여 비용을 절감하는 워크플로우 파일
---

# Cloud Storage 자동 삭제(Lifecycle) 설정 워크플로우

> ⚠️ **규칙을 바꿨으면 반드시 다시 적용해야 한다.** `storage-lifecycle.json` 을 수정하는 것만으로는
> 버킷에 아무 변화도 일어나지 않는다 — 아래 `gsutil lifecycle set` 을 실행해야 반영된다.
> `firebase deploy` 는 이 파일을 배포하지 않는다.

Firebase Cloud Storage는 시간이 지남에 따라 임시 파일들(`temp/`, `exports/` 등)이 누적되어 하드디스크 보관 요금이 증가할 수 있습니다. 
이를 방지하기 위해 생성해놓은 `storage-lifecycle.json` 규칙을 수명 주기에 등록해야 합니다.

현재 규칙은 두 갈래이고, **목적이 서로 다르다**:

| 접두사 | 보존 | 목적 |
|---|---|---|
| `temp/`, `temp_exports/`, `ocr_images/` | 30일 | 비용 절감 (임시 파일 누적 방지) |
| `feedbacks/` | 90일 | **개인정보 파기** — 피드백 첨부 스크린샷에는 수급자 정보가 담긴 화면이 찍힐 수 있고, `getDownloadURL()` 토큰 URL 은 보안 규칙을 우회하는 영구 공개 링크다. 내부관리계획 제11조 참고 |

`feedbacks/` 는 비용이 아니라 **법정 파기 의무** 쪽이므로 임의로 늘리거나 지우지 말 것.

이 워크플로우를 실행하려면 먼저 **GCP(Google Cloud CLI)가 설치**되어 있고, 로그인이 되어 있어야 합니다.

1. 터미널(혹은 PowerShell)에서 다음 명령을 실행하여 현재 로그인 상태와 프로젝트를 확인합니다.
```bash
gcloud auth login
gcloud config set project [YOUR_PROJECT_ID]
```

2. 루트 경로에 저장된 `storage-lifecycle.json` 파일을 대상 스토리지 버킷에 적용합니다. 이 프로젝트의 **기본 버킷은 `disability-record-app.firebasestorage.app`** 입니다 — `.appspot.com` 버킷은 존재하지 않습니다(2024-10 이후 생성 프로젝트의 기본 버킷 이름 규칙). 확실하지 않으면 `gsutil ls` 로 실제 버킷 목록을 먼저 확인하세요.
```bash
gsutil lifecycle set storage-lifecycle.json gs://[YOUR_BUCKET_NAME]
```

3. 올바르게 설정되었는지 다음 명령으로 확인합니다.
```bash
gsutil lifecycle get gs://[YOUR_BUCKET_NAME]
```

위 명령어들을 통해 30일이 초과한 특정 폴더 안의 이미지들은 완전히 자동 삭제되어 추가 요금 청구를 막아줍니다.
