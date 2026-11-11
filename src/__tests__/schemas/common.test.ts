import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import { withCatchLog, createZodConverter } from '../../schemas/common';
import * as sentryLib from '../../lib/sentry';
import * as Sentry from '@sentry/react';

// Sentry captureError 모의(Mock)
vi.mock('../../lib/sentry', () => ({
  captureError: vi.fn(),
}));

// sentryApi 가 재수출하는 심볼 전부를 제공해야 re-export 해석이 깨지지 않는다
vi.mock('@sentry/react', () => ({
  init: vi.fn(),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  setUser: vi.fn(),
  setTag: vi.fn(),
  setMeasurement: vi.fn(),
  browserTracingIntegration: vi.fn(),
}));

describe('schemas/common', () => {
  describe('withCatchLog', () => {
    it('should return the fallback value when validation fails', async () => {
      // String schema that falls back to 'default' using withCatchLog
      const schema = z.string().catch(withCatchLog('default'));

      const result = schema.parse(123); // Invalid input (number instead of string)

      expect(result).toBe('default');
      // Sentry 리포팅은 withSentry(동적 import) 뒤에 비동기로 일어난다
      await vi.waitFor(() => expect(Sentry.captureMessage).toHaveBeenCalled());
    });

    it('should return the parsed value when validation succeeds', () => {
      const schema = z.string().catch(withCatchLog('default'));
      
      const result = schema.parse('valid string');
      
      expect(result).toBe('valid string');
    });
  });

  describe('createZodConverter', () => {
    const testSchema = z.object({
      name: z.string(),
      age: z.number(),
    });

    const converter = createZodConverter(testSchema);

    it('toFirestore should remove the id field', () => {
      const modelObject = { id: 'doc-1', name: 'John', age: 30 };
      const firestoreData = converter.toFirestore(modelObject);
      
      expect(firestoreData).toEqual({ name: 'John', age: 30 });
      expect(firestoreData).not.toHaveProperty('id');
    });

    it('fromFirestore should parse valid data successfully', () => {
      const snapshot = {
        id: 'doc-1',
        ref: { path: 'users/doc-1' },
        data: () => ({ name: 'Alice', age: 25 }),
      } as unknown as import('firebase/firestore').QueryDocumentSnapshot;

      const result = converter.fromFirestore(snapshot);
      
      expect(result).toEqual({ id: 'doc-1', name: 'Alice', age: 25 });
    });

    it('fromFirestore should handle parsing failure gracefully and call captureError', () => {
      const snapshot = {
        id: 'doc-2',
        ref: { path: 'users/doc-2' },
        data: () => ({ name: 'Bob', age: 'twenty' }), // age should be number
      } as unknown as import('firebase/firestore').QueryDocumentSnapshot;

      const result = converter.fromFirestore(snapshot);
      
      // 이 테스트 스키마는 필수 필드에 .catch 가 없어 안전한 기본값을 못 만든다 → 최후 수단으로 원본+id
      expect(result).toEqual({ id: 'doc-2', name: 'Bob', age: 'twenty' });
      expect(sentryLib.captureError).toHaveBeenCalled();
    });

    it('fromFirestore — 기본값을 만들 수 있는 스키마면 깨진 원본 대신 안전한 기본값을 돌려준다', () => {
      const safeSchema = z.object({
        id: z.string().catch(''),
        name: z.string().catch(''),
        age: z.number().catch(0),
        tags: z.array(z.string()).catch([]),
      }).refine((v) => v.age >= 0, 'age 음수');
      const safeConverter = createZodConverter(safeSchema);
      const snapshot = {
        id: 'doc-3',
        ref: { path: 'users/doc-3' },
        data: () => ({ name: 'Carol', age: -5, tags: 'not-array' }),
      } as unknown as import('firebase/firestore').QueryDocumentSnapshot;

      const result = safeConverter.fromFirestore(snapshot);
      expect(result).toEqual({ id: 'doc-3', name: '', age: 0, tags: [] });
    });
  });
});
