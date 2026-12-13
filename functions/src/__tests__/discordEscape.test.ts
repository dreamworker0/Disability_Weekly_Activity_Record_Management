/**
 * Discord 알림 서식 무력화·길이 제한 (보안 점검 14번).
 * 신청 기관명에 링크 서식을 넣으면 운영자 채널에 가짜 링크가 뜨고, 필드가 1,024자를 넘으면
 * Discord 가 요청을 거절해 알림이 아예 오지 않았다.
 */
const mockFetch = jest.fn();

describe("discord", () => {
    beforeEach(() => {
        jest.resetModules();
        process.env.DISCORD_WEBHOOK_URL = "https://discord.example/webhook";
        mockFetch.mockReset().mockResolvedValue({ ok: true });
        (global as unknown as { fetch: unknown }).fetch = mockFetch;
    });

    it("escapeDiscordMarkdown 은 링크·굵게 서식을 글자로 바꾼다", async () => {
        const { escapeDiscordMarkdown } = await import("../utils/discord");
        expect(escapeDiscordMarkdown("[여기](https://evil.example) **긴급**"))
            .toBe("\\[여기\\]\\(https://evil.example\\) \\*\\*긴급\\*\\*");
    });

    it("1,024자를 넘는 필드 값은 잘라서 보낸다", async () => {
        const { sendDiscordAlert } = await import("../utils/discord");
        await sendDiscordAlert({ title: "t", description: "d", fields: [{ name: "내용", value: "가".repeat(3000) }] });

        const body = JSON.parse(mockFetch.mock.calls[0][1].body);
        const value: string = body.embeds[0].fields[0].value;
        expect(Array.from(value).length).toBeLessThanOrEqual(1024);
        expect(value.endsWith("…")).toBe(true);
    });

    it("빈 필드 값은 '-' 로 보낸다 (Discord 는 빈 값을 거절한다)", async () => {
        const { sendDiscordAlert } = await import("../utils/discord");
        await sendDiscordAlert({ title: "t", description: "d", fields: [{ name: "n", value: "" }] });

        const body = JSON.parse(mockFetch.mock.calls[0][1].body);
        expect(body.embeds[0].fields[0].value).toBe("-");
    });
});
