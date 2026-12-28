import { VOLUME_DEFINITIONS, VOLUME_LEGEND } from '../lib/volume'

export function VolumeLegend() {
  return (
    <div className="mb-3 space-y-2 text-[11px] text-miami-text/70" data-testid="volume-legend">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {VOLUME_LEGEND.map(item => (
          <span key={item.zone} className="flex items-center gap-1.5">
            <span className={'inline-block w-2.5 h-3 rounded-sm ' + item.bar} /> {item.label}
          </span>
        ))}
      </div>
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
        {VOLUME_DEFINITIONS.map(d => (
          <div key={d.key}><dt className="inline font-semibold text-miami-text">{d.key}</dt>{' '}<dd className="inline">= {d.text}</dd></div>
        ))}
      </dl>
    </div>
  )
}
