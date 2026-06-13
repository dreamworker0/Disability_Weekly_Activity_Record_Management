---
name: sync-agents
description: AGENTS_SHARED.md 변경 시 CLAUDE.md와 .agent/agents.md 양쪽 동기화 점검
---

# 에이전트 설정 동기화 점검 워크플로우

`AGENTS_SHARED.md`, `CLAUDE.md`, `.agent/agents.md` 간의 정합성을 점검한다.

## 점검 항목

### 1. 공유 규칙 정합성
- `AGENTS_SHARED.md`의 S1~S7 규칙이 `.agent/agents.md`의 D7~D19와 모순되지 않는지 확인
- `AGENTS_SHARED.md`의 기술 스택 정보가 `CLAUDE.md`와 일치하는지 확인

### 2. 스킬 매핑 동기화
- `.agent/skills/`에 실제 존재하는 스킬 목록과 `CLAUDE.md`의 스킬 매핑 테이블이 일치하는지 확인
- 아카이브된 스킬(`_archive/`)이 매핑 테이블에 남아있지 않은지 확인

### 3. 점검 스크립트

// turbo
```powershell
# 1. 스킬 디렉토리 vs CLAUDE.md 매핑 비교
Write-Host "`n🔍 [1/3] 스킬 디렉토리 vs CLAUDE.md 매핑 비교" -ForegroundColor Cyan

$skillDirs = Get-ChildItem ".agent\skills" -Directory | Where-Object { $_.Name -ne '_archive' } | ForEach-Object { $_.Name }
$claudeMd = Get-Content "CLAUDE.md" -Raw

$missing = @()
$extra = @()

foreach ($skill in $skillDirs) {
    if ($claudeMd -notmatch [regex]::Escape($skill)) {
        $missing += $skill
    }
}

if ($missing.Count -gt 0) {
    Write-Host "⚠️  CLAUDE.md에 매핑 누락된 스킬:" -ForegroundColor Yellow
    $missing | ForEach-Object { Write-Host "   - $_" }
} else {
    Write-Host "✅ 모든 스킬이 CLAUDE.md에 매핑됨" -ForegroundColor Green
}

# 2. AGENTS_SHARED.md 존재 여부
Write-Host "`n🔍 [2/3] AGENTS_SHARED.md 존재 여부" -ForegroundColor Cyan
if (Test-Path "AGENTS_SHARED.md") {
    Write-Host "✅ AGENTS_SHARED.md 존재" -ForegroundColor Green
} else {
    Write-Host "❌ AGENTS_SHARED.md 없음 — 생성 필요" -ForegroundColor Red
}

# 3. 아카이브된 스킬이 매핑에 남아있는지 확인
Write-Host "`n🔍 [3/3] 아카이브 스킬 잔존 확인" -ForegroundColor Cyan
if (Test-Path ".agent\skills\_archive") {
    $archived = Get-ChildItem ".agent\skills\_archive" -Directory | ForEach-Object { $_.Name }
    $stale = @()
    foreach ($arch in $archived) {
        if ($claudeMd -match [regex]::Escape($arch)) {
            $stale += $arch
        }
    }
    if ($stale.Count -gt 0) {
        Write-Host "⚠️  아카이브된 스킬이 CLAUDE.md에 여전히 참조됨:" -ForegroundColor Yellow
        $stale | ForEach-Object { Write-Host "   - $_" }
    } else {
        Write-Host "✅ 아카이브 스킬 정리 완료" -ForegroundColor Green
    }
} else {
    Write-Host "ℹ️  아카이브 디렉토리 없음 (정상)" -ForegroundColor Gray
}

Write-Host "`n📋 동기화 점검 완료" -ForegroundColor Cyan
```
