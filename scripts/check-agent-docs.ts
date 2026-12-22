/**
 * 에이전트 문서/스킬 동기화 검사 (하네스 자기검증)
 *
 * 하네스의 1번 실패 모드는 "지침이 코드보다 빨리 늙는 것"이다. 이 스크립트는
 * 손으로 유지되던 에이전트 골격(스킬·CLAUDE.md 표·문서 내 파일 참조)이
 * 실제 디스크 상태와 어긋나면 CI에서 실패시켜, 드리프트를 강제로 잡는다.
 *
 * 검사 항목:
 *  [ERROR] 1. .agent/skills 활성 스킬 ↔ CLAUDE.md 표 양방향 일치
 *            - 표가 아카이브(_archive)/존재하지 않는 스킬을 가리키면 실패
 *            - 활성 스킬이 표에서 누락되면 실패
 *            - AGENTS_SHARED.md 에 스킬표가 다시 생기면 아카이브/부재 스킬을 가리키는지 검사
 *              (표→디스크 단방향. 2026-09 부분 사본을 없애고 CLAUDE.md 표 하나로 모았다)
 *  [ERROR] 2. 모든 SKILL.md(.agent/skills + .claude/skills)에
 *            name·description 프론트매터 존재 + name == 디렉터리명
 *  [ERROR] 2b. .agent/skills 활성 스킬마다 .claude/skills 생성 래퍼가 있고 정본과 일치
 *            (Claude Code 는 .claude/skills 만 발견한다 — scripts/sync-claude-skills.ts)
 *  [WARN]  3. 스킬·룰·워크플로·agents.md·CLAUDE.md·루트 운영 문서가 참조하는
 *            코드 파일 경로가 실재하는지(죽은 링크 탐지). 예시/플레이스홀더는 제외.
 *            (예시 경로 오탐 가능성 때문에 경고로만 — exit 0)
 *  [ERROR] 4. md→md 상대링크 실재성 — 문서가 링크하는 .md 파일이 실제로 존재하는지.
 *            백틱으로 감싼 `.md` 이름(링크가 아닌 이름 참조)도 함께 검사한다.
 *            → **백틱 안의 .md 는 "저장소 안의 문서" 라는 뜻이다.** Playwright 가 만드는
 *              error-context.md 처럼 저장소 밖/생성물 이름은 백틱 없이 평문으로 쓴다.
 *            (과거 사례: 한때 없던 구현계획서.md 를 3개 문서가 참조,
 *             OPERATIONS.md 가 삭제된 docs/API_FALLBACK.md 링크 유지)
 *            ※ `장애인활동지원앱_구현계획서.md` 는 갱신이 멈춰 2026-12 에 docs/archive/ 로 옮겼다.
 *              (한글 경로는 `git ls-files` 기본 출력에서 8진수로 이스케이프되므로
 *               확인할 때 `git -c core.quotepath=false ls-files` 를 쓴다.)
 *  [ERROR] 5. 규칙 ID(D/S/R) 참조 검증 — 정의 문서(D: agents.md, S: AGENTS_SHARED.md,
 *            R: rules/do-not-reintroduce.md)에 없는 번호를 참조하면 실패.
 *            R 은 범위 표기 자체를 금지(목록이 늘 때마다 낡는다 — "R 목록"으로 쓴다),
 *            D/S 는 1부터 시작해 최대 번호 근처에서 끝나는 낡은 전체 범위를 탐지.
 *            agents.md §1.3 우선순위 버킷이 D 전체를 커버하는지도 확인.
 *            (과거 사례: R 목록이 R15까지 늘어난 뒤에도 4개 문서가 R1~R9 를 참조,
 *             §1.3 버킷에 D17·D19 미배정)
 *
 * 사용법:   npx tsx scripts/check-agent-docs.ts
 * package.json:  "check:agent-docs": "tsx scripts/check-agent-docs.ts"
 * CI(ci.yml):    - run: npm run check:agent-docs
 *
 * 주의: 문서(.md · docs/)만 바뀐 PR 에서는 ci.yml 의 changes 잡이 ci 잡을 건너뛰게 한다.
 *       그래서 이 검사는 pre-commit 훅에도 걸어 로컬 커밋(문서 전용 포함)에서 잡는다.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { expectedWrappers, existingWrappers, wrapperPath, WRAPPER_MARKER } from './sync-claude-skills';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

const errors: string[] = [];
const warnings: string[] = [];

const SKILLS_DIR = path.join(root, '.agent', 'skills');
const CLAUDE_SKILLS_DIR = path.join(root, '.claude', 'skills');
const CLAUDE_MD = path.join(root, 'CLAUDE.md');
const RULES_DIR = path.join(root, '.agent', 'rules');
const WORKFLOWS_DIR = path.join(root, '.agent', 'workflows');
const AGENTS_MD = path.join(root, '.agent', 'agents.md');
const AGENTS_SHARED_MD = path.join(root, 'AGENTS_SHARED.md');
const README_MD = path.join(root, 'README.md');
const ROOT_OPS_MDS = ['OPERATIONS.md', 'ROLLBACK.md', 'AI_RULES.md'].map(f => path.join(root, f));
const DECISIONS_DIR = path.join(root, 'docs', 'decisions');
const WORKFLOWS_YML_DIR = path.join(root, '.github', 'workflows');
const CLAUDE_DIR = path.join(root, '.claude');

/** 디렉터리 하위의 직속 스킬 폴더명 목록 (_archive 등 _ 접두 폴더 제외) */
function listSkillDirs(dir: string): string[] {
    if (!fs.existsSync(dir)) return [];
    return fs
        .readdirSync(dir, { withFileTypes: true })
        .filter(d => d.isDirectory() && !d.name.startsWith('_'))
        .map(d => d.name);
}

