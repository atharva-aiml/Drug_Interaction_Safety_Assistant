import ReactMarkdown, { type Components } from "react-markdown";

/**
 * Markdown renderer for LLM-written text (OWASP LLM01/LLM05: treat model
 * output as untrusted). A prompt-injected answer — e.g. from instructions
 * hidden in an uploaded PDF — could otherwise show a convincing
 * "verify your account here" link, or an image whose URL leaks data when it
 * loads. So:
 * - links render as plain text with the URL visible, never clickable;
 * - images never load; only their alt text is shown;
 * - raw HTML is dropped (react-markdown already escapes it; skipHtml removes it).
 * Everything else (emphasis, lists, headings, code) renders normally.
 */
const components: Components = {
  a: ({ children, href }) => (
    <span className="md-link-text">
      {children}
      {href && String(children) !== href ? ` (${href})` : null}
    </span>
  ),
  img: ({ alt }) => (alt ? <span className="md-image-alt">[{alt}]</span> : null),
};

export function SafeMarkdown({ children }: { children: string }) {
  return (
    <ReactMarkdown skipHtml components={components}>
      {children}
    </ReactMarkdown>
  );
}
