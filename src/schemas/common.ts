import { z } from 'zod';
import { Timestamp, WithFieldValue, PartialWithFieldValue, SetOptions } from 'firebase/firestore';
import type { QueryDocumentSnapshot, DocumentData, FirestoreDataConverter } from 'firebase/firestore';
import { captureError } from '../lib/sentry';
import { withSentry } from '../lib/sentryLazy';

/**
 * Zod `.catch()` 시 발생하는 에러를 로깅(Sentry)하고 폴백값을 반환하는 유틸리티
 */
export function withCatchLog<T>(fallbackValue: T): (ctx: { error: unknown; input: unknown }) => T {
    return (ctx) => {
        let typeStr: string;
        try {
            typeStr = Object.prototype.toString.call(ctx?.input);
            if (ctx?.input && typeof ctx.input === 'object' && 'id' in ctx.input) {
                typeStr += ` id: ${(ctx.input as Record<string, unknown>).id}`;
            }
        } catch {
            typeStr = "unparseable";
        }
        
        const errorMsg = `[Zod Catch Fallback] Parsing failed for type ${typeStr}`;
        console.warn(errorMsg, ctx?.error, 'Input:', ctx?.input);
        
        // Sentry를 직접 호출하여 토스트 알림을 띄우지 않고, 레벨을 warning으로 설정
        withSentry(Sentry => Sentry.captureMessage(errorMsg, {
            level: 'warning',
            extra: {
                input: ctx?.input,
                fallbackValue,
                zodError: ctx?.error && typeof (ctx.error as Record<string, unknown>).format === 'function' ? (ctx.error as z.ZodError).format() : ctx?.error
            }
        }));
        
        return fallbackValue;
    };
}

/** Firestore Timestamp → Date 변환 스키마 (공통) */
export const timestampSchema = z.union([
    z.instanceof(Timestamp).transform(t => t.toDate()),
    z.date(),
    z.null(),
]).nullable();

/**
 * 날짜 필드 공통 스키마 — Firestore Timestamp / ISO 문자열 / Date 를 모두 받아
 * ISO 문자열로 정규화한다. fromDoc 의 수동 toDate() 변환을 대체한다.
 * (번들 분할 환경에서 instanceof 가 어긋날 수 있어 toDate 메서드 유무로 판별)
 */
export const dateStringOrTimestamp = z.union([
    z.string(),
    z.custom<Timestamp>((val) => !!val && typeof (val as { toDate?: unknown }).toDate === 'function')
        .transform((t) => t.toDate().toISOString()),
    z.date().transform((d) => d.toISOString()),
]);
/**
 * Zod 스키마를 이용한 Firestore Converter를 생성합니다.
 * @param schema 변환에 사용할 Zod Object Schema
 * @returns FirestoreDataConverter
 */
/**
 * 검증에 실패한 문서의 대체값 — parseDoc.createDocParser 와 같은 정책.
 *
 * 1순위: 스키마의 안전한 기본값(`schema.parse({ id })`). 이 저장소 스키마는 필드마다 `.catch()` 를
 *        두므로 대부분 여기서 끝난다 — 화면은 빈 값으로 그려지고 깨진 값(미변환 Timestamp 등)이
 *        렌더까지 흘러가지 않는다.
 * 2순위: 기본값을 만들 수 없는 스키마(필수 필드에 .catch 없음)면 원본에 id 를 덮어 돌려준다 —
 *        렌더 크래시를 막는 최후 수단이다.
 * 예전에는 항상 2순위였다(검증되지 않은 원본 반환).
 */
function fallbackFor<T extends z.ZodTypeAny>(schema: T, id: string, data: Record<string, unknown>): z.infer<T> {
    const safe = schema.safeParse({ id });
    if (safe.success) return safe.data;
    return { ...data, id } as z.infer<T>;
}

export function createZodConverter<T extends z.ZodTypeAny>(schema: T): FirestoreDataConverter<z.infer<T> & { id: string }> {
    return {
        toFirestore(modelObject: WithFieldValue<z.infer<T> & { id: string }> | PartialWithFieldValue<z.infer<T> & { id: string }>): DocumentData {
            const data = modelObject as Record<string, unknown>;
            const { id: _id, ...rest } = data;
            return rest;
        },
        fromFirestore(snapshot: QueryDocumentSnapshot): z.infer<T> & { id: string } {
            const data = snapshot.data() || {};
            const parsed = schema.safeParse(data);
            if (!parsed.success) {
                const firstError = parsed.error.issues[0];
                const errorDetail = firstError ? `${firstError.path.join('.')}: ${firstError.message}` : 'Unknown Zod Error';
                const errorMsg = `[Zod] Parsing failed for ${snapshot.ref.path} - ${errorDetail}`;
                
                captureError(new Error(errorMsg), {
                    docId: snapshot.id,
                    path: snapshot.ref.path,
                    errors: parsed.error.format(),
                    rawData: data,
                });
                return { ...(fallbackFor(schema, snapshot.id, data) as Record<string, unknown>), id: snapshot.id } as z.infer<T> & { id: string };
            }
            return { ...(parsed.data as Record<string, unknown>), id: snapshot.id } as z.infer<T> & { id: string };
        }
    };
}

/**
 * Snapshot 또는 일반 객체를 Zod 스키마로 안전하게 파싱하여 반환하는 헬퍼 함수
 * 캐스팅(as unknown as)을 대체하고 타입 안정성을 보장합니다.
 */
export function fromFirestore<T extends z.ZodTypeAny>(
    snapshot: QueryDocumentSnapshot | DocumentData,
    schema: T
): z.infer<T> {
    let data;
    let id: string;
    if (snapshot && typeof snapshot.data === 'function') {
        data = snapshot.data();
        id = snapshot.id;
    } else {
        data = snapshot;
        id = snapshot?.id || '';
    }

    // id 는 마지막에 — 문서 안에 id 필드가 있어도 스냅샷 id 가 이긴다(parseDoc 과 같다).
    const parsed = schema.safeParse({ ...data, id });
    if (!parsed.success) {
        const firstError = parsed.error.issues[0];
        const errorDetail = firstError ? `${firstError.path.join('.')}: ${firstError.message}` : 'Unknown Zod Error';
        const errorMsg = `[Zod] Parsing failed for doc ${id} - ${errorDetail}`;
        
        captureError(new Error(errorMsg), {
            docId: id,
            errors: parsed.error.format(),
            rawData: data,
        });
        
        return fallbackFor(schema, id, (data ?? {}) as Record<string, unknown>);
    }
    
    return parsed.data;
}