/** 파일 상단 YAML 프론트매터 블록 텍스트 추출 (없으면 null) */
function frontmatter(file: string): string | null {
    const text = fs.readFileSync(file, 'utf8');
    const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    return m ? m[1] : null;
}

// ── 1 & 2. 스킬 프론트매터 + CLAUDE.md 표 동기화 ───────────────────────────
const activeSkills = listSkillDirs(SKILLS_DIR);

for (const name of activeSkills) {
    const skillFile = path.join(SKILLS_DIR, name, 'SKILL.md');
    if (!fs.existsSync(skillFile)) {
        errors.push(`스킬 디렉터리에 SKILL.md 없음: .agent/skills/${name}/SKILL.md`);
        continue;
    }
    const fm = frontmatter(skillFile);
    if (!fm) {
        errors.push(`프론트매터(---) 없음: .agent/skills/${name}/SKILL.md`);
        continue;
    }
    // name 값은 따옴표가 있을 수 있다 (name: "foo") — 식별자만 추출
    const nameMatch = fm.match(/^name:\s*["']?([A-Za-z0-9_-]+)["']?/m);
    if (!nameMatch) errors.push(`프론트매터에 name 없음: .agent/skills/${name}/SKILL.md`);
    else if (nameMatch[1] !== name)
        errors.push(`name(${nameMatch[1]})가 디렉터리명(${name})과 불일치: .agent/skills/${name}/SKILL.md`);
    if (!/^description:/m.test(fm))
        errors.push(`프론트매터에 description 없음: .agent/skills/${name}/SKILL.md`);
}

// .claude/skills (하네스 전용 스킬) — 프론트매터만 검증, CLAUDE.md 표 대상 아님
for (const name of listSkillDirs(CLAUDE_SKILLS_DIR)) {
    const skillFile = path.join(CLAUDE_SKILLS_DIR, name, 'SKILL.md');
    if (!fs.existsSync(skillFile)) {
        errors.push(`스킬 디렉터리에 SKILL.md 없음: .claude/skills/${name}/SKILL.md`);
        continue;
    }
    const fm = frontmatter(skillFile);
    if (!fm) errors.push(`프론트매터(---) 없음: .claude/skills/${name}/SKILL.md`);
    else if (!/^name:/m.test(fm) || !/^description:/m.test(fm))
        errors.push(`name/description 프론트매터 누락: .claude/skills/${name}/SKILL.md`);
}

// 2b. .agent/skills 정본 ↔ .claude/skills 생성 래퍼 일치 (Claude Code 자동 발견용)
{
    const expected = expectedWrappers();
    for (const [name, content] of expected) {
        const f = wrapperPath(name);
        const current = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
        if (current === null) errors.push(`스킬 래퍼 없음: .claude/skills/${name}/SKILL.md (npm run sync:claude-skills)`);
        else if (current.includes(WRAPPER_MARKER) && current !== content)
            errors.push(`스킬 래퍼가 정본과 어긋남: .claude/skills/${name}/SKILL.md (npm run sync:claude-skills)`);
    }
    for (const name of existingWrappers()) {
        if (!expected.has(name))
            errors.push(`정본 없는 스킬 래퍼: .claude/skills/${name} (npm run sync:claude-skills 로 제거)`);
    }
}

// CLAUDE.md 표에서 참조한 .agent/skills 경로 추출
const claudeText = fs.readFileSync(CLAUDE_MD, 'utf8');
const referenced = new Set<string>();
for (const m of claudeText.matchAll(/\.agent\/skills\/([A-Za-z0-9_-]+)\/SKILL\.md/g)) {
    referenced.add(m[1]);
}

// 표 → 디스크: 아카이브/존재하지 않는 스킬을 가리키면 실패
for (const ref of referenced) {
    if (!activeSkills.includes(ref)) {
        const archived = fs.existsSync(path.join(SKILLS_DIR, '_archive', ref));
        errors.push(
            `CLAUDE.md 표가 ${archived ? '아카이브된' : '존재하지 않는'} 스킬을 가리킴: ${ref} ` +
            `(표에서 제거하거나 _archive 에서 복구하세요)`
        );
    }
}
// 디스크 → 표: 활성 스킬이 표에서 누락되면 실패
for (const name of activeSkills) {
    if (!referenced.has(name)) {
        errors.push(`활성 스킬이 CLAUDE.md 표에서 누락됨: ${name} (표에 행을 추가하세요)`);
    }
}

// ── 1b. AGENTS_SHARED.md 스킬표(백틱 안 bare 스킬명 컬럼) 검증 ─────────────────
// 스킬 목록 표는 CLAUDE.md 한 곳에만 둔다. AGENTS_SHARED.md 에 부분 사본이 다시 생기면 여기서 잡는다.
// 여기 표가 아카이브/부재 스킬을 가리키면 드리프트다(과거 dashboard-ui-pattern·handle-inapp-browser
// 가 _archive 로 옮겨졌는데도 표에 남아 있던 사례). 표→디스크 단방향만 검사한다.
function extractTableSkillRefs(file: string): Set<string> {
    const refs = new Set<string>();
    if (!fs.existsSync(file)) return refs;
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    let inTable = false;
    let skillCol = -1;                                     // '스킬' 컬럼 인덱스(헤더에서 동적 탐색)
    for (const line of lines) {
        if (!inTable) {
            // 스킬표 헤더 행: '| 카테고리 | 작업 | 스킬 |' — 컬럼 순서·공백에 견고하도록 '스킬' 위치를 찾는다
            if (/\|/.test(line) && /스킬/.test(line) && /카테고리/.test(line)) {
                skillCol = line.split('|').map(c => c.trim()).findIndex(c => c === '스킬');
                if (skillCol !== -1) inTable = true;
            }
            continue;
        }
        if (!line.trim().startsWith('|')) break;          // 표 끝(빈 줄/--- 등)
        if (/^[|\s:-]+$/.test(line)) continue;            // 구분선 |---|---|
        const skillCell = line.split('|').map(c => c.trim())[skillCol] ?? '';
        const m = skillCell.match(/`([a-z0-9][a-z0-9-]*)`/);
        if (m) refs.add(m[1]);
    }
    return refs;
}

for (const ref of extractTableSkillRefs(AGENTS_SHARED_MD)) {
    if (!activeSkills.includes(ref)) {
        const archived = fs.existsSync(path.join(SKILLS_DIR, '_archive', ref));
        errors.push(
            `AGENTS_SHARED.md 표가 ${archived ? '아카이브된' : '존재하지 않는'} 스킬을 가리킴: ${ref} ` +
            `(표에서 제거하거나 _archive 에서 복구하세요)`
        );
    }
}

// ── 5. 규칙 ID(D/S/R) 참조 검증 (오류) ─────────────────────────────────────
// 금지 규칙 번호는 세 문서가 정의한다 — D: agents.md, S: AGENTS_SHARED.md,
// R: rules/do-not-reintroduce.md. 다른 문서가 존재하지 않는 번호를 참조하거나,
// "R1~R9"처럼 전체 목록을 낡은 범위로 지칭하면 드리프트다.

const DEFINED_IDS: Record<'D' | 'S' | 'R', Set<number>> = { D: new Set(), S: new Set(), R: new Set() };
{
    const agentsText = fs.readFileSync(AGENTS_MD, 'utf8');
    // 표 행 정의: `| D7 | …` — §1.2 금지 표
    for (const m of agentsText.matchAll(/^\|\s*D(\d+)\s*\|/gm)) DEFINED_IDS.D.add(Number(m[1]));
    // §1.1 볼드 정의: `**D1~D3**`, `**D4**` … (ESLint 자동 감지 항목은 표 밖에 있다)
    for (const m of agentsText.matchAll(/\*\*D(\d+)(?:~D(\d+))?\*\*/g)) {
        const from = Number(m[1]);
        const to = m[2] ? Number(m[2]) : from;
        for (let n = from; n <= to; n++) DEFINED_IDS.D.add(n);
    }
    const sharedText = fs.readFileSync(AGENTS_SHARED_MD, 'utf8');
    for (const m of sharedText.matchAll(/^\|\s*S(\d+)\s*\|/gm)) DEFINED_IDS.S.add(Number(m[1]));
    // 해제된 항목은 삭제 대신 취소선(~~R5~~)으로 남으므로 정의로 인정한다 (do-not-reintroduce 운영 원칙)
    const dnrText = fs.readFileSync(path.join(RULES_DIR, 'do-not-reintroduce.md'), 'utf8');
    for (const m of dnrText.matchAll(/^\|\s*(?:~~)?R(\d+)/gm)) DEFINED_IDS.R.add(Number(m[1]));
}

const RULE_RANGE_RE = /\b([DSR])(\d+)~\1?(\d+)\b/g;
const RULE_ID_RE = /\b([DSR])(\d+)\b/g;

function scanRuleIds(file: string, label: string): void {
    const text = fs.readFileSync(file, 'utf8');
    const reported = new Set<string>();
    const report = (msg: string) => {
        if (reported.has(msg)) return;
        reported.add(msg);
        errors.push(msg);
    };

    for (const m of text.matchAll(RULE_RANGE_RE)) {
        const prefix = m[1] as 'D' | 'S' | 'R';
        const defined = DEFINED_IDS[prefix];
        const from = Number(m[2]);
        const to = Number(m[3]);
        const max = Math.max(...defined);
        if (prefix === 'R') {
            // R 목록은 순번에 의미가 없는 사고 기록이라 부분 범위가 성립하지 않고,
            // 전체 지칭 범위는 목록이 늘 때마다 낡는다 (R1~R9 사례).
            report(`R 번호를 범위(${m[0]})로 지칭하지 말 것 — "R 목록"처럼 범위 없이 쓰세요  (${label})`);
            continue;
        }
        for (let n = from; n <= to; n++) {
            if (!defined.has(n)) report(`정의되지 않은 규칙 번호 참조: ${prefix}${n} (범위 ${m[0]})  (${label})`);
        }
        // 1부터 시작해 최대 번호 '근처'에서 끝나는 범위 = 목록이 늘기 전의 전체 지칭일 가능성이 높다.
        // (D1~D3 같은 진짜 부분 그룹은 max/2 에 못 미쳐 걸리지 않는다)
        if (from === 1 && to < max && to > max / 2) {
            report(`낡은 전체 범위로 보임: ${m[0]} — ${prefix} 목록은 ${prefix}${max}까지 있다. 범위 없이 지칭하거나 최신 번호로 고치세요  (${label})`);
        }
    }
    // 범위를 지운 뒤 남는 단독 참조 검사 (범위의 양끝이 중복 보고되지 않도록)
    for (const m of text.replace(RULE_RANGE_RE, ' ').matchAll(RULE_ID_RE)) {
        const prefix = m[1] as 'D' | 'S' | 'R';
        if (!DEFINED_IDS[prefix].has(Number(m[2]))) {
            report(`정의되지 않은 규칙 번호 참조: ${m[0]}  (${label})`);
        }
    }
}

// §1.3 충돌 해소 버킷이 D 전체를 커버하는지 — 버킷에 배정되지 않은 D는 충돌 시 판단 근거가 없다.
{
    const agentsText = fs.readFileSync(AGENTS_MD, 'utf8');
    const bucketBlock = agentsText.match(/### 1\.3[\s\S]*?```([\s\S]*?)```/);
    if (!bucketBlock) {
        errors.push('agents.md §1.3 충돌 해소 버킷 블록(코드 펜스)을 찾지 못함 — 구조가 바뀌었으면 check-agent-docs.ts 의 패턴을 갱신하세요');
    } else {
        const bucketed = new Set<number>();
        for (const m of bucketBlock[1].matchAll(/D(\d+)(?:~D(\d+))?/g)) {
            const from = Number(m[1]);
            const to = m[2] ? Number(m[2]) : from;
            for (let n = from; n <= to; n++) bucketed.add(n);
        }
        const missing = [...DEFINED_IDS.D].filter(n => !bucketed.has(n)).sort((a, b) => a - b);
        if (missing.length > 0) {
            errors.push(`agents.md §1.3 우선순위 버킷에 배정되지 않은 D 항목: ${missing.map(n => `D${n}`).join(', ')}`);
        }
    }
}

// ── 3. 문서 내 코드 파일 참조의 죽은 링크 탐지 (경고) ──────────────────────
// 확장자는 부분 매치가 나지 않도록 두 겹으로 막는다:
//   1) tsx? 형태 — ts 가 tsx 보다 먼저 매치돼 .tsx 가 .ts 로 잘리는 걸 방지
//   2) 뒤에 영숫자가 오면 매치 실패 — jsx? 가 .json 의 앞 두 글자만 먹고 끝나
//      `foo.manifest.js` 라는 없는 경로를 만들어 오탐(죽은 참조)을 내던 문제.
//      실제로 scripts/brand-assets.manifest.json 이 이 오탐에 걸려 있었다.
const PATH_RE = /(?:src|functions\/src|scripts|e2e|tests)\/[A-Za-z0-9_./-]+\.(?:tsx?|jsx?|json)(?![A-Za-z0-9])/g;
// 예시·플레이스홀더로 보이는 토큰은 제외 (오탐 방지)
const PLACEHOLDER_RE = /[{}<>$]|\.\.\.|example|your|mycomponent|placeholder|xxx|\bfoo\b|\bbar\b|domain\//i;

function scanRefs(file: string, label: string): void {
    const text = fs.readFileSync(file, 'utf8');
    const seen = new Set<string>();
    for (const m of text.matchAll(PATH_RE)) {
        const ref = m[0];
        if (seen.has(ref)) continue;
        seen.add(ref);
        if (PLACEHOLDER_RE.test(ref)) continue;
        if (!fs.existsSync(path.join(root, ref))) {
            warnings.push(`죽은 파일 참조: ${ref}  (${label})`);
        }
    }
}

// ── 4. md→md 상대링크 실재성 검사 (오류) ──────────────────────────────────
// 마크다운 링크 [text](target.md) 의 target 이 실재하는지. 외부 URL·앵커 전용 링크는 제외.
// 링크는 링크를 담은 파일의 디렉터리 기준 상대 경로로 해석한다.
const MD_LINK_RE = /\[[^\]]*\]\(([^()\s]+?\.md)(?:#[^()\s]*)?\)/g;

/**
 * 백틱으로 감싼 `.md` 파일명 — 링크가 아니라 이름으로만 부르는 참조.
 * 예: "`장애인활동지원앱_구현계획서.md` 를 갱신한다". 링크 문법이 아니라 check 4 가 놓쳤다.
 * 경로 없이 이름만 있는 경우 저장소 어디에 있어도 통과시킨다(이름이 유일하다는 전제).
 */
const BACKTICK_MD_RE = /`([^`\n]{1,120}\.md)`/g;

/** 저장소 전체의 .md 파일명 집합 (basename) — 한 번만 만든다. */
let mdBasenames: Set<string> | null = null;
function allMdBasenames(): Set<string> {
    if (mdBasenames) return mdBasenames;
    const out = new Set<string>();
    const skip = new Set(['node_modules', '.git', 'dist', 'coverage', 'ios', 'android', 'lib']);
    const walk = (dir: string): void => {
        for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
            if (skip.has(d.name)) continue;
            const p = path.join(dir, d.name);
            if (d.isDirectory()) walk(p);
            else if (d.name.endsWith('.md')) out.add(d.name);
        }
    };
    walk(root);
    mdBasenames = out;
    return out;
}

function scanMdLinks(file: string, label: string): void {
    const text = fs.readFileSync(file, 'utf8');
    const seen = new Set<string>();

    for (const m of text.matchAll(BACKTICK_MD_RE)) {
        const name = m[1];
        if (seen.has(name)) continue;
        seen.add(name);
        // 글롭·중괄호 확장·자리표시자는 실제 파일명이 아니다.
        //   `.agent/rules/{a,b}.md` · `docs/**.md` · `NNNN-kebab-제목.md` · `{name}/SKILL.md`
        if (/[{}*?]/.test(name) || /\bNNNN\b/.test(name)) continue;
        // 경로가 붙어 있으면 아래 링크 검사와 같은 방식으로 실재를 확인한다.
        if (name.includes('/')) {
            const resolved = name.startsWith('/')
                ? path.join(root, name)
                : path.resolve(path.dirname(file), name);
            if (!fs.existsSync(resolved) && !fs.existsSync(path.join(root, name))) {
                errors.push(`백틱으로 참조한 md 파일이 없음: ${name}  (${label})`);
            }
        } else if (!allMdBasenames().has(path.basename(name))) {
            errors.push(`백틱으로 참조한 md 파일이 없음: ${name}  (${label})`);
        }
    }

    for (const m of text.matchAll(MD_LINK_RE)) {
        const target = m[1];
        if (seen.has(target)) continue;
        seen.add(target);
        if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue; // http:, mailto: 등 외부 스킴
        const resolved = target.startsWith('/')
            ? path.join(root, target)
            : path.resolve(path.dirname(file), target);
        if (!fs.existsSync(resolved)) {
            errors.push(`깨진 md 링크: ${target}  (${label})`);
        }
    }
}

function checkDoc(file: string): void {
    if (!fs.existsSync(file)) return;
    const label = path.relative(root, file);
    scanRefs(file, label);
    scanMdLinks(file, label);
    scanRuleIds(file, label);
}

function walkMd(dir: string): void {
    if (!fs.existsSync(dir)) return;
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
        if (d.name.startsWith('_')) continue; // _archive 등 의도적으로 묵힌 문서는 검사 제외
        const p = path.join(dir, d.name);
        if (d.isDirectory()) walkMd(p);
        else if (d.name.endsWith('.md')) checkDoc(p);
    }
}

// ── 6. README Cloud Functions 카탈로그 ↔ functions/src/index.ts export 집합 ─────
// 이 표는 손으로 유지되다가 실제로 낡았다 — 스케줄러 통합(개별 → nightly/weeklyMaintenance)
// 뒤에도 옛 구성을 기술했고, 신규 export 다수(listOrgMembers·recordAuditSession·
// archiveAccessLogs·snapshotMonthlyBilling·withdrawOrganization·감사 트리거 9개)가 빠져 있었다.
// 배포되는 함수 목록을 문서가 틀리게 기술하면 운영 판단이 흔들린다.
{
    const indexPath = path.join(root, 'functions', 'src', 'index.ts');
    if (fs.existsSync(indexPath) && fs.existsSync(README_MD)) {
        // 주석을 걷어내야 주석 속 함수명이 export 로 잡히지 않는다.
        const indexText = fs.readFileSync(indexPath, 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/[^\n]*/g, '');
        const exported = new Set<string>();
        for (const m of indexText.matchAll(/export\s*\{([^}]+)\}\s*from/g)) {
            for (const raw of m[1].split(',')) {
                // `a as b` 형태면 밖으로 나가는 이름(b)이 배포되는 함수명이다.
                const name = raw.trim().split(/\s+as\s+/).pop()?.trim();
                if (name) exported.add(name);
            }
        }

        const readmeText = fs.readFileSync(README_MD, 'utf8');
        const catalogueStart = readmeText.indexOf('## Cloud Functions 카탈로그');
        if (catalogueStart === -1) {
            errors.push('README.md 에 "## Cloud Functions 카탈로그" 절이 없습니다 (index.ts 대조 불가)');
        } else {
            const catalogue = readmeText.slice(catalogueStart);
            const documented = new Set(
                [...catalogue.matchAll(/`([a-zA-Z][A-Za-z0-9]*)`/g)].map(m => m[1]),
            );
            for (const name of exported) {
                if (!documented.has(name)) {
                    errors.push(
                        `README Cloud Functions 카탈로그에 누락된 export: ${name} ` +
                        `(functions/src/index.ts 가 배포한다 — 표에 행을 추가하세요)`
                    );
                }
            }

            // 반대 방향 — 배포되지 않는 유령 함수가 표에 남는 것도 막는다. 실제로
            // backupFirestore·autoPurgeOrgs·auditOrphanReferences 가 weeklyMaintenance
            // 로 통합된 뒤에도 개별 스케줄인 것처럼 남아 있었다. 표의 **첫 칸**(함수명
            // 열)만 본다 — 둘째 칸 설명의 백틱은 상수·타입 등 함수가 아닌 이름도 담는다.
            for (const row of catalogue.matchAll(/^\|([^|\n]+)\|/gm)) {
                for (const cell of row[1].matchAll(/`([a-zA-Z][A-Za-z0-9]*)`/g)) {
                    if (!exported.has(cell[1])) {
                        errors.push(
                            `README Cloud Functions 카탈로그의 유령 항목: ${cell[1]} ` +
                            `(functions/src/index.ts 가 export 하지 않는다 — 통합·삭제됐다면 행을 지우세요)`
                        );
                    }
                }
            }
        }
    }
}

