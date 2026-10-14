/**
 * 에이전트 훅 공용 — 편집 대상 경로를 저장소 루트 기준으로 정규화한다.
 *
 * 훅 셋(`post-edit-check` · `pre-edit-guard`)이 같은 판정을 해야 하는데, 예전에는 각자
 * 복사본을 갖고 있었다. 그러다 한쪽만 고쳐지면 "한 훅은 막는데 다른 훅은 통과시키는" 상태가
 * 되고, 그건 조용히 일어난다. 이 파일이 유일한 구현이다.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 저장소 루트 — 이 파일 위치(scripts/agent-hooks/)에서 역산한다(cwd 에 의존하지 않는다). */
export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * 저장소 루트 기준 상대경로(`/` 구분자)로 정규화한다. 저장소 밖이면 `null`.
 *
 * 이 저장소는 **Windows 와 리눅스(클라우드 세션) 양쪽에서** 작업된다. 그래서 "저장소 밖"
 * 판정도 양쪽 형식을 함께 봐야 한다 — 리눅스의 `path.resolve` 는 `C:/x` 를 절대경로로 보지
 * 않아 저장소 **안** 상대경로로 접어 버린다. 드라이브 문자 접두어는 플랫폼과 무관하게
 * 절대경로로 취급한다. (CI 가 리눅스라 이 차이를 잡아 줬다.)
 *
 * @param {string | null | undefined} filePath Claude Code 가 넘긴 편집 대상 경로(보통 절대경로). 비면 null
 * @param {string} root 비교 기준 루트 — 테스트에서 주입한다
 * @returns {string|null}
 */
export function toRepoRelative(filePath, root = repoRoot) {
    if (!filePath) return null;

    if (/^[A-Za-z]:[\\/]/.test(filePath)) {
        const normalized = filePath.replace(/\\/g, '/');
        const normalizedRoot = root.replace(/\\/g, '/').replace(/\/$/, '');
        // 드라이브 문자 대소문자는 Windows 가 구분하지 않는다.
        // 뒤에 `/` 를 붙여 비교해야 `D:/repo` 와 `D:/repo-other` 를 가른다.
        if (!normalized.toLowerCase().startsWith(`${normalizedRoot.toLowerCase()}/`)) return null;
        return normalized.slice(normalizedRoot.length + 1);
    }

    const rel = path.relative(root, path.resolve(root, filePath)).replace(/\\/g, '/');
    return rel.startsWith('..') || path.isAbsolute(rel) ? null : rel;
}
