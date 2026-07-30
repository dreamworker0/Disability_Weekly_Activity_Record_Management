import * as logger from "firebase-functions/logger";
import { cleanSecret } from "./cleanSecret";
import { scrubPiiString } from "./scrubPii";

// cleanSecret: 값에 BOM·개행이 섞이면 fetch 가 URL 파싱에서 바로 실패한다.
const DISCORD_WEBHOOK_URL = cleanSecret(process.env.DISCORD_WEBHOOK_URL);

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
                        title: scrubPiiString(title),
                        description: scrubPiiString(description).substring(0, 4000), // Discord 본문 길이 제한 방어
                        color,
                        timestamp: new Date().toISOString(),
                        fields: fields.map((f) => ({
                            name: scrubPiiString(f.name),
                            value: scrubPiiString(f.value),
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