// ── 7. .env.example ↔ README 환경변수 절 ─────────────────────────────────
// 템플릿과 README 가 따로 놀면 새 개발자가 반드시 한쪽만 보고 키를 빼먹는다 — 그러면
// 빌드는 성공하고 런타임에서야 undefined 로 터진다(조용한 고장). 실제로
// `.env.local.example` 은 쓰이지 않는 VITE_APP_VERSION 을 싣고 VAPID·reCAPTCHA·
// 토스·에뮬레이터 키는 빠트린 채 오래 남아 있었다.
{
    const envExample = path.join(root, '.env.example');
    if (fs.existsSync(envExample) && fs.existsSync(README_MD)) {
        const keys = [...fs.readFileSync(envExample, 'utf8')
            .matchAll(/^\s*(VITE_[A-Z0-9_]+)\s*=/gm)].map(m => m[1]);
        const readmeText = fs.readFileSync(README_MD, 'utf8');
        for (const key of new Set(keys)) {
            if (!readmeText.includes(key)) {
                errors.push(
                    `.env.example 의 ${key} 가 README 환경변수 절에 없습니다 ` +
                    `(둘을 함께 고치세요)`
                );
            }
        }
        const readmeKeys = new Set(
            [...readmeText.matchAll(/^(VITE_[A-Z0-9_]+)=/gm)].map(m => m[1]),
        );
        for (const key of readmeKeys) {
            if (!keys.includes(key)) {
                errors.push(
                    `README 에만 있고 .env.example 에 없는 환경변수: ${key}`
                );
            }
        }
    }
}

