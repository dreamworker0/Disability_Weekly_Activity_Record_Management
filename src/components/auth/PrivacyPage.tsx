import { useNavigate } from 'react-router-dom';
import SEOHead from '../common/SEOHead';

// 수탁자·국외이전 표 셀 스타일 — 조문마다 인라인으로 반복하면 표가 읽히지 않아 상수로 분리
const TH = 'border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800 px-3 py-2 text-left font-medium text-surface-700 dark:text-surface-300 whitespace-nowrap';
const TD = 'border border-surface-200 dark:border-surface-700 px-3 py-2 align-top text-surface-600 dark:text-surface-400';

export default function PrivacyPage() {
    const navigate = useNavigate();

    return (
        <div className="min-h-screen bg-gradient-to-br from-surface-50 to-primary-50 dark:from-surface-900 dark:to-surface-800 py-8 px-4">
            <SEOHead
                title="개인정보 처리방침"
                description="장애인 주간활동지원앱 서비스의 개인정보 수집·이용·보호에 관한 방침입니다."
                path="/privacy"
            />
            <div className="w-full max-w-2xl mx-auto animate-fade-in">
                {/* 뒤로가기 */}
                <button
                    onClick={() => navigate(-1)}
                    className="flex items-center gap-1.5 text-sm text-surface-500 dark:text-surface-400 hover:text-surface-700 dark:text-surface-300 mb-6 transition-colors"
                >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
                    </svg>
                    돌아가기
                </button>

                <div className="bg-white dark:bg-surface-800 rounded-2xl shadow-soft p-6 md:p-8 space-y-8">
                    <div className="text-center border-b border-surface-100 dark:border-surface-700 pb-6">
                        <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-100 mb-1">개인정보 처리방침</h1>
                        <p className="text-sm text-surface-500 dark:text-surface-400">시행일: 2026년 12월 23일</p>
                        <p className="text-xs text-surface-500 dark:text-surface-400 mt-1">공고일: 2026년 12월 16일 · 이전 처리방침 시행일: 2026년 10월 11일</p>
                    </div>

                    {/* 제1조 */}
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200">제1조 (수집하는 개인정보 항목)</h2>
                        <div className="text-sm text-surface-600 dark:text-surface-400 leading-relaxed space-y-3">
                            <p>서비스는 다음의 개인정보를 수집합니다.</p>

                            <div className="bg-surface-50 dark:bg-surface-800 rounded-xl p-4 space-y-2">
                                <p className="font-medium text-surface-700 dark:text-surface-300">필수 수집 항목</p>
                                <ul className="list-disc list-inside space-y-1 ml-2">
                                    <li>Google 계정의 이메일 주소, 이름, 프로필 사진 (Google 로그인을 통해 자동 수집)</li>
                                    <li>직원 및 대상자의 이름, 성별, 장애유형, 생년월일</li>
                                </ul>
                            </div>

                            <div className="bg-surface-50 dark:bg-surface-800 rounded-xl p-4 space-y-2">
                                <p className="font-medium text-surface-700 dark:text-surface-300">선택 수집 항목</p>
                                <ul className="list-disc list-inside space-y-1 ml-2">
                                    <li>연락처(전화번호) (직원 등록 및 알림 발송 시)</li>
                                    <li>직원의 직위·부서 (기관관리자가 직원 정보를 등록하는 경우)</li>
                                    <li>대상자의 특이사항 및 복용 약물 정보</li>
                                </ul>
                            </div>

                            <div className="bg-surface-50 dark:bg-surface-800 rounded-xl p-4 space-y-2">
                                <p className="font-medium text-surface-700 dark:text-surface-300">서비스 이용 과정에서 자동으로 생성·수집되는 항목</p>
                                <ul className="list-disc list-inside space-y-1 ml-2">
                                    <li>계정 식별자(UID)</li>
                                    <li>접속 일시, 접속지 정보(IP 주소·브라우저 정보) — 제8조의2에 따라 보관</li>
                                    <li>푸시 알림 수신용 기기 토큰 (알림 수신을 허용한 경우)</li>
                                </ul>
                            </div>

                            <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 dark:bg-blue-900/20 dark:border-blue-800">
                                <p className="font-medium text-blue-800 dark:text-blue-300 mb-1">🔒 비밀번호 미저장 · 최소 정보만 수신</p>
                                <p className="text-blue-700 dark:text-blue-400 text-xs">
                                    본 서비스는 Google OAuth 2.0을 통해 인증하며,
                                    비밀번호를 직접 저장하거나 관리하지 않습니다.
                                    Google 로그인 시 이메일 주소·이름·프로필 사진 외의 Google 계정 정보(연락처, 드라이브, 메일 등)에는 접근하지 않습니다.
                                </p>
                            </div>
                        </div>
                    </section>

                    {/* 제2조 */}
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200">제2조 (개인정보의 이용 목적)</h2>
                        <div className="text-sm text-surface-600 dark:text-surface-400 leading-relaxed">
                            <ul className="list-disc list-inside space-y-1 ml-2">
                                <li>서비스 이용자 식별 및 인증</li>
                                <li>장애인 주간활동지원 서비스 계획 수립 및 관리</li>
                                <li>활동지원 기록부 작성 및 통계 처리</li>
                                <li>서비스 운영 관련 주요 공지사항 전달</li>
                                <li>앱 푸시 알림 및 카카오 알림톡 발송</li>
                                <li>개인정보 보호를 위한 접속기록 관리 및 부정 접근 확인</li>
                            </ul>
                        </div>
                    </section>

                    {/* 제3조 */}
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200">제3조 (AI 처리 및 데이터 보존)</h2>
                        <div className="text-sm text-surface-600 dark:text-surface-400 leading-relaxed space-y-3">
                            <p>
                                서비스는 아래 세 가지 기능에서 생성형 AI를 이용합니다. 기본으로 Anthropic, PBC의 Claude API를 이용하고,
                                Claude API로 처리할 수 없는 경우(장애·지연, Claude API가 지원하지 않는 첨부 파일 형식, 응답 거절 등)에는 Google LLC의 Gemini API로 대신 처리합니다.
                                해당 처리는 제7조의 처리위탁 및 제8조의 국외 이전에 해당합니다.
                            </p>

                            <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 dark:bg-amber-900/20 dark:border-amber-800">
                                <p className="font-medium text-amber-800 dark:text-amber-300 mb-2">📄 증빙서류 처리</p>
                                <ul className="list-disc list-inside space-y-1 ml-2 text-amber-700 dark:text-amber-400 text-xs">
                                    <li>증빙서류(고유번호증/사업자등록증)는 기관 신청 심사 목적으로만 사용됩니다.</li>
                                    <li>AI(Claude API, 처리할 수 없는 경우 Gemini API)가 문서 유형을 판별하고 기관 정보를 안전하게 추출합니다.</li>
                                    <li>업로드된 사본은 Firebase Storage에 암호화되어 저장되며, <strong>심사 완료 후 30일 경과 시 자동 삭제</strong>됩니다.</li>
                                </ul>
                            </div>

                            <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 dark:bg-amber-900/20 dark:border-amber-800">
                                <p className="font-medium text-amber-800 dark:text-amber-300 mb-2">💬 건의하기 및 AI 도우미</p>
                                <ul className="list-disc list-inside space-y-1 ml-2 text-amber-700 dark:text-amber-400 text-xs">
                                    <li>건의하기로 접수된 <strong>문의 내용과 첨부 이미지</strong>는 답변 초안을 생성하기 위해 AI(Claude API, 처리할 수 없는 경우 Gemini API)로 전송됩니다.</li>
                                    <li>AI 도우미(자주 하는 질문)에 입력한 <strong>질문 내용</strong>도 답변 생성을 위해 AI(Claude API, 처리할 수 없는 경우 Gemini API)로 전송됩니다.</li>
                                    <li>건의 내용과 작성자 정보(이름·소속 기관명)는 운영자 확인을 위해 내부 알림 채널로도 전달되며, 이메일 주소는 마스킹 처리됩니다.</li>
                                </ul>
                            </div>

                            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 dark:bg-red-900/20 dark:border-red-800">
                                <p className="font-medium text-red-800 dark:text-red-300 mb-1">⚠️ 문의 시 개인정보 입력 주의</p>
                                <p className="text-red-700 dark:text-red-400 text-xs">
                                    건의하기·AI 도우미에 입력하거나 첨부하는 내용은 위와 같이 외부 AI 서비스로 전송됩니다.
                                    이용자(당사자)의 이름, 장애 유형, 복용 약물 등이 표시된 <strong>화면 캡처를 첨부하지 마시고</strong>,
                                    문의 본문에도 개인을 식별할 수 있는 정보를 적지 말아 주세요.
                                </p>
                            </div>
                        </div>
                    </section>

                    {/* 제4조 */}
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200">제4조 (데이터 소유권 및 보존)</h2>
                        <div className="text-sm text-surface-600 dark:text-surface-400 leading-relaxed space-y-3">
                            <div className="bg-green-50 border border-green-200 rounded-xl px-4 py-3 dark:bg-green-900/20 dark:border-green-800">
                                <p className="font-medium text-green-800 dark:text-green-300 mb-2">🏢 데이터 소유</p>
                                <p className="text-green-700 dark:text-green-400 text-xs">
                                    서비스 내 모든 활동 기록 및 개인정보 데이터는 <strong>해당 기관의 소유 및 책임</strong> 하에 있습니다.
                                    기관장이 데이터의 완전한 삭제를 요청하면, 해당 기관의 데이터는 복구 불가능하게 삭제됩니다.
                                </p>
                            </div>
                        </div>
                    </section>

                    {/* 제5조 */}
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200">제5조 (민감 정보 정책)</h2>
                        <div className="text-sm text-surface-600 dark:text-surface-400 leading-relaxed">
                            <div className="bg-purple-50 border border-purple-200 rounded-xl px-4 py-3 dark:bg-purple-900/20 dark:border-purple-800">
                                <p className="font-medium text-purple-800 dark:text-purple-300 mb-2">👥 장애 유형 및 특이사항 보호</p>
                                <ul className="list-disc list-inside space-y-1 ml-2 text-purple-700 dark:text-purple-400 text-xs">
                                    <li>이용자의 장애 유형, 복용 약물 등 민감정보는 서비스 제공에 필수적인 최소한의 목적으로만 활용됩니다.</li>
                                    <li>소속 기관의 권한을 가진 관리자 및 매칭된 활동지원사에게만 제한적으로 노출됩니다.</li>
                                </ul>
                            </div>
                        </div>
                    </section>

                    {/* 제6조 */}
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200">제6조 (개인정보의 제3자 제공)</h2>
                        <p className="text-sm text-surface-600 dark:text-surface-400 leading-relaxed">
                            서비스는 원칙적으로 이용자의 개인정보를 외부에 제공하지 않습니다.
                            다만, 관련 법령에 의거하여 권한 있는 수사기관 등의 적법한 요구가 있을 경우 예외로 합니다.
                            서비스 운영에 필요한 범위에서 외부 사업자에게 처리를 맡기는 경우는 제3자 제공이 아닌
                            <strong>처리위탁</strong>에 해당하며, 그 내역은 제7조에, 국외로 이전되는 경우는 제8조에 따릅니다.
                        </p>
                    </section>

                    {/* 제7조 */}
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200">제7조 (개인정보 처리업무의 위탁)</h2>
                        <div className="text-sm text-surface-600 dark:text-surface-400 leading-relaxed space-y-3">
                            <p>서비스는 원활한 서비스 제공을 위해 다음과 같이 개인정보 처리업무를 위탁하고 있습니다.</p>

                            <div className="overflow-x-auto">
                                <table className="w-full text-xs border-collapse min-w-[560px]">
                                    <caption className="sr-only">개인정보 처리업무 수탁자 목록</caption>
                                    <thead>
                                        <tr>
                                            <th scope="col" className={TH}>수탁자</th>
                                            <th scope="col" className={TH}>위탁 업무 내용</th>
                                            <th scope="col" className={TH}>위탁하는 개인정보 항목</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300`}>Google LLC (Firebase)</th>
                                            <td className={TD}>계정 인증, 데이터베이스·파일 저장, 서버 기능 실행, 푸시 알림 발송 등 서비스 인프라 운영</td>
                                            <td className={TD}>서비스에 저장되는 개인정보 전체</td>
                                        </tr>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300`}>Anthropic, PBC (Claude API)</th>
                                            <td className={TD}>증빙서류 판별 및 기관 정보 추출, 건의하기 답변 초안 생성, AI 도우미 응답 생성</td>
                                            <td className={TD}>증빙서류 이미지, 건의 내용 및 첨부 이미지, AI 도우미 질문 내용</td>
                                        </tr>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300`}>Google LLC (Gemini API)</th>
                                            <td className={TD}>위 AI 처리 업무의 대체 처리 (Claude API로 처리할 수 없는 경우: 장애·지연, 지원하지 않는 첨부 형식 등)</td>
                                            <td className={TD}>증빙서류 이미지, 건의 내용 및 첨부 이미지, AI 도우미 질문 내용</td>
                                        </tr>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300`}>Google LLC (Gmail)</th>
                                            <td className={TD}>기관 신청 접수 및 승인 안내 이메일 발송</td>
                                            <td className={TD}>신청자 이름, 이메일 주소, 전화번호, 기관명</td>
                                        </tr>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300`}>Discord Inc.</th>
                                            <td className={TD}>기관 신청·승인·탈퇴 및 건의 접수에 대한 운영자 내부 알림</td>
                                            <td className={TD}>신청자 이름, 마스킹 처리된 이메일 주소·전화번호, 건의 작성자 이름·소속 기관명 및 건의 내용</td>
                                        </tr>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300`}>Functional Software, Inc. (Sentry)</th>
                                            <td className={TD}>서비스 오류 수집 및 장애 원인 진단</td>
                                            <td className={TD}>계정 식별자(UID), 소속 기관 식별자, 역할, 오류 발생 시점의 접속 환경 정보 (이메일 주소는 전송하지 않습니다)</td>
                                        </tr>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300`}>카페24 주식회사</th>
                                            <td className={TD}>알림톡 발송 중계 서버 운영</td>
                                            <td className={TD}>수신자 이름, 전화번호</td>
                                        </tr>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300`}>(주)알리는사람들 (알리고)</th>
                                            <td className={TD}>카카오 알림톡 발송</td>
                                            <td className={TD}>수신자 이름, 전화번호</td>
                                        </tr>
                                    </tbody>
                                </table>
                            </div>

                            <p className="text-xs">
                                서비스는 위탁계약 체결 시 개인정보의 안전한 관리에 관한 사항을 문서에 정하고,
                                수탁자가 개인정보를 안전하게 처리하는지 감독합니다.
                                위탁 업무의 내용이나 수탁자가 변경될 경우 본 처리방침을 통해 공개합니다.
                            </p>
                        </div>
                    </section>

                    {/* 제8조 */}
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200">제8조 (개인정보의 국외 이전)</h2>
                        <div className="text-sm text-surface-600 dark:text-surface-400 leading-relaxed space-y-3">
                            <p>
                                제7조의 수탁자 중 일부는 국외에 소재하며, 서비스 제공을 위해 아래와 같이 개인정보가 국외로 이전됩니다.
                            </p>

                            <div className="overflow-x-auto">
                                <table className="w-full text-xs border-collapse min-w-[640px]">
                                    <caption className="sr-only">개인정보 국외 이전 내역</caption>
                                    <thead>
                                        <tr>
                                            <th scope="col" className={TH}>이전받는 자 / 연락처</th>
                                            <th scope="col" className={TH}>이전 국가</th>
                                            <th scope="col" className={TH}>이전 항목</th>
                                            <th scope="col" className={TH}>이전 목적</th>
                                            <th scope="col" className={TH}>보유·이용 기간</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300`}>
                                                Google LLC
                                                <br />
                                                <span className="font-normal break-all">policies.google.com/privacy</span>
                                            </th>
                                            <td className={TD}>미국 등 Google이 운영하는 데이터센터 소재 국가</td>
                                            <td className={TD}>서비스에 저장되는 개인정보 전체, 증빙서류·건의 내용 및 첨부 이미지, 안내 메일 수신자 정보</td>
                                            <td className={TD}>인프라 운영, AI 처리, 이메일 발송</td>
                                            <td className={TD}>위탁 목적 달성 시 또는 위탁 계약 종료 시까지</td>
                                        </tr>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300`}>
                                                Anthropic, PBC
                                                <br />
                                                <span className="font-normal break-all">anthropic.com/legal/privacy</span>
                                            </th>
                                            <td className={TD}>미국</td>
                                            <td className={TD}>증빙서류 이미지, 건의 내용 및 첨부 이미지, AI 도우미 질문 내용</td>
                                            <td className={TD}>AI 처리</td>
                                            <td className={TD}>위탁 목적 달성 시 또는 위탁 계약 종료 시까지</td>
                                        </tr>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300`}>
                                                Discord Inc.
                                                <br />
                                                <span className="font-normal break-all">discord.com/privacy</span>
                                            </th>
                                            <td className={TD}>미국</td>
                                            <td className={TD}>신청자 이름, 마스킹 처리된 이메일 주소·전화번호, 건의 작성자 이름·소속 기관명 및 건의 내용</td>
                                            <td className={TD}>운영자 내부 알림</td>
                                            <td className={TD}>위탁 목적 달성 시 또는 위탁 계약 종료 시까지</td>
                                        </tr>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300`}>
                                                Functional Software, Inc. (Sentry)
                                                <br />
                                                <span className="font-normal break-all">sentry.io/privacy</span>
                                            </th>
                                            <td className={TD}>미국</td>
                                            <td className={TD}>계정 식별자(UID), 소속 기관 식별자, 역할, 오류 발생 시점의 접속 환경 정보</td>
                                            <td className={TD}>오류 수집 및 장애 진단</td>
                                            <td className={TD}>위탁 목적 달성 시 또는 위탁 계약 종료 시까지</td>
                                        </tr>
                                    </tbody>
                                </table>
                            </div>

                            <p className="text-xs">
                                <strong>이전 시기 및 방법</strong> — 해당 기능을 이용하는 시점에 정보통신망을 통하여 수시로 전송됩니다.
                            </p>

                            <div className="bg-surface-50 dark:bg-surface-800 rounded-xl px-4 py-3">
                                <p className="font-medium text-surface-700 dark:text-surface-300 mb-1">국외 이전을 거부하려면</p>
                                <p className="text-xs">
                                    이용자는 개인정보의 국외 이전을 거부할 수 있으며, 서비스 내 건의하기 기능을 통해 요청할 수 있습니다.
                                    다만 위 이전은 계정 인증·데이터 저장 등 서비스 제공에 필수적인 처리위탁이므로,
                                    거부하는 경우 서비스의 전부 또는 일부를 이용할 수 없습니다.
                                </p>
                            </div>
                        </div>
                    </section>

                    {/* 제8조의2 */}
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200">제8조의2 (접속기록의 생성 및 보관)</h2>
                        <div className="text-sm text-surface-600 dark:text-surface-400 leading-relaxed space-y-2">
                            <p>
                                「개인정보의 안전성 확보조치 기준」 제8조에 따라, 서비스는 개인정보처리시스템에 접속한 기록을
                                자동으로 생성·보관합니다. 이는 개인정보를 안전하게 지키고 부정한 접근을 확인하기 위한 것으로,
                                이용자(수급자·보호자)가 아니라 <strong>시스템에 접속하는 담당자</strong>의 활동에 대한 기록입니다.
                            </p>
                            <div className="overflow-x-auto">
                                <table className="w-full text-xs border-collapse min-w-[520px]">
                                    <caption className="sr-only">접속기록의 항목과 보관 기간</caption>
                                    <thead>
                                        <tr>
                                            <th scope="col" className={TH}>구분</th>
                                            <th scope="col" className={TH}>기록 항목</th>
                                            <th scope="col" className={TH}>보관 기간</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300`}>접속기록</th>
                                            <td className={TD}>
                                                계정 식별자, 접속 일시, 접속지 정보(IP·브라우저 정보), 처리한 정보주체 식별자,
                                                수행업무(조회·입력·변경·삭제·출력·다운로드)
                                            </td>
                                            <td className={TD}>
                                                <strong>2년</strong>
                                                <br />
                                                <span className="text-surface-500">(민감정보를 처리하는 시스템)</span>
                                            </td>
                                        </tr>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300`}>접근권한 기록</th>
                                            <td className={TD}>권한의 부여·변경·말소 내역</td>
                                            <td className={TD}><strong>3년</strong></td>
                                        </tr>
                                    </tbody>
                                </table>
                            </div>
                            <ul className="list-disc list-inside space-y-1 ml-2">
                                <li>접속기록에는 <strong>개인정보의 내용(값)을 담지 않습니다.</strong> 어떤 항목이 바뀌었는지 이름까지만 남습니다.</li>
                                <li>기록은 생성된 뒤 <strong>수정하거나 삭제할 수 없으며</strong>, 보관 기간이 지나면 자동으로 파기됩니다.</li>
                                <li>기록은 기관의 관리자와 서비스 운영자만 열람할 수 있고, 정해진 주기에 따라 점검합니다.</li>
                            </ul>
                        </div>
                    </section>

                    {/* 제9조 */}
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200">제9조 (개인정보의 파기)</h2>
                        <div className="text-sm text-surface-600 dark:text-surface-400 leading-relaxed">
                            <ul className="list-disc list-inside space-y-1 ml-2">
                                <li>기관 삭제 또는 이용자 탈퇴 시 해당 계정과 연결된 프로필 정보는 완전히 삭제됩니다.</li>
                                <li>단, 관계 법령에 따라 일정 기간 보존이 필요한 정보는 안전하게 보관 후 파기됩니다.</li>
                                <li>접속기록은 제8조의2에 정한 기간(2년 · 접근권한 기록 3년)이 지나면 자동으로 파기됩니다.</li>
                            </ul>
                        </div>
                    </section>

                    {/* 제10조 */}
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200">제10조 (이용자의 권리)</h2>
                        <div className="text-sm text-surface-600 dark:text-surface-400 leading-relaxed">
                            <ul className="list-disc list-inside space-y-1 ml-2">
                                <li>이용자는 자신의 개인정보 열람, 정정, 삭제를 요청할 수 있습니다.</li>
                                <li>기관관리자는 소속 직원 및 클라이언트 정보를 관리할 수 있습니다.</li>
                                <li>개인정보 관련 문의는 서비스 내 건의하기 기능을 통해 접수할 수 있습니다.</li>
                            </ul>
                        </div>
                    </section>

                    {/* 제11조 */}
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200">제11조 (개인정보 보호 조치)</h2>
                        <div className="text-sm text-surface-600 dark:text-surface-400 leading-relaxed">
                            <ul className="list-disc list-inside space-y-1 ml-2">
                                <li>모든 데이터 전송은 HTTPS(SSL/TLS)로 암호화됩니다.</li>
                                <li>Firebase 보안 규칙을 통해 기관 간 데이터가 완전히 격리됩니다.</li>
                                <li>역할 기반 접근 제어(시스템 관리자, 기관관리자, 활동지원사)로 권한이 분리 관리됩니다.</li>
                            </ul>
                        </div>
                    </section>

                    {/* 제12조 — 법 제30조 1항 5호의 필수 기재사항(보호책임자 성명·연락처) */}
                    <section className="space-y-3">
                        <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200">제12조 (개인정보 보호책임자)</h2>
                        <div className="text-sm text-surface-600 dark:text-surface-400 leading-relaxed space-y-3">
                            <p>
                                서비스는 개인정보 처리에 관한 업무를 총괄해서 책임지고, 개인정보 처리와 관련한 이용자의
                                문의·불만처리·피해구제 등을 위하여 아래와 같이 개인정보 보호책임자를 지정하고 있습니다.
                            </p>
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm border border-surface-200 dark:border-surface-700">
                                    <caption className="sr-only">개인정보 보호책임자</caption>
                                    <tbody>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300 w-32`}>성명</th>
                                            <td className={TD}>김종원</td>
                                        </tr>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300`}>직책</th>
                                            <td className={TD}>개인정보 보호책임자 (개인정보 보호담당자 겸임)</td>
                                        </tr>
                                        <tr>
                                            <th scope="row" className={`${TD} font-medium text-surface-700 dark:text-surface-300`}>연락처</th>
                                            <td className={TD}>ehsheh@gmail.com</td>
                                        </tr>
                                    </tbody>
                                </table>
                            </div>
                            <p>
                                이용자는 서비스를 이용하면서 발생한 모든 개인정보 보호 관련 문의, 불만처리, 피해구제 등에 관한
                                사항을 개인정보 보호책임자에게 문의할 수 있으며, 서비스 내 건의하기 기능으로도 접수할 수 있습니다.
                            </p>
                            <p className="text-xs">
                                개인정보 침해에 대한 신고나 상담이 필요하신 경우에는 개인정보침해신고센터(국번없이 118),
                                개인정보 분쟁조정위원회(1833-6972), 대검찰청 사이버수사과(국번없이 1301),
                                경찰청 사이버수사국(국번없이 182)에 문의하실 수 있습니다.
                            </p>
                        </div>
                    </section>

                    <div className="border-t border-surface-100 dark:border-surface-700 pt-4 text-center space-y-1">
                        <p className="text-xs text-surface-500 dark:text-surface-400">본 개인정보 처리방침은 2026년 12월 23일부터 시행됩니다.</p>
                        <p className="text-xs text-surface-500 dark:text-surface-400">
                            개정 내용: 제3조·제7조·제8조 AI 처리 수탁자에 Anthropic, PBC(Claude API, 미국) 추가,
                            Google LLC(Gemini API)는 Claude API로 처리할 수 없는 경우(장애·지연, 지원하지 않는 첨부 형식 등)의 대체 처리로 변경
                        </p>
                    </div>
                </div>
            </div>
        </div>
    );
}
