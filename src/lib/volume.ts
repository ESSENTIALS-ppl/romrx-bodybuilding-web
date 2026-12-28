export interface VolumeThresholds {
  mv: number
  mev: number
  mav_low: number
  mav_high: number
  mrv: number
}

export type VolumeZone = 'under' | 'maintenance' | 'growth' | 'productive' | 'high' | 'overreaching'

export const VOLUME_DEFINITIONS = [
  { key: 'MV', text: 'Maintenance Volume' },
  { key: 'MEV', text: 'Minimum Effective Volume (where growth starts)' },
  { key: 'MAV', text: 'Maximum Adaptive Volume' },
  { key: 'MRV', text: 'Maximum Recoverable Volume' },
] as const

export const VOLUME_LEGEND: ReadonlyArray<{ zone: VolumeZone; label: string; bar: string }> = [
  { zone: 'under', label: 'Below maintenance', bar: 'bg-miami-text/30' },
  { zone: 'maintenance', label: 'Maintenance (MV to below MEV)', bar: 'bg-sky-400' },
  { zone: 'growth', label: 'Growth (MEV to MAV)', bar: 'bg-yellow-tier' },
  { zone: 'productive', label: 'Productive (MAV)', bar: 'bg-green-tier' },
  { zone: 'high', label: 'High (above MAV to MRV)', bar: 'bg-miami' },
  { zone: 'overreaching', label: 'Over MRV', bar: 'bg-red-tier' },
]

export function classifyVolume(sets: number, lm: VolumeThresholds): { zone: VolumeZone; label: string; cls: string; bar: string } {
  if (sets <= 0) return { zone: 'under', label: 'No direct sets', cls: 'text-miami-text/50', bar: 'bg-miami-text/30' }
  if (sets < lm.mv) return { zone: 'under', label: 'Below maintenance', cls: 'text-miami-text/50', bar: 'bg-miami-text/30' }
  if (sets < lm.mev) return { zone: 'maintenance', label: 'Maintenance', cls: 'text-sky-400', bar: 'bg-sky-400' }
  if (sets < lm.mav_low) return { zone: 'growth', label: 'Growth', cls: 'text-yellow-tier', bar: 'bg-yellow-tier' }
  if (sets <= lm.mav_high) return { zone: 'productive', label: 'Productive', cls: 'text-green-tier', bar: 'bg-green-tier' }
  if (sets <= lm.mrv) return { zone: 'high', label: 'High', cls: 'text-miami', bar: 'bg-miami' }
  return { zone: 'overreaching', label: 'Over MRV', cls: 'text-red-tier', bar: 'bg-red-tier' }
}
