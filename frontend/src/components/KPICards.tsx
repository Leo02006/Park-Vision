import React from 'react';
import { Car, CheckCircle2, AlertCircle, Percent, Activity, Gauge } from 'lucide-react';
import { TelemetryData } from '../types';

interface KPICardsProps {
  telemetry: TelemetryData | null;
  fps: number;
}

export const KPICards: React.FC<KPICardsProps> = ({ telemetry, fps }) => {
  const total = telemetry?.total ?? 0;
  const occupied = telemetry?.occupied ?? 0;
  const vacant = telemetry?.vacant ?? 0;
  const occupancyRate = telemetry?.occupancy_rate ?? (total > 0 ? Math.round((occupied / total) * 100) : 0);
  const activeVehicles = telemetry?.vehicle_positions?.length ?? 0;

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5 mb-6">
      {/* 1. Total Spaces */}
      <div className="bg-slate-900/90 border border-slate-800/80 rounded-2xl p-4 relative overflow-hidden shadow-lg backdrop-blur-sm">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Total Slots</span>
          <div className="w-8 h-8 rounded-xl bg-slate-800/90 flex items-center justify-center text-slate-300">
            <Car className="w-4 h-4" />
          </div>
        </div>
        <div className="mt-2.5 flex items-baseline gap-2">
          <span className="text-3xl font-black tracking-tight text-white">{total}</span>
          <span className="text-xs text-slate-400">Calibrated Bays</span>
        </div>
        <div className="mt-2 text-[11px] text-slate-400 flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-blue-400 inline-block" />
          <span>Monitored 24/7</span>
        </div>
      </div>

      {/* 2. Vacant Spaces (Green) */}
      <div className="bg-gradient-to-b from-emerald-950/40 to-slate-900/90 border border-emerald-500/30 rounded-2xl p-4 relative overflow-hidden shadow-lg shadow-emerald-950/30 backdrop-blur-sm group">
        <div className="absolute top-0 right-0 w-24 h-24 bg-emerald-500/10 rounded-full blur-2xl pointer-events-none group-hover:bg-emerald-500/20 transition-all" />
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-emerald-400 uppercase tracking-wider flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            Vacant
          </span>
          <div className="w-8 h-8 rounded-xl bg-emerald-500/20 flex items-center justify-center text-emerald-400 border border-emerald-500/30">
            <CheckCircle2 className="w-4 h-4" />
          </div>
        </div>
        <div className="mt-2.5 flex items-baseline gap-2">
          <span className="text-3xl font-black tracking-tight text-emerald-300 drop-shadow-[0_0_12px_rgba(52,211,153,0.4)]">
            {vacant}
          </span>
          <span className="text-xs text-emerald-400/80 font-medium">Available</span>
        </div>
        <div className="mt-2 text-[11px] text-emerald-400/70 flex items-center justify-between">
          <span>{total > 0 ? Math.round((vacant / total) * 100) : 0}% capacity</span>
          <span className="text-[10px] bg-emerald-500/20 px-1.5 py-0.5 rounded text-emerald-300 font-mono">READY</span>
        </div>
      </div>

      {/* 3. Occupied Spaces (Red) */}
      <div className="bg-gradient-to-b from-rose-950/40 to-slate-900/90 border border-rose-500/30 rounded-2xl p-4 relative overflow-hidden shadow-lg shadow-rose-950/30 backdrop-blur-sm group">
        <div className="absolute top-0 right-0 w-24 h-24 bg-rose-500/10 rounded-full blur-2xl pointer-events-none group-hover:bg-rose-500/20 transition-all" />
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-rose-400 uppercase tracking-wider flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-rose-400" />
            Occupied
          </span>
          <div className="w-8 h-8 rounded-xl bg-rose-500/20 flex items-center justify-center text-rose-400 border border-rose-500/30">
            <AlertCircle className="w-4 h-4" />
          </div>
        </div>
        <div className="mt-2.5 flex items-baseline gap-2">
          <span className="text-3xl font-black tracking-tight text-rose-300 drop-shadow-[0_0_12px_rgba(244,63,94,0.4)]">
            {occupied}
          </span>
          <span className="text-xs text-rose-400/80 font-medium">Parked</span>
        </div>
        <div className="mt-2 text-[11px] text-rose-400/70 flex items-center justify-between">
          <span>{total > 0 ? Math.round((occupied / total) * 100) : 0}% filled</span>
          <span className="text-[10px] bg-rose-500/20 px-1.5 py-0.5 rounded text-rose-300 font-mono">IN USE</span>
        </div>
      </div>

      {/* 4. Occupancy Rate */}
      <div className="bg-slate-900/90 border border-slate-800/80 rounded-2xl p-4 relative overflow-hidden shadow-lg backdrop-blur-sm">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Occupancy Rate</span>
          <div className="w-8 h-8 rounded-xl bg-slate-800/90 flex items-center justify-center text-amber-400">
            <Percent className="w-4 h-4" />
          </div>
        </div>
        <div className="mt-2.5 flex items-baseline gap-2">
          <span className="text-3xl font-black tracking-tight text-white">{occupancyRate}%</span>
        </div>
        {/* Mini progress bar */}
        <div className="mt-2.5 w-full bg-slate-800 h-2 rounded-full overflow-hidden">
          <div
            className={`h-full transition-all duration-500 rounded-full ${
              occupancyRate > 80
                ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.6)]'
                : occupancyRate > 50
                ? 'bg-amber-500'
                : 'bg-emerald-500'
            }`}
            style={{ width: `${Math.min(100, Math.max(0, occupancyRate))}%` }}
          />
        </div>
      </div>

      {/* 5. Live Telemetry & FPS */}
      <div className="col-span-2 sm:col-span-1 bg-slate-900/90 border border-slate-800/80 rounded-2xl p-4 relative overflow-hidden shadow-lg backdrop-blur-sm">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Live Telemetry</span>
          <div className="w-8 h-8 rounded-xl bg-slate-800/90 flex items-center justify-center text-cyan-400">
            <Activity className="w-4 h-4" />
          </div>
        </div>
        <div className="mt-2.5 flex items-baseline justify-between">
          <div>
            <div className="text-2xl font-black text-cyan-400 font-mono">
              {fps > 0 ? fps.toFixed(1) : '20.0'} <span className="text-xs font-normal text-slate-400">FPS</span>
            </div>
          </div>
          <div className="text-right">
            <span className="text-xs text-slate-400 block">
              Vehicles {((telemetry as any)?.moving_vehicles_count ?? 0) > 0 && <span className="text-cyan-400 font-bold">• {((telemetry as any)?.moving_vehicles_count)} moving</span>}
            </span>
            <span className="text-lg font-bold text-amber-400 font-mono">{activeVehicles}</span>
          </div>
        </div>
        <div className="mt-2 text-[10px] text-slate-400 flex items-center justify-between border-t border-slate-800/60 pt-1.5">
          <span className="text-slate-400 font-mono">8-Frame Smooth Buffer</span>
          <span className="text-emerald-400 font-medium font-mono">IoU &gt; 0.35</span>
        </div>
      </div>
    </div>
  );
};
