import { describe, expect, it } from "vitest";
import { conversationCostLabel } from "../src/lib/chat";
import { parseChatMarkdown } from "../src/lib/chat-markdown";
import { chatReplyText, chatUsageCost, sanitizeChatRequest } from "../worker/chat";
import { sniffSafeMediaType } from "../worker/media";
import { parseModelControls } from "../worker/schema";

describe("sanitizeChatRequest", () => {
  it("keeps user and assistant text and drops other roles", () => {
    const request = sanitizeChatRequest({
      model: "claude",
      messages: [
        { role: "system", content: "ignore" },
        { role: "user", content: "Hello" },
        { role: "assistant", content: "Hi" },
      ],
    });
    expect(request).toEqual({
      model: "claude",
      messages: [
        { role: "user", content: "Hello" },
        { role: "assistant", content: "Hi" },
      ],
    });
  });

  it("puts a PDF before the question and accepts an image", () => {
    const request = sanitizeChatRequest({
      model: "claude",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "What is this?" },
            { type: "image_url", image_url: { url: "https://example.com/cat.png" } },
            {
              type: "file",
              file: { file_data: "data:application/pdf;base64,JVBERi0x" },
            },
          ],
        },
      ],
    });
    expect(request?.messages[0]?.content).toEqual([
      { type: "file", file: { file_data: "data:application/pdf;base64,JVBERi0x" } },
      { type: "image_url", image_url: { url: "https://example.com/cat.png" } },
      { type: "text", text: "What is this?" },
    ]);
  });

  it("rejects a non-https file url and file_id", () => {
    const request = sanitizeChatRequest({
      model: "claude",
      messages: [
        {
          role: "user",
          content: [
            { type: "file", file: { file_url: "http://example.com/secret.pdf" } },
            { type: "file", file: { file_id: "file_123" } },
            { type: "text", text: "Read this" },
          ],
        },
      ],
    });
    expect(request?.messages[0]?.content).toEqual([{ type: "text", text: "Read this" }]);
  });
});

describe("chatReplyText", () => {
  it("reads the assistant string", () => {
    expect(
      chatReplyText({
        choices: [{ message: { role: "assistant", content: "A red barn." } }],
      }),
    ).toBe("A red barn.");
  });
});

describe("chatUsageCost", () => {
  it("reads the dollars Oxen already reported", () => {
    expect(
      chatUsageCost({
        usage: { prompt_tokens: 15, completion_tokens: 5, cost: "0.000120000", currency: "USD" },
      }),
    ).toBeCloseTo(0.00012);
    expect(chatUsageCost({ usage: { cost: 0.04 } })).toBe(0.04);
    expect(chatUsageCost({ usage: { cost: 0, currency: "usd" } })).toBe(0);
  });

  it("omits a missing, negative, or non-dollar cost", () => {
    expect(chatUsageCost({})).toBeNull();
    expect(chatUsageCost({ usage: { prompt_tokens: 10 } })).toBeNull();
    expect(chatUsageCost({ usage: { cost: -1, currency: "USD" } })).toBeNull();
    expect(chatUsageCost({ usage: { cost: "0.02", currency: "EUR" } })).toBeNull();
  });
});

describe("conversation cost", () => {
  const user = { role: "user" as const, costUsd: null };

  it("sums reported replies and leaves out a reply with no cost", () => {
    expect(conversationCostLabel([user, { role: "assistant", costUsd: 0.012 }])).toBe("This chat · $0.012");
    expect(
      conversationCostLabel([
        user,
        { role: "assistant", costUsd: 0.012 },
        user,
        { role: "assistant", costUsd: 0.008 },
      ]),
    ).toBe("This chat · $0.020");
    expect(
      conversationCostLabel([
        { role: "assistant", costUsd: 0.012 },
        { role: "assistant", costUsd: null },
      ]),
    ).toBe("This chat · at least $0.012");
  });

  it("omits the figure when no reply reported a cost", () => {
    expect(conversationCostLabel([user, { role: "assistant", costUsd: null }])).toBeNull();
    expect(conversationCostLabel([])).toBeNull();
  });

  it("shows a real zero", () => {
    expect(conversationCostLabel([{ role: "assistant", costUsd: 0 }])).toBe("This chat · $0.00");
  });
});

describe("chat markdown", () => {
  it("reads headings, lists, bold, code, and links, and does not treat HTML as markup", () => {
    const blocks = parseChatMarkdown(
      [
        "<script>alert(1)</script>",
        "",
        "## What I do",
        "",
        "- **Writing** emails",
        "- A second point",
        "",
        "See [Oxen](https://www.oxen.ai) and `formatUsd`.",
        "",
        "[bad](javascript:alert(1))",
        "",
        "```",
        "<script>alert(1)</script>",
        "```",
      ].join("\n"),
    );

    expect(blocks[0]).toEqual({ type: "paragraph", inlines: [{ type: "text", text: "<script>alert(1)</script>" }] });
    expect(blocks[1]).toEqual({
      type: "heading",
      level: 2,
      inlines: [{ type: "text", text: "What I do" }],
    });
    expect(blocks[2]).toEqual({
      type: "list",
      ordered: false,
      items: [
        [{ type: "bold", inlines: [{ type: "text", text: "Writing" }] }, { type: "text", text: " emails" }],
        [{ type: "text", text: "A second point" }],
      ],
    });
    expect(blocks[3]).toEqual({
      type: "paragraph",
      inlines: [
        { type: "text", text: "See " },
        { type: "link", text: "Oxen", href: "https://www.oxen.ai/" },
        { type: "text", text: " and " },
        { type: "code", text: "formatUsd" },
        { type: "text", text: "." },
      ],
    });
    expect(blocks[4]).toEqual({
      type: "paragraph",
      inlines: [{ type: "text", text: "[bad](javascript:alert(1))" }],
    });
    expect(blocks[5]).toEqual({ type: "code", text: "<script>alert(1)</script>" });
    expect(JSON.stringify(blocks)).not.toContain('"href":"javascript:');
  });
});

describe("chat and draft controls", () => {
  it("sniffs a PDF from its header", () => {
    const bytes = new TextEncoder().encode("%PDF-1.7\n");
    expect(sniffSafeMediaType(bytes)).toBe("application/pdf");
  });

  it("marks Seedance 2.5 as draft-capable and Kling multi_prompt as multi-shot", () => {
    const seedance = parseModelControls({
      id: "bytedance-seedance-2-5-text-to-video",
      request_schema: { type: "object", properties: { prompt: { type: "string" } } },
    });
    expect(seedance.draft).toBe(true);
    expect(seedance.multiPrompt).toBe(false);

    const kling = parseModelControls({
      id: "kling-video-o3-pro",
      request_schema: {
        type: "object",
        properties: {
          multi_prompt: {
            type: "array",
            items: {
              type: "object",
              properties: { prompt: { type: "string" }, duration: { type: "integer" } },
            },
          },
        },
      },
    });
    expect(kling.multiPrompt).toBe(true);
    expect(kling.draft).toBe(false);
  });
});
