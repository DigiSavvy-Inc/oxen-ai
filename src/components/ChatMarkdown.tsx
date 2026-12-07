import type { ChatBlock, ChatInline } from "../lib/chat-markdown";
import { parseChatMarkdown } from "../lib/chat-markdown";

function InlineView({ inline }: { inline: ChatInline }) {
  switch (inline.type) {
    case "text":
      return inline.text;
    case "code":
      return <code>{inline.text}</code>;
    case "bold":
      return (
        <strong>
          {inline.inlines.map((part, index) => (
            <InlineView key={index} inline={part} />
          ))}
        </strong>
      );
    case "link":
      return (
        <a
          href={inline.href}
          rel="noreferrer"
          target={inline.href.startsWith("mailto:") ? undefined : "_blank"}
        >
          {inline.text}
        </a>
      );
    default: {
      const _never: never = inline;
      return _never;
    }
  }
}

function BlockView({ block }: { block: ChatBlock }) {
  switch (block.type) {
    case "heading": {
      const text = block.inlines.map((part, index) => <InlineView key={index} inline={part} />);
      if (block.level === 1) return <h2>{text}</h2>;
      if (block.level === 2) return <h3>{text}</h3>;
      return <h4>{text}</h4>;
    }
    case "paragraph":
      return (
        <p>
          {block.inlines.map((part, index) => (
            <InlineView key={index} inline={part} />
          ))}
        </p>
      );
    case "list": {
      const items = block.items.map((item, index) => (
        <li key={index}>
          {item.map((part, partIndex) => (
            <InlineView key={partIndex} inline={part} />
          ))}
        </li>
      ));
      return block.ordered ? <ol>{items}</ol> : <ul>{items}</ul>;
    }
    case "code":
      return (
        <pre>
          <code>{block.text}</code>
        </pre>
      );
    default: {
      const _never: never = block;
      return _never;
    }
  }
}

export function ChatMarkdown({ text }: { text: string }) {
  const blocks = parseChatMarkdown(text);
  if (blocks.length === 0) return null;
  return (
    <div className="chat-markdown">
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} />
      ))}
    </div>
  );
}
