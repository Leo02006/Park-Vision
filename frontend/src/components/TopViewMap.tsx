import React from 'react';
import { TelemetryData, TopViewSlot } from '../types';

interface TopViewMapProps {
  telemetry: TelemetryData | null;
  sourceDimensions: { width: number; height: number };
  manualStatuses: Record<string, 'vacant' | 'occupied'>;
  onManualStatusChange: (slotId: string, status: 'vacant' | 'occupied') => void;
  onClearManualStatuses: () => void;
}

export const TopViewMap: React.FC<TopViewMapProps> = ({
  telemetry,
  sourceDimensions,
  manualStatuses,
  onManualStatusChange,
  onClearManualStatuses,
}) => {
  const mapWidth = telemetry?.map_dimensions?.width || sourceDimensions.width;
  const mapHeight = telemetry?.map_dimensions?.height || sourceDimensions.height;
  const slots: TopViewSlot[] = telemetry?.top_view_slots || [];

  const getCentroid = (points: [number, number][]): [number, number] => {
    const x = points.reduce((sum, point) => sum + point[0], 0) / points.length;
    const y = points.reduce((sum, point) => sum + point[1], 0) / points.length;
    return [Math.round(x), Math.round(y)];
  };

  return (
    <div className="bg-slate-900/90 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl flex flex-col h-full">
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between bg-slate-950/60">
        <div className="flex items-center gap-2">
          <div className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-pulse" />
          <h3 className="text-sm font-semibold text-white">Parking Space Status</h3>
          <span className="px-2 py-0.5 text-[10px] bg-slate-800 text-cyan-400 rounded font-mono border border-slate-700">
            {mapWidth}x{mapHeight}
          </span>
        </div>

        <div className="flex items-center gap-3 text-[11px] text-slate-300">
          <span className="flex items-center gap-1.5 font-mono">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
            Vacant ({telemetry?.vacant ?? 0})
          </span>
          <span className="flex items-center gap-1.5 font-mono">
            <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" />
            Occupied ({telemetry?.occupied ?? 0})
          </span>
        </div>
      </div>

      <div
        className="relative flex-none bg-slate-950 flex items-center justify-center p-3 overflow-hidden"
        style={{ height: 'min(70vh, 560px)' }}
      >
        <svg
          width={mapWidth}
          height={mapHeight}
          viewBox={`0 0 ${mapWidth} ${mapHeight}`}
          preserveAspectRatio="xMidYMid meet"
          className="block w-auto h-auto max-w-full max-h-full select-none rounded-xl border border-slate-800/80 shadow-inner"
          style={{ background: '#0b0f19' }}
        >
          <defs>
            <pattern id="asphalt-grain" width="40" height="40" patternUnits="userSpaceOnUse">
              <rect width="40" height="40" fill="#0f172a" />
              <circle cx="10" cy="10" r="1" fill="#1e293b" opacity="0.4" />
              <circle cx="30" cy="30" r="1" fill="#1e293b" opacity="0.4" />
              <circle cx="20" cy="20" r="1.5" fill="#334155" opacity="0.3" />
            </pattern>
            <filter id="glow-green" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="0" stdDeviation="4" floodColor="#10b981" floodOpacity="0.6" />
            </filter>
            <filter id="glow-red" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="0" stdDeviation="4" floodColor="#f43f5e" floodOpacity="0.6" />
            </filter>
          </defs>

          <rect x="0" y="0" width={mapWidth} height={mapHeight} fill="url(#asphalt-grain)" />

          {slots.length === 0 ? (
            <text
              x={mapWidth / 2}
              y={mapHeight / 2}
              textAnchor="middle"
              fill="#64748b"
              fontSize="13"
              fontStyle="italic"
            >
              Waiting for parking space data...
            </text>
          ) : (
            slots.map((slot) => {
              const isOccupied = slot.status === 'occupied';
              const isManuallySet = Boolean(manualStatuses[slot.id]);
              const points = slot.points.map((point) => point.join(',')).join(' ');
              const [centerX, centerY] = getCentroid(slot.points);
              const nextStatus = isOccupied ? 'vacant' : 'occupied';
              const toggleManualStatus = () => onManualStatusChange(slot.id, nextStatus);

              return (
                <g
                  key={slot.id}
                  className="cursor-pointer"
                  role="button"
                  tabIndex={0}
                  aria-label={`${slot.name} is ${isOccupied ? 'occupied' : 'vacant'}. Click to mark ${nextStatus}.`}
                  onClick={toggleManualStatus}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      toggleManualStatus();
                    }
                  }}
                >
                  <title>
                    {`${slot.name}: ${isOccupied ? 'occupied' : 'vacant'}. Click to mark ${nextStatus}${isManuallySet ? ' (manual override)' : ''}.`}
                  </title>
                  <polygon
                    points={points}
                    fill={isOccupied ? 'rgba(239, 68, 68, 0.40)' : 'rgba(16, 185, 129, 0.30)'}
                    stroke={isOccupied ? '#f43f5e' : '#10b981'}
                    strokeWidth="2.5"
                    filter={isOccupied ? 'url(#glow-red)' : 'url(#glow-green)'}
                  />
                  <polygon
                    points={points}
                    fill="none"
                    stroke="#ffffff"
                    strokeWidth="1"
                    strokeDasharray="4 3"
                    opacity="0.3"
                  />

                  <g transform={`translate(${centerX}, ${centerY})`}>
                    <rect
                      x="-26"
                      y="-16"
                      width="52"
                      height="32"
                      rx="6"
                      fill="#0f172a"
                      stroke={isOccupied ? '#f43f5e' : '#10b981'}
                      strokeWidth="1.5"
                    />
                    {isManuallySet && (
                      <circle cx="21" cy="-11" r="3" fill="#fbbf24" stroke="#0f172a" strokeWidth="1" />
                    )}
                    <text
                      x="0"
                      y="-3"
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="10"
                      fontWeight="bold"
                      fontFamily="sans-serif"
                    >
                      {slot.name}
                    </text>
                    <text
                      x="0"
                      y="9"
                      textAnchor="middle"
                      fill={isOccupied ? '#fca5a5' : '#86efac'}
                      fontSize="7.5"
                      fontWeight="bold"
                      fontFamily="monospace"
                    >
                      {isOccupied ? 'OCCUPIED' : 'VACANT'}
                    </text>
                  </g>
                </g>
              );
            })
          )}
        </svg>
      </div>

      <div className="px-4 py-2 bg-slate-950/80 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-400">
        <div className="flex flex-wrap items-center gap-4">
          <span className="text-cyan-300">Click a bay to manually toggle occupied / vacant</span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            Manual override
          </span>
        </div>
        <div className="flex items-center gap-3 font-mono text-slate-500">
          {Object.keys(manualStatuses).length > 0 && (
            <button
              type="button"
              onClick={onClearManualStatuses}
              className="text-amber-300 hover:text-amber-200 transition-colors"
            >
              Clear manual overrides
            </button>
          )}
          <span>{slots.length} spaces</span>
        </div>
      </div>
    </div>
  );
};
