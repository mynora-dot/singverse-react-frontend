import { getJson } from '@/lib/http'

export type Platform = 'mobile' | 'tv'

type ReleaseVariant = { abi: string; size: number; sha256: string; url: string }

export type AvailableClientRelease = {
  available: true
  versionCode: number
  versionName: string
  minSdk: number
  abis: string[]
  size: number
  sha256: string
  certificateSha256: string
  notes?: string
  url: string
  variants?: ReleaseVariant[]
}

export type ClientRelease = AvailableClientRelease | { available: false }

const maxApkSize = 256 * 1024 * 1024
const allowedAbis: Record<Platform, readonly string[]> = {
  mobile: ['armeabi-v7a', 'arm64-v8a', 'x86_64'],
  tv: ['armeabi-v7a', 'arm64-v8a', 'x86', 'x86_64'],
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function isApkSize(value: unknown): value is number {
  return isPositiveInteger(value) && value <= maxApkSize
}

function isDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

function isVariant(value: unknown, platform: Platform, apkPath: string): value is ReleaseVariant {
  if (typeof value !== 'object' || value === null) return false
  const variant = value as Partial<ReleaseVariant>
  return typeof variant.abi === 'string' && allowedAbis[platform].includes(variant.abi) &&
    isApkSize(variant.size) && isDigest(variant.sha256) && variant.url === `${apkPath}?abi=${variant.abi}`
}

export async function readRelease(platform: Platform, signal?: AbortSignal): Promise<ClientRelease> {
  const releasePath = `/api/v1/client-releases/${platform}`
  const raw = await getJson(releasePath, undefined, signal)
  if (typeof raw !== 'object' || raw === null || !('available' in raw) || typeof raw.available !== 'boolean') {
    throw new Error('安装包信息无效')
  }
  if (!raw.available) return { available: false }

  const release = raw as Partial<AvailableClientRelease> & { packageName?: unknown }
  const apkPath = `${releasePath}/apk`
  const { versionCode, versionName, packageName, minSdk, abis, size, sha256, certificateSha256, notes, url, variants } = release
  if (!isPositiveInteger(versionCode) || typeof versionName !== 'string' || !versionName.trim() ||
      packageName !== `com.mynora.singverse.${platform}` ||
      !isPositiveInteger(minSdk) || minSdk < (platform === 'tv' ? 21 : 24) ||
      !Array.isArray(abis) || !abis.length || abis.some(abi => typeof abi !== 'string') ||
      !isApkSize(size) || !isDigest(sha256) || !isDigest(certificateSha256) ||
      (notes !== undefined && typeof notes !== 'string') || url !== apkPath) {
    throw new Error('安装包信息不完整或下载地址无效')
  }

  if (variants !== undefined && (!Array.isArray(variants) || !variants.length ||
      variants.length > allowedAbis[platform].length || variants.some(variant => !isVariant(variant, platform, apkPath)) ||
      new Set(variants.map(variant => variant.abi)).size !== variants.length)) {
    throw new Error('分架构安装包信息或下载地址无效')
  }

  return { available: true, versionCode, versionName, minSdk, abis, size, sha256, certificateSha256, notes, url, variants }
}

export function reachableOrigin(origin: string): boolean {
  try {
    const { protocol, hostname } = new URL(origin)
    const host = hostname.toLowerCase().replace(/\.$/, '')
    if (protocol !== 'http:' && protocol !== 'https:') return false
    if (['localhost', '[::1]', '[::]', '0.0.0.0'].includes(host) || /^127(?:\.\d+){3}$/.test(host) || host.endsWith('.localhost')) return false
    // URL normalizes IPv4-mapped IPv6 addresses to two hexadecimal groups.
    const mapped = /^\[::ffff:([\da-f]+):([\da-f]+)\]$/.exec(host)
    if (!mapped) return true
    const high = Number.parseInt(mapped[1], 16)
    const low = Number.parseInt(mapped[2], 16)
    return (high >> 8) !== 127 && (high !== 0 || low !== 0)
  } catch {
    return false
  }
}
