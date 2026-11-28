import { Fragment } from 'react'

export function NumberedPages({ page, pages, loading, onPage, jump = 3 }: {
  page: number; pages: number; loading: boolean; onPage: (page: number) => void; jump?: 3 | 5
}) {
  if (pages <= 1) return <span className="tabular-nums">1 / 1</span>

  const firstMiddle = Math.max(2, Math.min(page - Math.floor(jump / 2), pages - jump))
  const visible = pages > jump + 2
    ? [1, ...Array.from({ length: jump }, (_, index) => firstMiddle + index), pages]
    : Array.from({ length: pages }, (_, index) => index + 1)

  function select(next: number) {
    if (next !== page) onPage(next)
  }

  return <ul className="sv-pagination tabular-nums">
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
