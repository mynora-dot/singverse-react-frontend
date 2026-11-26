import { useState } from 'react'
import { cn } from '@/lib/utils'
import './pets.css'
import idle5 from './assets/pets/panda-note-idle.png'
import pet5 from './assets/pets/panda-note.png'
import idle31 from './assets/pets/virtual-singer-idle.png'
import pet31 from './assets/pets/virtual-singer.png'
import idle32 from './assets/pets/cyber-dj-idle.png'
import pet32 from './assets/pets/cyber-dj.png'
import idle33 from './assets/pets/star-mage-idle.png'
import pet33 from './assets/pets/star-mage.png'
import idle34 from './assets/pets/fantasy-knight-idle.png'
import pet34 from './assets/pets/fantasy-knight.png'
import idle35 from './assets/pets/android-singer-idle.png'
import pet35 from './assets/pets/android-singer.png'
import idle36 from './assets/pets/vampire-violinist-idle.png'
import pet36 from './assets/pets/vampire-violinist.png'
import idle37 from './assets/pets/service-robot-idle.png'
import pet37 from './assets/pets/service-robot.png'
import idle38 from './assets/pets/industrial-mecha-idle.png'
import pet38 from './assets/pets/industrial-mecha.png'
import idle39 from './assets/pets/cyber-navigator-idle.png'
import pet39 from './assets/pets/cyber-navigator.png'
import idle40 from './assets/pets/ai-core-idle.png'
import pet40 from './assets/pets/ai-core.png'
import idle41 from './assets/pets/space-pilot-idle.png'
import pet41 from './assets/pets/space-pilot.png'
import idle42 from './assets/pets/alien-traveler-idle.png'
import pet42 from './assets/pets/alien-traveler.png'

interface AssistantPetAppearance { id: string; name: string; description: string; src?: string; animationSrc?: string }
/** Stable persisted IDs; keep in sync with the API petId enum and backend allowlist. */
export const assistantPets: readonly AssistantPetAppearance[] = [
  { id: 'music-sprite', name: '音符团子', description: '戴上耳机，陪你整理每一首歌。' },
  { id: 'panda-note', name: '05 · 音符熊猫', description: '抱着音符，陪你享受音乐。', src: pet5, animationSrc: idle5 },
  { id: 'virtual-singer', name: '31 · 虚拟歌姬', description: '用清亮歌声点亮音乐时光。', src: pet31, animationSrc: idle31 },
  { id: 'cyber-dj', name: '32 · 赛博 DJ', description: '跟随节拍，发现下一首好歌。', src: pet32, animationSrc: idle32 },
  { id: 'star-mage', name: '33 · 星月法师', description: '让星光陪伴每一段旋律。', src: pet33, animationSrc: idle33 },
  { id: 'fantasy-knight', name: '34 · 幻想剑士', description: '和你踏上音乐冒险。', src: pet34, animationSrc: idle34 },
  { id: 'android-singer', name: '35 · 仿生少女', description: '来自未来的音乐伙伴。', src: pet35, animationSrc: idle35 },
  { id: 'vampire-violinist', name: '36 · 吸血鬼乐师', description: '用琴弦奏响夜色中的旋律。', src: pet36, animationSrc: idle36 },
  { id: 'service-robot', name: '37 · 服务机器人', description: '随时待命的音乐搭档。', src: pet37, animationSrc: idle37 },
  { id: 'industrial-mecha', name: '38 · 工业机甲', description: '钢铁外壳，热爱音乐的心。', src: pet38, animationSrc: idle38 },
  { id: 'cyber-navigator', name: '39 · 赛博领航员', description: '在霓虹之间寻找新的声音。', src: pet39, animationSrc: idle39 },
  { id: 'ai-core', name: '40 · 悬浮 AI 核心', description: '让灵感与旋律环绕身边。', src: pet40, animationSrc: idle40 },
  { id: 'space-pilot', name: '41 · 太空飞行员', description: '一起探索音乐的星海。', src: pet41, animationSrc: idle41 },
  { id: 'alien-traveler', name: '42 · 外星旅者', description: '从遥远星球带来音乐问候。', src: pet42, animationSrc: idle42 },
]


export function PetAppearance({ id, still = true, paused = false, className }: {
  id?: string; still?: boolean; paused?: boolean; className?: string
}) {
  const pet = assistantPets.find(item => item.id === id) ?? assistantPets[0]!
  const [ready, setReady] = useState<string | null>(null)
  const animate = !still && !!pet.animationSrc
  return pet.src ? (
    <span aria-hidden="true" className={cn('assistant-pet assistant-pet-image', paused && 'paused', animate && ready === pet.animationSrc && 'sprite-ready', className)}>
      <img className="pet-static" src={pet.src} alt="" width="128" height="128" draggable={false} decoding="async" loading="lazy" />
      {animate && <img className="pet-sheet" key={pet.animationSrc} src={pet.animationSrc} alt="" width="256" height="256" draggable={false}
        decoding="async" onLoad={() => setReady(pet.animationSrc!)} onError={() => setReady(null)} />}
    </span>
  ) : <span aria-hidden="true" className={cn('assistant-pet', still && 'still', paused && 'paused', className)}>
    <svg viewBox="0 0 100 100" fill="none"><ellipse cx="50" cy="90" rx="30" ry="4" fill="currentColor" opacity=".12" /><g className="pet-body"><path d="M20 57C20 34 31 20 50 20S80 34 80 57V65C80 81 67 88 50 88S20 81 20 65Z" fill="#C9E9D8" stroke="#35745B" strokeWidth="2.5"/><path d="M25 51V46C25 30 36 17 50 17S75 30 75 46V51" stroke="#35745B" strokeWidth="6" strokeLinecap="round"/><rect x="17" y="45" width="12" height="22" rx="6" fill="#35745B"/><rect x="71" y="45" width="12" height="22" rx="6" fill="#35745B"/><path className="pet-eyes" d="M38 56V61M62 56V61" stroke="#294E41" strokeWidth="4" strokeLinecap="round"/><path d="M44 69Q50 75 56 69" stroke="#294E41" strokeWidth="2.5" strokeLinecap="round"/><ellipse cx="33" cy="67" rx="5" ry="3" fill="#EAB8A8"/><ellipse cx="67" cy="67" rx="5" ry="3" fill="#EAB8A8"/><path d="M47 14L52 5L57 14" fill="#D7A857"/><path d="M85 26V15L94 13V23M85 26C80 24 79 30 83 30C86 30 86 27 85 26M94 23C89 21 88 27 92 27C95 27 95 24 94 23" stroke="#6B9A80" strokeWidth="2" strokeLinecap="round"/></g></svg>
  </span>
}
