import { MotionConfig } from 'motion/react'
import type { ReactNode } from 'react'
import './workbench.css'

export function WorkbenchProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>
}
