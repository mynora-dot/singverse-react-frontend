import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { safeBusinessPage } from './result-content'

/**
 * Smoothly reveals incoming streaming text via requestAnimationFrame so bursty
 * SSE deltas render with fluid typewriter pacing instead of choppy jumps.
 */
export function useSmoothStream(text: string, streaming: boolean): string {
  const [shownLength, setShownLength] = useState(streaming ? 0 : text.length)
  const targetRef = useRef(text)
  targetRef.current = text

  useEffect(() => {
    if (!streaming) {
      setShownLength(text.length)
      return
    }
    if (text.length < shownLength) {
      setShownLength(text.length)
      return
    }
    let frame = 0
    const tick = () => {
      setShownLength(current => {
        const target = targetRef.current.length
        if (current >= target) return target
        const remaining = target - current
        const step = Math.max(1, Math.min(18, Math.ceil(remaining * 0.22)))
        const next = Math.min(target, current + step)
        if (next < target) frame = requestAnimationFrame(tick)
        return next
      })
    }
    if (shownLength < text.length) frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [text, streaming])

  if (!streaming) return text
  return text.slice(0, Math.min(shownLength, text.length))
}

const INLINE_TOKEN_RE = /(`[^`\n]+`|\*\*[^*\n]+?\*\*|\[[^\]\n]+\]\([^)\n]+\)|(?<!\*)\*[^*\n]+?\*(?!\*))/g

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = []
  let lastIndex = 0
  let index = 0
  for (const match of text.matchAll(INLINE_TOKEN_RE)) {
    const start = match.index ?? 0
    if (start > lastIndex) nodes.push(text.slice(lastIndex, start))
    const token = match[0]
    const key = `${keyPrefix}-${index++}`
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={key} className="rounded-md bg-muted/80 px-1.5 py-0.5 font-mono text-[0.84em] text-foreground">
          {token.slice(1, -1)}
        </code>,
      )
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={key} className="font-semibold text-foreground">{token.slice(2, -2)}</strong>)
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(<em key={key} className="italic">{token.slice(1, -1)}</em>)
    } else if (token.startsWith('[')) {
      const split = token.indexOf('](')
      const label = token.slice(1, split)
      const href = token.slice(split + 2, -1).trim()
      const internal = safeBusinessPage(href)
      if (internal) {
        nodes.push(<Link key={key} to={internal} className="font-medium text-primary underline-offset-4 hover:underline">{label}</Link>)
      } else if (/^https?:\/\//i.test(href)) {
        nodes.push(<a key={key} href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline-offset-4 hover:underline">{label}</a>)
      } else {
        nodes.push(label)
      }
    }
    lastIndex = start + token.length
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex))
  return nodes
}

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'code'; lang: string; code: string }
  | { kind: 'quote'; lines: string[] }
  | { kind: 'ul'; items: { text: string; indent: number }[] }
  | { kind: 'ol'; items: { num: string; text: string }[] }
  | { kind: 'paragraph'; lines: string[] }

function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]!
    if (!line.trim()) { i++; continue }

    // Fenced code block
    const fence = /^```([^\s`]*)/.exec(line.trim())
    if (fence) {
      const codeLines: string[] = []
      i++
      while (i < lines.length && !lines[i]!.trim().startsWith('```')) {
        codeLines.push(lines[i]!)
        i++
      }
      if (i < lines.length) i++
      blocks.push({ kind: 'code', lang: fence[1] ?? '', code: codeLines.join('\n') })
      continue
    }

    // Heading
    const heading = /^(#{1,4})\s+(.+)$/.exec(line.trim())
    if (heading) {
      blocks.push({ kind: 'heading', level: heading[1]!.length, text: heading[2]!.trim() })
      i++
      continue
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = []
      while (i < lines.length && /^\s*>\s?/.test(lines[i]!)) {
        quoteLines.push(lines[i]!.replace(/^\s*>\s?/, ''))
        i++
      }
      blocks.push({ kind: 'quote', lines: quoteLines })
      continue
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: { text: string; indent: number }[] = []
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i]!)) {
        const match = /^(\s*)[-*•]\s+(.*)$/.exec(lines[i]!)!
        items.push({ indent: Math.min(2, Math.floor(match[1]!.length / 2)), text: match[2]! })
        i++
      }
      blocks.push({ kind: 'ul', items })
      continue
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: { num: string; text: string }[] = []
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i]!)) {
        const match = /^\s*(\d+)[.)]\s+(.*)$/.exec(lines[i]!)!
        items.push({ num: match[1]!, text: match[2]! })
        i++
      }
      blocks.push({ kind: 'ol', items })
      continue
    }

    // Paragraph
    const paraLines: string[] = []
    while (
      i < lines.length &&
      lines[i]!.trim() &&
      !/^```/.test(lines[i]!.trim()) &&
      !/^#{1,4}\s+/.test(lines[i]!.trim()) &&
      !/^\s*>\s?/.test(lines[i]!) &&
      !/^\s*[-*•]\s+/.test(lines[i]!) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]!)
    ) {
      paraLines.push(lines[i]!)
      i++
    }
    blocks.push({ kind: 'paragraph', lines: paraLines })
  }

  return blocks
}

export function AssistantMarkdown({ content, streaming = false }: { content: string; streaming?: boolean }) {
  const visible = useSmoothStream(content, streaming)
  const blocks = parseBlocks(visible)
  const stillTyping = streaming && visible.length < content.length

  return (
    <div className="sv-assistant-md grid min-w-0 gap-2.5 text-sm leading-relaxed text-foreground/92 wrap-anywhere">
      {blocks.map((block, index) => {
        if (block.kind === 'heading') {
          return (
            <h4 key={index} className={block.level <= 2 ? 'mt-1 text-[15px] font-semibold text-foreground' : 'text-sm font-semibold text-foreground'}>
              {renderInline(block.text, `h-${index}`)}
            </h4>
          )
        }
        if (block.kind === 'code') {
          return (
            <pre key={index} className="overflow-x-auto rounded-xl border border-(--border-subtle) bg-muted/65 p-3 font-mono text-xs leading-relaxed text-foreground">
              <code>{block.code}</code>
            </pre>
          )
        }
        if (block.kind === 'quote') {
          return (
            <blockquote key={index} className="border-l-2 border-primary/40 pl-3 text-muted-foreground">
              {block.lines.map((line, i) => <p key={i}>{renderInline(line, `q-${index}-${i}`)}</p>)}
            </blockquote>
          )
        }
        if (block.kind === 'ul') {
          return (
            <ul key={index} className="grid gap-1.5">
              {block.items.map((item, i) => (
                <li key={i} className="flex items-start gap-2" style={item.indent ? { paddingInlineStart: `${item.indent * 16}px` } : undefined}>
                  <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/55" aria-hidden="true" />
                  <span className="min-w-0 flex-1">{renderInline(item.text, `ul-${index}-${i}`)}</span>
                </li>
              ))}
            </ul>
          )
        }
        if (block.kind === 'ol') {
          return (
            <ol key={index} className="grid gap-1.5">
              {block.items.map((item, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="mt-0.5 min-w-4 shrink-0 text-xs font-semibold tabular-nums text-primary">{item.num}.</span>
                  <span className="min-w-0 flex-1">{renderInline(item.text, `ol-${index}-${i}`)}</span>
                </li>
              ))}
            </ol>
          )
        }
        return (
          <p key={index}>
            {block.lines.map((line, i) => (
              <Fragment key={i}>
                {i > 0 && <br />}
                {renderInline(line, `p-${index}-${i}`)}
              </Fragment>
            ))}
          </p>
        )
      })}
      {(stillTyping || (streaming && !visible.length)) && (
        <span className="sv-status-breathe inline-block h-3.5 w-1.5 rounded-full bg-primary/70 align-middle" aria-hidden="true" />
      )}
    </div>
  )
}
