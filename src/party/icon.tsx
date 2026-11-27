import {
  ArrowLeftRight, ArrowUpToLine, ChevronDown, ChevronLeft, ChevronRight, CircleCheck, Flame, Heart,
  LayoutGrid, ListFilter, ListMusic, Mic, Moon, MoreHorizontal, Music2, Pause, Play, Plus,
  RotateCcw, Search, Shuffle, SkipForward, SlidersHorizontal, Sparkles, Sun, ThumbsUp, Trash2,
  Tv, Users, X, Trophy,
} from 'lucide-react'
import { cn } from '@/lib/utils'

const icons = {
  music: Music2,
  queue: ListMusic,
  console: SlidersHorizontal,
  artists: Users,
  charts: Trophy,
  grid: LayoutGrid,
  heart: Heart,
  search: Search,
  mic: Mic,
  close: X,
  plus: Plus,
  top: ArrowUpToLine,
  swap: ArrowLeftRight,
  more: MoreHorizontal,
  back: ChevronLeft,
  chevron: ChevronRight,
  chevronDown: ChevronDown,
  play: Play,
  pause: Pause,
  next: SkipForward,
  restart: RotateCcw,
  shuffle: Shuffle,
  trash: Trash2,
  like: ThumbsUp,
  clap: Sparkles,
  cheer: Flame,
  tv: Tv,
  sun: Sun,
  moon: Moon,
  filter: ListFilter,
  check: CircleCheck,
}

export type IconName = keyof typeof icons

export function PartyIcon({ name, className }: { name: IconName; className?: string }) {
  const Icon = icons[name]
  return <Icon className={cn('icon', className)} aria-hidden="true" />
}
