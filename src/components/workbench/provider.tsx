import { StyleProvider } from '@ant-design/cssinjs'
import { ConfigProvider, theme } from 'antd'
import zhCN from 'antd/es/locale/zh_CN'
import { useMemo, type ReactNode } from 'react'
import { useSiteTheme } from '@/components/site-header'
import './workbench.css'

export function WorkbenchProvider({ children }: { children: ReactNode }) {
  const appearance = useSiteTheme()
  const workbenchTheme = useMemo(() => {
    const styles = getComputedStyle(document.documentElement)
    const color = (name: string) => styles.getPropertyValue(name).trim()

    return {
      algorithm: appearance === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm,
      token: {
        colorPrimary: color('--primary'),
        colorTextLightSolid: color('--primary-foreground'),
        colorBgBase: color('--card'),
        colorBgLayout: color('--background'),
        colorBgContainer: color('--card'),
        colorBgElevated: color('--card'),
        colorTextBase: color('--foreground'),
        colorText: color('--foreground'),
        colorTextSecondary: color('--muted-foreground'),
        colorTextPlaceholder: color('--muted-foreground'),
        colorBorder: color('--workbench-control-border'),
        colorBorderSecondary: color('--border'),
        colorError: color('--destructive'),
        colorSuccess: color('--success'),
        colorWarning: color('--warning'),
        borderRadius: 6,
        controlHeight: 36,
        controlHeightLG: 44,
        fontFamily: 'system-ui, "PingFang SC", "Microsoft YaHei", sans-serif',
      },
      components: {
        Form: { itemMarginBottom: 0, labelColor: color('--foreground'), labelFontSize: 14, verticalLabelPadding: '0 0 6px' },
        Table: {
          headerBg: color('--muted'), headerColor: color('--muted-foreground'), headerSplitColor: color('--border'),
          rowHoverBg: color('--workbench-row-hover'), borderColor: color('--border'),
          cellPaddingBlockMD: 10, cellPaddingInlineMD: 14, cellPaddingBlockSM: 6, cellPaddingInlineSM: 14,
          headerBorderRadius: 0,
        },
      },
    }
  }, [appearance])

  return <StyleProvider layer>
    <ConfigProvider locale={zhCN} theme={workbenchTheme} wave={{ disabled: true }} form={{ colon: false }}>
      {children}
    </ConfigProvider>
  </StyleProvider>
}
