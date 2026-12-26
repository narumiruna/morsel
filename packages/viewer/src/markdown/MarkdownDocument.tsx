import "katex/dist/katex.min.css"
import { type ComponentProps, isValidElement, type ReactNode } from "react"
import ReactMarkdown, { type Components, defaultUrlTransform } from "react-markdown"
import rehypeHighlight from "rehype-highlight"
import rehypeKatex from "rehype-katex"
import rehypeSanitize, { defaultSchema } from "rehype-sanitize"
import remarkGfm from "remark-gfm"
import remarkMath from "remark-math"
import { MermaidDiagram } from "./MermaidDiagram"
import { VegaLiteChart } from "./VegaLiteChart"

const sanitizeSchema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    code: [["className", /^language-[\w-]+$/, "math-inline", "math-display"]],
    input: ["type", "checked", "disabled"],
  },
  protocols: {
    ...defaultSchema.protocols,
    href: ["http", "https", "mailto"],
    src: ["http", "https", "data"],
  },
}

function safeURL(url: string, key: string, node: { tagName: string }): string {
  if (url.startsWith("#") || url.startsWith("/")) return defaultUrlTransform(url)
  if (
    key === "src" &&
    node.tagName === "img" &&
    /^data:image\/(?:png|gif|jpeg|webp);base64,/i.test(url)
  ) {
    return url
  }
  try {
    const parsed = new URL(url)
    if (parsed.protocol === "https:" || parsed.protocol === "http:") return url
    if (key === "href" && parsed.protocol === "mailto:") return url
  } catch {
    return ""
  }
  return ""
}

// GFM puts the checkbox directly under li in tight lists and inside p in loose lists.
// The newline before a nested block ends the task's label.
function labelTask(children: ReactNode) {
  if (!Array.isArray(children)) return children
  const checkbox = children[0]
  if (!isValidElement<ComponentProps<"input">>(checkbox) || checkbox.type !== "input") {
    return children
  }
  const newline = children.indexOf("\n")
  const end = newline === -1 ? children.length : newline
  return (
    <>
      <label>
        <input {...checkbox.props} />
        {children.slice(1, end)}
      </label>
      {children.slice(end)}
    </>
  )
}

const taskContainers: Components = {
  li: ({ node: _node, children, ...props }) => <li {...props}>{labelTask(children)}</li>,
  p: ({ node: _node, children, ...props }) => <p {...props}>{labelTask(children)}</p>,
}

export function MarkdownDocument({
  content,
  loadImages = true,
}: {
  content: string
  loadImages?: boolean
}) {
  let mermaidIndex = 0
  let vegaLiteIndex = 0
  return (
    <article className="markdown-document">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[
          // Sanitize authored content before trusted renderers add SVG, MathML, and styles.
          [rehypeSanitize, sanitizeSchema],
          [rehypeKatex, { strict: "error", trust: false, throwOnError: false }],
          [rehypeHighlight, { detect: false, plainText: ["mermaid", "vega-lite"] }],
        ]}
        urlTransform={safeURL}
        components={{
          ...taskContainers,
          a: ({ href, children, node, ...props }) => {
            const footnote =
              node?.properties.dataFootnoteRef !== undefined ||
              node?.properties.dataFootnoteBackref !== undefined
            // The sanitizer prefixes footnote IDs, but not their fragment URLs.
            const target =
              footnote && href?.startsWith("#")
                ? `#${sanitizeSchema.clobberPrefix ?? ""}${href.slice(1)}`
                : href
            const external = href?.startsWith("http://") || href?.startsWith("https://")
            return (
              <a
                href={target}
                target={external ? "_blank" : undefined}
                rel={external ? "noopener noreferrer" : undefined}
                {...props}
              >
                {children}
              </a>
            )
          },
          img: ({ alt, node: _node, ...props }) =>
            loadImages ? (
              <img alt={alt ?? ""} loading="lazy" referrerPolicy="no-referrer" {...props} />
            ) : (
              <span>Image not loaded{alt ? `: ${alt}` : ""}</span>
            ),
          pre: ({ children }) => {
            if (isValidElement<{ className?: string; children?: string }>(children)) {
              const { className, children: source } = children.props
              // Image nodes may fetch resources before SVG sanitation. Keep Mermaid
              // inert in management previews, and render diagrams outside the code frame.
              if (className === "language-mermaid" && loadImages) {
                return (
                  <MermaidDiagram
                    source={String(source).replace(/\n$/, "")}
                    index={mermaidIndex++}
                  />
                )
              }
              if (className === "language-vega-lite") {
                return (
                  <VegaLiteChart
                    source={String(source).replace(/\n$/, "")}
                    index={vegaLiteIndex++}
                  />
                )
              }
            }
            return (
              <pre
                // biome-ignore lint/a11y/noNoninteractiveTabindex: Code blocks support horizontal keyboard scrolling.
                tabIndex={0}
              >
                {children}
              </pre>
            )
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </article>
  )
}
