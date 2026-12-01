import { useLayoutEffect, useRef, type ComponentProps, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { AcquirePopup } from './workspace-context'

const gap = 6
const widths = { directory: 264, platform: 150, profile: 260 }

export function AcquirePopover({ kind, anchor, panelRef, className, ...props }: Omit<ComponentProps<'div'>, 'ref'> & {
  kind: AcquirePopup
  anchor: RefObject<HTMLElement | null>
  panelRef?: RefObject<HTMLDivElement | null>
}) {
  const ownPanel = useRef<HTMLDivElement>(null)
  const panel = panelRef ?? ownPanel

  useLayoutEffect(() => {
    const trigger = anchor.current
    const popup = panel.current
    if (!trigger || !popup) return
    const main = trigger.closest('.sv-admin-main')
    const toolbar = trigger.closest('.sv-lx-toolbar')
    const modes = toolbar?.querySelector('[role="tablist"]')
    const viewport = window.visualViewport

    function position() {
      if (!trigger || !popup) return
      const bounds = trigger.getBoundingClientRect()
      const frame = main?.getBoundingClientRect()
      const x = viewport?.offsetLeft ?? 0
      const y = viewport?.offsetTop ?? 0
      const left = Math.max(x, frame?.left ?? 0) + gap
      const right = Math.min(x + (viewport?.width ?? window.innerWidth), frame?.right ?? Infinity) - gap
      const top = Math.max(y, frame?.top ?? 0) + gap
      const bottom = Math.min(y + (viewport?.height ?? window.innerHeight), frame?.bottom ?? Infinity) - gap
      const visible = bounds.height > 0 && bounds.bottom > top && bounds.top < bottom
      popup.style.visibility = visible ? 'visible' : 'hidden'
      if (!visible) return

      // On narrow screens the mode buttons sit under the search box.
      const wrapped = modes && modes.getBoundingClientRect().top >= bounds.bottom - 1
      const below = (wrapped && toolbar ? toolbar.getBoundingClientRect().bottom : bounds.bottom) + gap
      const above = bounds.top - gap
      const width = Math.min(Math.max(0, right - left), kind === 'suggestions' ? bounds.width : widths[kind])
      const alignEnd = kind === 'directory' || kind === 'profile'
      popup.style.width = `${width}px`
      popup.style.left = `${Math.max(left, Math.min(alignEnd ? bounds.right - width : bounds.left, right - width))}px`
      const heightLimit = Math.min(348, (viewport?.height ?? window.innerHeight) * .55)
      const naturalHeight = Math.min(popup.scrollHeight + 2, heightLimit)
      const flip = naturalHeight > bottom - below && above - top > bottom - below
      popup.style.maxHeight = `${Math.max(0, Math.min(heightLimit, flip ? above - top : bottom - below))}px`
      popup.style.top = `${flip ? above - popup.getBoundingClientRect().height : below}px`
    }

    position()
    const observer = new ResizeObserver(position)
    observer.observe(trigger)
    observer.observe(popup)
    if (main) observer.observe(main)
    if (toolbar) observer.observe(toolbar)
    window.addEventListener('scroll', position, true)
    window.addEventListener('resize', position)
    viewport?.addEventListener('resize', position)
    viewport?.addEventListener('scroll', position)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', position, true)
      window.removeEventListener('resize', position)
      viewport?.removeEventListener('resize', position)
      viewport?.removeEventListener('scroll', position)
    }
  }, [anchor, kind, panel])

  return createPortal(<div {...props} ref={panel} data-acquire-layer="" data-acquire-popup={kind}
    className={'sv-acquire-popover ' + (className ?? '')} />, document.body)
}
