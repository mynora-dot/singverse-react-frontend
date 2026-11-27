import { Table, type TableProps } from 'antd'
import type { ComponentProps, CSSProperties, ReactNode } from 'react'
import { cn } from '@/lib/utils'

const stackedComponents = {
  table: (props: ComponentProps<'table'>) => <table {...props} role="table" />,
  header: {
    wrapper: (props: ComponentProps<'thead'>) => <thead {...props} role="rowgroup" />,
    row: (props: ComponentProps<'tr'>) => <tr {...props} role="row" />,
    cell: (props: ComponentProps<'th'>) => <th {...props} role="columnheader" />,
  },
  body: {
    wrapper: (props: ComponentProps<'tbody'>) => <tbody {...props} role="rowgroup" />,
    row: (props: ComponentProps<'tr'>) => <tr {...props} role="row" />,
    cell: (props: ComponentProps<'td'>) => <td {...props} role="cell" />,
    th: (props: ComponentProps<'th'>) => <th {...props} role="rowheader" />,
  },
}

type WorkbenchTableProps<Row extends object> = Omit<TableProps<Row>, 'components' | 'pagination' | 'size'> & {
  label: string
  scrollLabel?: string
  minWidth?: number
  stacked?: boolean
  compact?: boolean
}

export function WorkbenchTable<Row extends object>({
  label, scrollLabel, minWidth, stacked = false, compact = false, className, ...props
}: WorkbenchTableProps<Row>) {
  const style = minWidth ? { '--sv-table-width': `${minWidth}px` } as CSSProperties : undefined

  return <div className="sv-table-region" style={style} data-scrollable={scrollLabel ? '' : undefined}
    role={scrollLabel ? 'region' : undefined} aria-label={scrollLabel} tabIndex={scrollLabel ? 0 : undefined}>
    <Table<Row> {...props} aria-label={label} className={cn('sv-table', stacked && 'sv-table--stacked', className)}
      size={compact ? 'small' : 'medium'} components={stacked ? stackedComponents : undefined} pagination={false} />
  </div>
}

export function MobileCellLabel({ children }: { children: ReactNode }) {
  return <span className="sv-table-mobile-label">{children}</span>
}
