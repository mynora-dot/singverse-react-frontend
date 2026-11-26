import { Button } from '@/components/ui/button'

export function NumberedPages({ page, pages, loading, onPage, jump = 3 }: {
  page: number; pages: number; loading: boolean; onPage: (page: number) => void; jump?: 3 | 5
}) {
  if (pages <= 1) return <span className="tabular-nums">1 / 1</span>

  const start = Math.max(2, Math.min(page - Math.floor(jump / 2), pages - jump))
  const middlePages = Array.from({ length: Math.min(jump, pages - start) }, (_, index) => start + index)
  const visible = [1, ...middlePages, pages]

  return <span className="inline-flex flex-wrap items-center gap-0.5 tabular-nums">
    {visible.map((number, index) => <span key={number} className="inline-flex items-center gap-0.5">
      {index > 0 && number - visible[index - 1]! > 1 && <Button type="button" size="sm" variant="ghost" className="min-w-8 px-2"
        disabled={loading} aria-label={`向${index === 1 ? '前' : '后'}跳 ${jump} 页`}
        onClick={() => onPage(index === 1 ? Math.max(1, page - jump) : Math.min(pages, page + jump))}>…</Button>}
      <Button type="button" size="sm" variant={page === number ? 'secondary' : 'ghost'} className="min-w-8 px-2"
        disabled={loading} aria-label={`第 ${number} 页`} aria-current={page === number ? 'page' : undefined}
        onClick={() => { if (page !== number) onPage(number) }}>{number}</Button>
    </span>)}
  </span>
}
