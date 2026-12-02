import { describe, expect, it } from "vitest";
import { heldNote, renumberMentions, sentRenumbering, splitByMention, type MentionItem } from "../src/lib/mentions";
import { deliveryForRun } from "../src/lib/model-prompt";

const image = (name: string, extra: Partial<MentionItem> = {}): MentionItem => ({ name, kind: "image", ...extra });
const audio = (name: string): MentionItem => ({ name, kind: "audio" });

// A file costs money and steers the model, so one the prompt never cites must stay out of the job.
describe("only mentioned files are sent", () => {
  it("holds files the prompt does not cite, whatever the letter case of the mention", () => {
    const face = image("face.png");
    const items = [face, audio("daniel.mp3"), audio("seo-yeon.mp3")];
    const { sent, held } = splitByMention(items, ["A woman @image1 smokes."]);
    expect(sent).toEqual([face]);
    expect(held.map((item) => item.name)).toEqual(["daniel.mp3", "seo-yeon.mp3"]);
    expect(heldNote(items, held)).toBe(
      "Audio 1 and Audio 2 are attached but not mentioned in the prompt, so they are not sent.",
    );
  });

  it("a held voice adds no voice line to what the model receives", () => {
    const items = [image("face.png", { role: "character" }), audio("a.mp3"), audio("b.mp3")];
    const { sent } = splitByMention(items, ["@Image1 smokes."]);
    const delivery = deliveryForRun({
      prompt: "@Image1 smokes.",
      lookBlock: "",
      attachments: sent,
      routedKinds: [],
      faceFirst: false,
    });
    expect(delivery.prompt).not.toContain("@Audio");
    expect(delivery.prompt).toContain("@Image1 is a face only.");
  });

  it("counts a mention in a project prompt or a later shot, and does not read @Image1 into @Image10", () => {
    const items = Array.from({ length: 10 }, (_, index) => image(`${index + 1}.png`));
    const { sent } = splitByMention(items, ["Scene.", "Use @Image10 for the room."]);
    expect(sent.map((item) => item.name)).toEqual(["10.png"]);
  });

  it("sends a frame, or a kind the prompt cannot cite, without a mention", () => {
    const start = image("start.png");
    const items = [start, image("ref.png"), audio("voice.mp3")];
    const { sent, held } = splitByMention(items, ["No mentions."], (item) => item === start || item.kind === "audio");
    expect(sent.map((item) => item.name)).toEqual(["start.png", "voice.mp3"]);
    expect(held.map((item) => item.name)).toEqual(["ref.png"]);
  });

  it("uses the project's own numbers when the files carry them", () => {
    const items = [image("a.png", { number: 2 }), image("b.png", { number: 5 })];
    const { sent } = splitByMention(items, ["@Image5 only."]);
    expect(sent.map((item) => item.name)).toEqual(["b.png"]);
    expect(sentRenumbering(items, sent).size).toBe(0);
  });
});

// The model numbers files by position, so a token has to follow its file when an earlier one is held.
describe("tokens follow the files that are sent", () => {
  it("moves @Image2 and @Image3 down when Image 1 is held", () => {
    const items = [image("a.png"), image("b.png"), image("c.png"), audio("v.mp3")];
    const { sent } = splitByMention(items, ["@Image3 walks past @image2. @Audio1 speaks."]);
    const moves = sentRenumbering(items, sent);
    expect(renumberMentions("@Image3 walks past @image2. @Audio1 speaks.", moves)).toBe(
      "@Image2 walks past @Image1. @Audio1 speaks.",
    );
  });

  it("leaves the prompt alone when nothing ahead of a sent file is held", () => {
    const items = [image("a.png"), image("b.png")];
    const { sent } = splitByMention(items, ["@Image1 only."]);
    const moves = sentRenumbering(items, sent);
    expect(moves.size).toBe(0);
    expect(renumberMentions("@Image1 only.", moves)).toBe("@Image1 only.");
  });
});
