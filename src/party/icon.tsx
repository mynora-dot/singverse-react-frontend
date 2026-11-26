import {
  ChevronLeft, ChevronRight, CircleCheck, Clock, Ellipsis, Flame, Hand, Heart, LayoutGrid,
  ListPlus, ListFilter, Megaphone, Pause, Play, Plus, RotateCcw, Search, Shuffle,
  SkipForward, ThumbsUp, Tv, UserRound, X,
} from 'lucide-react'

const icons = {
  grid: LayoutGrid, person: UserRound, clock: Clock, fire: Flame, heart: Heart, search: Search, plus: Plus,
  queue: ListPlus, tv: Tv, close: X, more: Ellipsis, pause: Pause, play: Play, next: SkipForward,
  back: ChevronLeft, chevron: ChevronRight, shuffle: Shuffle, restart: RotateCcw, filter: ListFilter,
  like: ThumbsUp, clap: Hand, cheer: Megaphone, check: CircleCheck,
}

export type IconName = keyof typeof icons

export function PartyIcon({ name }: { name: IconName }) {
  const Icon = icons[name]
  return <Icon className="icon" aria-hidden="true" />
}
