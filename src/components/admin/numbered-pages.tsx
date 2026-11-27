import { Pagination } from 'antd'
import { Fragment } from 'react'

function skipPageItemTabStop(button: HTMLButtonElement | null) {
  // Ant makes the list item focusable. The native button provides the only tab stop.
  if (button?.parentElement?.tagName === 'LI') button.parentElement.removeAttribute('tabindex')
}

export function NumberedPages({ page, pages, loading, onPage, jump = 3 }: {
  page: number; pages: number; loading: boolean; onPage: (page: number) => void; jump?: 3 | 5
}) {
  if (pages <= 1) return <span className="tabular-nums">1 / 1</span>

  function select(next: number) {
    if (next !== page) onPage(next)
  }

  if (pages > jump + 2) {
    // Keep the existing numbered window and the exact three- or five-page shortcuts for long lists.
    const firstMiddle = Math.max(2, Math.min(page - Math.floor(jump / 2), pages - jump))
    const middle = Array.from({ length: Math.min(jump, pages - firstMiddle) }, (_, index) => firstMiddle + index)
    const visible = [1, ...middle, pages]

    return <ul className="sv-pagination sv-pagination--extended tabular-nums">
      {visible.map((number, index) => {
        const previous = visible[index - 1]
        const backwards = index === 1
        return <Fragment key={number}>
          {previous !== undefined && number - previous > 1 && <li>
            <button type="button" disabled={loading} aria-label={`向${backwards ? '前' : '后'}跳 ${jump} 页`}
              onClick={() => select(backwards ? Math.max(1, page - jump) : Math.min(pages, page + jump))}>…</button>
          </li>}
          <li><button type="button" disabled={loading} aria-label={`第 ${number} 页`} aria-current={page === number ? 'page' : undefined}
            onClick={() => select(number)}>{number}</button></li>
        </Fragment>
      })}
    </ul>
  }

  return <Pagination className="sv-pagination tabular-nums" current={page} total={pages} pageSize={1}
    disabled={loading} showSizeChanger={false} showLessItems={jump === 3} showPrevNextJumpers={false} showTitle={false} onChange={select}
    itemRender={(number, type) => {
      if (type !== 'page') return null
      return <button ref={skipPageItemTabStop} type="button" disabled={loading} aria-label={`第 ${number} 页`}
        aria-current={page === number ? 'page' : undefined} onKeyDown={event => {
          if (event.key === 'Enter') event.stopPropagation()
        }}>{number}</button>
    }} />
}
