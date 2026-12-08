import React from 'react';
import { CheckCircle2, AlertCircle, Car, Shield, BarChart3 } from 'lucide-react';
import { SlotStatus } from '../types';

interface SlotTableProps {
  slotStatuses: SlotStatus[];
}

export const SlotTable: React.FC<SlotTableProps> = ({ slotStatuses }) => {
  if (!slotStatuses || slotStatuses.length === 0) return null;

  return (
    <div className="mt-6 bg-slate-900/90 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
      <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between bg-slate-950/60">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-emerald-400" />
          <h4 className="text-sm font-semibold text-white">Live Slot Telemetry Matrix</h4>
        </div>
        <span className="text-xs text-slate-400 font-mono">
          Threshold: IoU &gt; 0.35 | 8-Frame Smoothing
        </span>
      </div>

      <div className="overflow-x-auto max-h-56 overflow-y-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-950/80 text-slate-400 uppercase font-semibold text-[10px] tracking-wider sticky top-0 border-b border-slate-800">
            <tr>
              <th className="px-5 py-2.5">Slot ID</th>
              <th className="px-5 py-2.5">Status</th>
              <th className="px-5 py-2.5">IoU Overlap</th>
              <th className="px-5 py-2.5">Bay Coverage</th>
              <th className="px-5 py-2.5">Vehicle Type</th>
              <th className="px-5 py-2.5">Confidence</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60 font-mono text-slate-300">
            {slotStatuses.map((s) => {
              const isOccupied = s.status === 'occupied';
              return (
                <tr
                  key={s.id}
                  className={`hover:bg-slate-800/40 transition-colors ${
                    isOccupied ? 'bg-rose-500/10' : 'bg-emerald-500/10'
                  }`}
                >
                  <td className="px-5 py-2.5 font-bold text-white flex items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        isOccupied ? 'bg-rose-500' : 'bg-emerald-500'
                      }`}
                    />
                    {s.name || s.id}
                  </td>
                  <td className="px-5 py-2.5">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-wide ${
                        isOccupied
                          ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                          : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      }`}
                    >
                      {isOccupied ? (
                        <>
                          <AlertCircle className="w-3 h-3 text-rose-400" />
                          {(s as any).is_moving_car ? 'CAR IN MOTION' : 'OCCUPIED'}
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                          VACANT
                        </>
                      )}
                    </span>
                  </td>
                  <td className="px-5 py-2.5">
                    <div className="flex items-center gap-2">
                      <span className={isOccupied ? 'text-rose-400 font-bold' : 'text-slate-400'}>
                        {(s.iou * 100).toFixed(0)}%
                      </span>
                      <div className="w-16 bg-slate-800 h-1.5 rounded-full overflow-hidden">
                        <div
                          className={`h-full ${isOccupied ? 'bg-rose-500' : 'bg-emerald-500'}`}
                          style={{ width: `${Math.min(100, s.iou * 100)}%` }}
                        />
                      </div>
                    </div>
                  </td>
                  <td className="px-5 py-2.5">
                    <span>{(s.coverage * 100).toFixed(0)}%</span>
                  </td>
                  <td className="px-5 py-2.5">
                    {s.vehicle_type ? (
                      <span className="capitalize text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                        {s.vehicle_type}
                      </span>
                    ) : (
                      <span className="text-slate-500">—</span>
                    )}
                  </td>
                  <td className="px-5 py-2.5 text-slate-400">
                    {typeof s.confidence === 'number'
                      ? `${(s.confidence * 100).toFixed(0)}%`
                      : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
