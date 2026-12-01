import { Fragment, isValidElement, useLayoutEffect, useRef, type ComponentProps, type CSSProperties, type Key, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface WorkbenchColumn<Row> {
  key: Key
  title: ReactNode
  dataIndex?: keyof Row
  width?: number | string
  className?: string
  align?: 'left' | 'center' | 'right'
  fixed?: 'left' | 'right'
  rowScope?: 'row'
  render?: (value: unknown, row: Row, index: number) => ReactNode
}

type RowAttributes = ComponentProps<'tr'> & Record<`data-${string}`, string | number | undefined>

type WorkbenchTableProps<Row extends object> = Omit<ComponentProps<'table'>, 'children'> & {
  label: string
  scrollLabel?: string
  minWidth?: number
  stacked?: boolean
  compact?: boolean
  loading?: boolean
  loadingRows?: number
  tableLayout?: 'auto' | 'fixed'
  columns: readonly WorkbenchColumn<Row>[]
  dataSource: readonly Row[]
  rowKey: keyof Row | ((row: Row) => Key)
  rowClassName?: string | ((row: Row, index: number) => string)
  onRow?: (row: Row, index: number) => RowAttributes
  locale?: { emptyText?: ReactNode }
  expandable?: {
    showExpandColumn?: false
    expandedRowKeys: readonly Key[]
    expandedRowRender: (row: Row, index: number) => ReactNode
    expandedRowClassName?: (row: Row, index: number) => string
    forceRender?: boolean
  }
}

function width(value: number | string | undefined) {
  return typeof value === 'number' ? `${value}px` : value ?? '0px'
}

function cellAttributes<Row>(columns: readonly WorkbenchColumn<Row>[], index: number) {
  const column = columns[index]
  const style: CSSProperties = { textAlign: column.align }
  let edge: 'start' | 'end' | undefined
  const side = column.fixed === 'left' ? 'start' : column.fixed === 'right' ? 'end' : undefined
  if (side) {
    const left = side === 'start'
    const before = left ? columns.slice(0, index) : columns.slice(index + 1)
    const sizes = before.filter(item => item.fixed === column.fixed).map(item => width(item.width))
    const next = columns[index + (left ? 1 : -1)]
    style[left ? 'insetInlineStart' : 'insetInlineEnd'] = sizes.length ? `calc(${sizes.join(' + ')})` : 0
    if (next?.fixed !== column.fixed) edge = side
  }
  return { className: column.className, style, 'data-pin': side, 'data-pin-edge': edge }
}

function defaultValue(value: unknown): ReactNode {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint' || isValidElement(value) ? value : null
}

export function WorkbenchTable<Row extends object>({
  label, scrollLabel, minWidth, stacked = false, compact = false, loading = false, loadingRows = 6, className,
  columns, dataSource, rowKey, rowClassName, onRow, locale, expandable, tableLayout, style, ...props
}: WorkbenchTableProps<Row>) {
  const viewport = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLTableElement>(null)
  const cellProps = columns.map((_, index) => cellAttributes(columns, index))
  const expanded = new Set(expandable?.expandedRowKeys)

  useLayoutEffect(() => {
    const region = viewport.current
    const table = content.current
    if (!scrollLabel || !region || !table) return

    function update() {
      if (!region) return
      const offset = Math.abs(region.scrollLeft)
      const available = region.scrollWidth - region.clientWidth
      region.toggleAttribute('data-overflow', available > 1)
      region.toggleAttribute('data-overflow-start', offset > 1)
      region.toggleAttribute('data-overflow-end', offset < available - 1)
    }

    const observer = new ResizeObserver(update)
    observer.observe(region)
    observer.observe(table)
    region.addEventListener('scroll', update, { passive: true })
    update()
    return () => {
      observer.disconnect()
      region.removeEventListener('scroll', update)
    }
  }, [scrollLabel])

  return <div ref={viewport} className="sv-table-region" data-scrollable={scrollLabel ? '' : undefined}
    role={scrollLabel ? 'region' : undefined} aria-label={scrollLabel} tabIndex={scrollLabel ? 0 : undefined}>
    <table {...props} ref={content} role="table" aria-label={label} data-compact={compact || undefined}
      style={{ ...style, tableLayout, '--sv-table-width': minWidth ? width(minWidth) : undefined } as CSSProperties}
      className={cn('sv-table', stacked && 'sv-table--stacked', className)}>
      <colgroup>{columns.map(column => <col key={column.key} style={{ width: column.width }} />)}</colgroup>
      <thead role="rowgroup"><tr role="row">{columns.map((column, index) =>
        <th {...cellProps[index]} key={column.key} role="columnheader" scope="col">{column.title}</th>)}</tr></thead>
      <tbody role="rowgroup" aria-busy={loading || undefined}>
        {loading ? Array.from({ length: loadingRows }, (_, rowIndex) => (
          <tr key={`sk-${rowIndex}`} role="row" aria-hidden="true" className={compact ? 'h-12' : 'h-[60px]'}>
            {columns.map((column, colIndex) => (
              <td {...cellProps[colIndex]} key={column.key} role="cell">
                {colIndex === 0 ? (
                  <div className="flex items-center gap-3 py-1">
                    <div className={cn('sv-skeleton sv-skeleton-cover', compact ? 'size-8' : 'size-10')} />
                    <div className="grid flex-1 gap-1.5">
                      <div className={cn('sv-skeleton sv-skeleton-line h-3', rowIndex % 2 === 0 ? 'w-3/5' : 'w-1/2')} />
                      <div className="sv-skeleton sv-skeleton-line h-2.5 w-1/3 opacity-70" />
                    </div>
                  </div>
                ) : colIndex === columns.length - 1 ? (
                  <div className="sv-skeleton sv-skeleton-pill ml-auto w-14" />
                ) : (
                  <div className={cn('sv-skeleton sv-skeleton-line h-2.5', colIndex % 2 === 0 ? 'w-16' : 'w-20')} />
                )}
              </td>
            ))}
          </tr>
        )) : dataSource.map((row, index) => {
          const rawKey = typeof rowKey === 'function' ? rowKey(row) : row[rowKey]
          const key = typeof rawKey === 'number' || typeof rawKey === 'bigint' ? rawKey : String(rawKey)
          const isExpanded = expanded.has(key)
          const { className, ...rowProps } = onRow?.(row, index) ?? {}
          return <Fragment key={key}>
            <tr {...rowProps} role="row" className={cn(typeof rowClassName === 'function' ? rowClassName(row, index) : rowClassName, className)}>
              {columns.map((column, columnIndex) => {
                const Tag = column.rowScope ? 'th' : 'td'
                const value = column.dataIndex === undefined ? undefined : row[column.dataIndex]
                return <Tag {...cellProps[columnIndex]} key={column.key} role={column.rowScope ? 'rowheader' : 'cell'} scope={column.rowScope}>
                  {column.render ? column.render(value, row, index) : defaultValue(value)}
                </Tag>
              })}
            </tr>
            {expandable && (isExpanded || expandable.forceRender) && <tr role="row" hidden={!isExpanded}
              className={cn('sv-table-expanded', expandable.expandedRowClassName?.(row, index))}>
              <td role="cell" colSpan={columns.length}>{expandable.expandedRowRender(row, index)}</td>
            </tr>}
          </Fragment>
        })}
        {!loading && !dataSource.length && <tr role="row" className="sv-table-empty">
          <td role="cell" colSpan={columns.length}>{locale?.emptyText ?? '—'}</td>
        </tr>}
      </tbody>
    </table>
  </div>
}

export function MobileCellLabel({ children }: { children: ReactNode }) {
  return <span className="sv-table-mobile-label">{children}</span>
}
