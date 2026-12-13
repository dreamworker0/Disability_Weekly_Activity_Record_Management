import * as logger from "firebase-functions/logger";
import { cleanSecret } from "./cleanSecret";
import { scrubPiiString } from "./scrubPii";

// cleanSecret: 값에 BOM·개행이 섞이면 fetch 가 URL 파싱에서 바로 실패한다.
const DISCORD_WEBHOOK_URL = cleanSecret(process.env.DISCORD_WEBHOOK_URL);

/** Discord embed 한도 — 넘으면 요청 전체가 400 으로 거절돼 알림이 아예 오지 않는다 */
const FIELD_NAME_MAX = 256;
const FIELD_VALUE_MAX = 1000; // 한도는 1024 — 말줄임표 여유
const TITLE_MAX = 256;

function clip(text: string, max: number): string {
    const chars = Array.from(text);
    return chars.length <= max ? text : `${chars.slice(0, max - 1).join("")}…`;
}

/**
 * 사용자가 정한 값(기관명·탈퇴 사유 등)을 Discord 서식에 넣기 전에 서식 기호를 무력화한다.
 * 기관명에 `[여기](https://…)` 를 넣어 운영자 채널에 가짜 링크를 띄우거나 `**` 로 알림 모양을
 * 흐트러뜨리던 길을 막는다(보안 점검 14번). 우리가 쓰는 서식(** 굵게)은 호출부가 바깥에 붙인다.
 */
export function escapeDiscordMarkdown(text: string): string {
    return String(text ?? "").replace(/([\\*_~`|>[\]()#])/g, "\\$1");
}

export interface DiscordAlertOptions {
    title: string;
    description: string;
    color?: number; // 디스코드 색상 코드 (기본: 빨간색)
    fields?: { name: string; value: string; inline?: boolean }[];
}

/**
 * Discord Webhook으로 알림 메시지(Embed 형태)를 전송합니다.
 * 환경 변수 DISCORD_WEBHOOK_URL이 설정되어 있어야 동작합니다.
 * @param options 알림 제목, 내용, 색상 및 필드
 */
export async function sendDiscordAlert({
    title,
    description,
    color = 16711680, // Error Red (16진수 FF0000)
    fields = [],
}: DiscordAlertOptions): Promise<void> {
    if (!DISCORD_WEBHOOK_URL) {
        // 웹훅 URL이 설정되지 않은 로컬/테스트 환경에서는 조용히 넘어갑니다.
        return;
    }

    try {
        const response = await fetch(DISCORD_WEBHOOK_URL, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            // 이 웹훅은 국외(미국) 제3자로 나가는 경로다. 호출부가 무엇을 담았는지와 무관하게
            // 여기서 연락처·주민번호를 한 번 걸러낸다 — 호출부를 하나씩 믿는 방식은
            // 새 호출부가 생길 때마다 무너진다. (원문이 필요한 업무 경로는 웹훅을 쓰지 않는다)
            body: JSON.stringify({
                embeds: [
                    {
                        title: clip(scrubPiiString(title), TITLE_MAX),
                        description: scrubPiiString(description).substring(0, 4000), // Discord 본문 길이 제한 방어
                        color,
                        timestamp: new Date().toISOString(),
                        fields: fields.map((f) => ({
                            name: clip(scrubPiiString(f.name), FIELD_NAME_MAX),
                            // 빈 값도 Discord 가 거절한다
                            value: clip(scrubPiiString(f.value), FIELD_VALUE_MAX) || "-",
                            inline: f.inline,
                        })),
                    },
                ],
            }),
        });

        if (!response.ok) {
            logger.warn(`[Discord Webhook] Failed with status: ${response.status}`);
        }
    } catch (e) {
        logger.error("[Discord Webhook] Request error", e);
    }
}
