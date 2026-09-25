import React, { useEffect, useRef, useState } from 'react';
import { Clock } from 'lucide-react';
import { isCompleteTime, parseTimeInput } from '../../../../lib/activityRecordTime';

/** 피커 모드에서 완전한 시간이 입력된 뒤 저장까지 기다리는 시간(ms) — 타이핑 중간값 저장을 막는다 */
const COMMIT_DELAY_MS = 700;

/** 터치 기기는 네이티브 피커(휠)가 훨씬 빠르므로 기본 모드를 피커로 둔다 */
function prefersNativePicker(): boolean {
  try {
    return !!window.matchMedia?.('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

type Mode = 'text' | 'picker';

interface Props {
  /** 저장된 값(없으면 계획/기본값 폴백)으로 해석된 표시 시간 'HH:MM' */
  value: string;
  /** 완전한 'HH:MM' 이고 기존 값과 다를 때만 호출된다 */
  onCommit: (value: string) => void;
  ariaLabel: string;
  className?: string;
}

/**
 * 활동기록 슬롯의 시작/종료 시간 입력.
 *
 * ## 왜 직접 만들었나
 * 1) 네이티브 `<input type="time">` 은 키보드로 시(hour)만 입력된 중간 상태에서 value 가 ''가 된다.
 *    이 값을 매 키스트로크마다 상위로 올려 저장하면 빈 값이 Firestore 에 덮어써지고,
 *    상위 폴백 체인(기록→계획→기본값)이 다시 걸려 입력값이 되돌아가 키보드 입력이 불가능해진다.
 * 2) 한국어 로케일에서 네이티브 time 입력의 오전/오후 칸은 숫자로 입력할 수 없어(화살표 키 필요)
 *    "숫자만 쳐서 끝내고 싶다"는 요구를 만족시킬 수 없다.
 *
 * ## 동작
 * - **text 모드(기본 — 마우스/키보드 기기)** — `1150` · `950` · `13시20분` · `오후 1:30` 등을 파싱해
 *   'HH:MM' 으로 저장한다. Enter/포커스 이탈에 저장, Esc 로 취소, 해석 불가면 원래 값 복귀.
 *   오른쪽 시계 버튼으로 네이티브 피커를 열 수 있고, 편집이 끝나면 기본 모드로 돌아온다.
 * - **picker 모드(기본 — 터치 기기)** — 네이티브 `<input type="time">`.
 *   완전한 'HH:MM' 이 될 때만 디바운스 후 1회 저장한다(위 1번 문제 회피).
 */
export function SlotTimeInput({ value, onCommit, ariaLabel, className }: Props) {
  const defaultModeRef = useRef<Mode>(prefersNativePicker() ? 'picker' : 'text');
  const [mode, setMode] = useState<Mode>(defaultModeRef.current);
  /** null = 편집 중 아님(상위 value 표시), 그 외 = 편집 중인 입력값 */
  const [draft, setDraft] = useState<string | null>(null);
  /** 이벤트 핸들러가 리렌더 전에 최신 draft 를 읽어야 하므로 ref 를 함께 유지한다 */
  const draftRef = useRef<string | null>(null);
  /** 방금 시계 버튼으로 피커 모드에 들어왔는지 — 포커스/피커 열기용 */
  const openPickerRef = useRef(false);
  const pickerRef = useRef<HTMLInputElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 아직 저장되지 않은 완전한 입력값(피커 모드 디바운스 대기분) */
  const pendingRef = useRef<string | null>(null);
  /** 상위 value 가 아직 따라오지 않은 사이의 중복 저장을 막는다 */
  const lastCommittedRef = useRef<string | null>(null);
  const onCommitRef = useRef(onCommit);
  const valueRef = useRef(value);
  const modeRef = useRef<Mode>(mode);

  useEffect(() => {
    onCommitRef.current = onCommit;
    valueRef.current = value;
    modeRef.current = mode;
  }, [onCommit, value, mode]);

  const setDraftValue = (next: string | null) => {
    draftRef.current = next;
    setDraft(next);
  };

  // 상위 value 가 바뀌면(저장 반영 완료 또는 타 기기 수정) 중복 저장 가드를 리셋하고,
  // 편집값과 같아진 경우에는 draft 를 놓아 준다. 값이 달라진 경우에는 입력 중인 값을 지우지 않는다.
  useEffect(() => {
    lastCommittedRef.current = null;
    if (draftRef.current !== null && draftRef.current === value) setDraftValue(null);
  }, [value]);

  // 시계 버튼 → 네이티브 피커 열기. showPicker 미지원/차단이면 포커스만 줘도
  // 사용자가 입력 안의 시계 아이콘으로 열 수 있다(그레이스풀 디그레이드).
  useEffect(() => {
    if (mode !== 'picker' || !openPickerRef.current) return;
    openPickerRef.current = false;
    const el = pickerRef.current;
    if (!el) return;
    el.focus();
    try {
      el.showPicker?.();
    } catch {
      /* 사용자 제스처 소실 등 — 포커스만으로 충분 */
    }
  }, [mode]);

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  /** 완전한 값이고, 현재 값·직전 저장값과 다를 때만 상위로 올린다 */
  const commit = (next: string | null) => {
    if (next === null || !isCompleteTime(next)) return;
    if (next === valueRef.current || next === lastCommittedRef.current) return;
    lastCommittedRef.current = next;
    onCommitRef.current(next);
  };

  const commitPending = () => {
    clearTimer();
    const pending = pendingRef.current;
    pendingRef.current = null;
    commit(pending);
  };

  // 저장 대기 중 언마운트(패널 닫기 등)돼도 입력을 잃지 않도록 저장한다
  useEffect(() => () => {
    clearTimer();
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (pending !== null) {
      commit(pending);
      return;
    }
    // text 모드는 Enter/blur 에만 저장하므로 미저장 입력이 남아 있을 수 있다
    if (modeRef.current === 'text' && draftRef.current !== null) {
      commit(parseTimeInput(draftRef.current));
    }
  }, []);

  // ── picker 모드 ────────────────────────────────────────────────
  const handlePickerChange = (next: string) => {
    setDraftValue(next);
    clearTimer();
    if (!isCompleteTime(next)) {
      // 불완전/빈 값은 저장 대상이 아니다 (직전 대기값도 폐기 — 계속 고치는 중)
      pendingRef.current = null;
      return;
    }
    pendingRef.current = next;
    timerRef.current = setTimeout(commitPending, COMMIT_DELAY_MS);
  };

  const handlePickerBlur = () => {
    commitPending();
    // 완전한 입력은 그대로 두고(상위 반영 대기), 불완전한 입력은 원래 값으로 되돌린다
    if (!isCompleteTime(draftRef.current)) setDraftValue(null);
    setMode(defaultModeRef.current);
  };

  // ── text 모드 ──────────────────────────────────────────────────
  const commitText = () => {
    clearTimer();
    pendingRef.current = null;
    if (draftRef.current === null) return; // 편집하지 않음
    const parsed = parseTimeInput(draftRef.current);
    if (parsed === null) {
      setDraftValue(null); // 해석 불가 → 저장하지 않고 원래 값 복귀
      return;
    }
    setDraftValue(parsed);
    commit(parsed);
  };

  const handleTextKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.currentTarget.blur(); // blur 핸들러가 저장한다 (이중 저장 방지)
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setDraftValue(null); // ref 를 먼저 비워 뒤따르는 blur 가 저장하지 않게 한다
      e.currentTarget.blur();
    }
  };

  if (mode === 'picker') {
    return (
      <input
        ref={pickerRef}
        type="time"
        aria-label={ariaLabel}
        className={className}
        value={draft ?? value}
        onChange={(e) => handlePickerChange(e.target.value)}
        onBlur={handlePickerBlur}
      />
    );
  }

  return (
    <div className="relative flex items-center w-full max-w-[130px]">
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="09:00"
        aria-label={ariaLabel}
        title="숫자만 입력해도 됩니다 (예: 1150 → 11:50)"
        className={`${className ?? ''} pr-7`}
        value={draft ?? value}
        onChange={(e) => setDraftValue(e.target.value)}
        onKeyDown={handleTextKeyDown}
        onBlur={commitText}
      />
      <button
        type="button"
        // blur 로 인한 값 복귀보다 먼저 저장되도록 mousedown 단계에서 처리한다
        onMouseDown={(e) => {
          e.preventDefault();
          commitText();
          openPickerRef.current = true;
          setMode('picker');
        }}
        className="absolute right-1 p-1 text-surface-500 dark:text-surface-400 hover:text-primary-600 dark:hover:text-primary-400 rounded transition-colors"
        aria-label={`${ariaLabel} 선택기 열기`}
        title="시간 선택기 열기"
      >
        <Clock className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

export default React.memo(SlotTimeInput);
