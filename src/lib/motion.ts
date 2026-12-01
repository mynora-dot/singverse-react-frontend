import type { Transition, Variants } from 'motion/react'

/**
 * SingVerse Unified Motion Presets
 * Shared curve & timing constants matching src/design-tokens.css.
 */
export const SV_EASE_STANDARD = [0.22, 1, 0.36, 1] as const
export const SV_EASE_EXIT = [0.4, 0, 1, 1] as const

export const SV_DURATION = {
  fast: 0.15,
  normal: 0.22,
  moderate: 0.28,
} as const

export const svTransition = {
  fast: { duration: SV_DURATION.fast, ease: SV_EASE_STANDARD } satisfies Transition,
  standard: { duration: SV_DURATION.normal, ease: SV_EASE_STANDARD } satisfies Transition,
  moderate: { duration: SV_DURATION.moderate, ease: SV_EASE_STANDARD } satisfies Transition,
  spring: { type: 'spring', stiffness: 460, damping: 38 } satisfies Transition,
} as const

export const svRouteVariants: Variants = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: svTransition.standard },
  exit: { opacity: 0, y: -4, transition: { duration: SV_DURATION.fast, ease: SV_EASE_EXIT } },
}

export const svStaggerContainerVariants: Variants = {
  initial: {},
  animate: {
    transition: {
      staggerChildren: 0.036,
      delayChildren: 0.02,
    },
  },
}

export const svStaggerItemVariants: Variants = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0, transition: svTransition.moderate },
}

export const svModalVariants: Variants = {
  initial: { opacity: 0, scale: 0.965, filter: 'blur(6px)' },
  animate: { opacity: 1, scale: 1, filter: 'blur(0px)', transition: svTransition.moderate },
  exit: { opacity: 0, scale: 0.98, filter: 'blur(3px)', transition: { duration: SV_DURATION.fast, ease: SV_EASE_EXIT } },
}

export const svCardInteractive = {
  whileHover: { y: -2, transition: svTransition.standard },
  whileTap: { scale: 0.985, transition: svTransition.fast },
} as const