walkMd(SKILLS_DIR);
walkMd(RULES_DIR);
walkMd(WORKFLOWS_DIR);
walkMd(DECISIONS_DIR);
checkDoc(AGENTS_MD);
checkDoc(CLAUDE_MD);
checkDoc(AGENTS_SHARED_MD);
checkDoc(README_MD);
for (const f of ROOT_OPS_MDS) checkDoc(f);

// 규칙 번호는 .md 밖에서도 낡는다. 실제 사례: pr-review-gemini.yml 의 리뷰 프롬프트가
// "do-not-reintroduce.md(R1~R9)" 라고 적어, 목록이 R17 까지 늘어난 뒤에도 리뷰어에게는
// 절반만 보였다. 워크플로 yml 과 Claude 용 문서도 같은 검사를 태운다.
// (참조·링크 검사는 .md 전용이라 규칙 번호만 본다.)
walkRuleIds(WORKFLOWS_YML_DIR, /\.ya?ml$/);
walkRuleIds(CLAUDE_DIR, /\.md$/);

function walkRuleIds(dir: string, pattern: RegExp): void {
    if (!fs.existsSync(dir)) return;
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
        if (d.name.startsWith('_')) continue;
        // .claude/worktrees/* 는 저장소 통째 사본(node_modules 포함)이다. 로컬에 남은 사본의
        // 서드파티 README 속 "D50"·"R0" 같은 문자열이 규칙 번호 오류로 잡혀 검사가 깨졌다.
        if (d.isDirectory() && (d.name === 'worktrees' || d.name === 'node_modules')) continue;
        const p = path.join(dir, d.name);
        if (d.isDirectory()) walkRuleIds(p, pattern);
        else if (pattern.test(d.name)) scanRuleIds(p, path.relative(root, p));
    }
}

// ── 리포트 ────────────────────────────────────────────────────────────────
console.log(`🔍 에이전트 문서 동기화 검사 — 활성 스킬 ${activeSkills.length}개, 표 참조 ${referenced.size}개\n`);

if (warnings.length > 0) {
    console.warn(`⚠️  죽은 파일 참조 ${warnings.length}건 (경고, 실패 아님):`);
    for (const w of warnings) console.warn(`   - ${w}`);
    console.warn('');
}

if (errors.length > 0) {
    console.error(`❌ 동기화 오류 ${errors.length}건:`);
    for (const e of errors) console.error(`   - ${e}`);
    console.error('\n에이전트 골격이 코드와 어긋났습니다. 위 항목을 맞춰주세요.\n');
    process.exit(1);
}

console.log('✅ 에이전트 문서/스킬이 동기화되어 있습니다.\n');
process.exit(0);
