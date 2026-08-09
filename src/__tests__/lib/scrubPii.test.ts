import { describe, expect, it } from 'vitest';
import { scrubPiiObject, scrubPiiString, scrubSentryEvent } from '../../lib/scrubPii';

/**
 * scrubPii — Sentry(국외 수탁자)로 나가기 직전 개인정보를 가리는 마지막 게이트.
 *
 * 이 로직이 뚫리면 수급자 이름·생년월일·장애유형·연락처가 그대로 미국 서버로 이전된다.
 * 특히 스키마 파싱 실패 경로가 Firestore 원본 문서를 `rawData` 로 통째로 보내는 것을 막는 게 핵심이다.
 */
describe('scrubPiiString', () => {
    it('전화번호를 가린다', () => {
        expect(scrubPiiString('연락처는 010-1234-5678 입니다')).toBe('연락처는 [전화번호 감춤] 입니다');
    });

    it('주민등록번호를 가린다', () => {
        expect(scrubPiiString('900101-1234567')).toBe('[주민번호 감춤]');
    });

    it('이메일을 가린다', () => {
        expect(scrubPiiString('문의: hong@example.com')).toBe('문의: [이메일 감춤]');
    });

    it('가릴 것이 없으면 원문을 유지한다', () => {
        expect(scrubPiiString('저장에 실패했습니다')).toBe('저장에 실패했습니다');
    });
});

describe('scrubPiiObject', () => {
    it('수급자 문서(rawData)의 민감정보를 키 기준으로 가린다', () => {
        const raw = {
            name: '홍길동',
            birthDate: '1990-01-01',
            gender: '남',
            disabilityType: '지적',
            orgId: 'org-A',
        };
        const out = scrubPiiObject({ rawData: raw });
        const scrubbed = out.rawData as Record<string, unknown>;
        expect(scrubbed.name).toBe('[감춤]');
        expect(scrubbed.birthDate).toBe('[감춤]');
        expect(scrubbed.gender).toBe('[감춤]');
        expect(scrubbed.disabilityType).toBe('[감춤]');
        // 개인정보가 아닌 키는 유지되어 장애 대응 단서로 남는다
        expect(scrubbed.orgId).toBe('org-A');
    });

    it('전화·이메일 키는 형태를 남겨 마스킹한다', () => {
        const out = scrubPiiObject({ applicantPhone: '010-1234-5678', applicantEmail: 'a@b.com' });
        expect(out.applicantPhone).toBe('010****78');
        expect(out.applicantEmail).toBe('a***@b.com');
    });

    it('기관명 같은 비-PII 키는 지우지 않는다', () => {
        const out = scrubPiiObject({ orgName: '행복복지관', centerName: '중앙센터' });
        expect(out.orgName).toBe('행복복지관');
        expect(out.centerName).toBe('중앙센터');
    });

    it('자격증명 키를 가린다', () => {
        const out = scrubPiiObject({ authToken: 'abc123', apiKey: 'secret' });
        expect(out.authToken).toBe('[감춤]');
        expect(out.apiKey).toBe('[감춤]');
    });

    it('입력 객체를 변형하지 않는다', () => {
        const raw = { name: '홍길동' };
        scrubPiiObject({ rawData: raw });
        expect(raw.name).toBe('홍길동');
    });

    it('순환 참조에서 무한 루프에 빠지지 않는다', () => {
        const a: Record<string, unknown> = { name: '홍길동' };
        a.self = a;
        expect(() => scrubPiiObject({ node: a })).not.toThrow();
    });

    it('PII 키 아래 값은 배열이어도 통째로 가린다', () => {
        // name 은 PII 키이므로 타입과 무관하게 전부 감춘다(가장 안전한 쪽).
        const out = scrubPiiObject({ name: ['홍길동', '김철수'] });
        expect(out.name).toBe('[감춤]');
    });

    it('중립 키 아래 배열 원소의 PII 필드는 각각 가린다', () => {
        const out = scrubPiiObject({ list: [{ name: '홍길동', orgId: 'org-A' }] });
        const first = (out.list as Array<Record<string, unknown>>)[0];
        expect(first.name).toBe('[감춤]');
        expect(first.orgId).toBe('org-A');
    });
});

describe('scrubSentryEvent', () => {
    it('event.extra 를 스크러빙한다 (captureError context 경로)', () => {
        const event = { extra: { context: 'updateUser', data: { name: '홍길동', phone: '010-1234-5678' } } };
        const out = scrubSentryEvent(event);
        const data = (out.extra?.data) as Record<string, unknown>;
        expect(data.name).toBe('[감춤]');
        expect(data.phone).toBe('010****78');
    });

    it('예외 메시지 문자열에 박힌 값을 가린다', () => {
        const event = { exception: { values: [{ value: '저장 실패: 010-1234-5678' }] } };
        const out = scrubSentryEvent(event);
        expect(out.exception?.values?.[0]?.value).toBe('저장 실패: [전화번호 감춤]');
    });

    it('breadcrumb.data 를 스크러빙한다', () => {
        const event = { breadcrumbs: [{ data: { email: 'a@b.com' } }] };
        const out = scrubSentryEvent(event);
        expect(out.breadcrumbs?.[0]?.data?.email).toBe('a***@b.com');
    });

    it('스크러빙할 것이 없는 이벤트는 그대로 통과시킨다', () => {
        const event = { message: '정상 로그' };
        expect(scrubSentryEvent(event).message).toBe('정상 로그');
    });
});
