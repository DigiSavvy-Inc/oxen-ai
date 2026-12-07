import { formatChargeUsd } from "./providers";

export type ChatAttachment = { url: string; name: string };

export type ChatTurn = {
  role: "user" | "assistant";
  text: string;
  images: ChatAttachment[];
  files: ChatAttachment[];
  /** Dollars Oxen reported for this reply. Null or omitted when that reply had no cost. */
  costUsd?: number | null;
};

/** A non-negative finite dollar amount from the chat response, or null. */
export function acceptChatCost(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  return null;
}

export type ConversationSpend = {
  usd: number;
  known: number;
  missing: number;
};

/** Sum of assistant replies that reported a cost. Null when none of them did. */
export function conversationSpend(turns: readonly Pick<ChatTurn, "role" | "costUsd">[]): ConversationSpend | null {
  let usd = 0;
  let known = 0;
  let missing = 0;
  for (const turn of turns) {
    if (turn.role !== "assistant") continue;
    const cost = acceptChatCost(turn.costUsd);
    if (cost == null) {
      missing += 1;
      continue;
    }
    usd += cost;
    known += 1;
  }
  if (known === 0) return null;
  return { usd: Math.round(usd * 1_000_000_000) / 1_000_000_000, known, missing };
}

/**
 * Running cost for this chat, in the same dollar text as a generation charge.
 * A reply with no cost is left out. When every reply is missing, there is no label.
 */
export function conversationCostLabel(turns: readonly Pick<ChatTurn, "role" | "costUsd">[]): string | null {
  const spend = conversationSpend(turns);
  if (!spend) return null;
  const money = formatChargeUsd(spend.usd);
  return spend.missing > 0 ? `This chat · at least ${money}` : `This chat · ${money}`;
}

export function chatMessagesFromTurns(turns: ChatTurn[]) {
  return turns.map((turn) => {
    if (turn.role === "assistant" || (turn.images.length === 0 && turn.files.length === 0)) {
      return { role: turn.role, content: turn.text };
    }
    return {
      role: "user" as const,
      content: [
        ...turn.files.map((file) => ({ type: "file" as const, file: { file_url: file.url } })),
        ...turn.images.map((image) => ({
          type: "image_url" as const,
          image_url: { url: image.url },
        })),
        ...(turn.text.trim() ? [{ type: "text" as const, text: turn.text }] : []),
      ],
    };
  });
}
