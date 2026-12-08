import React from 'react';
import { ShieldCheck, Video, MapPin, Radio, Sparkles } from 'lucide-react';

interface HeaderProps {
  currentStep: 1 | 2;
  setStep: (step: 1 | 2) => void;
  isStreaming: boolean;
  onReset: () => void;
  canNavigateToLive: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  currentStep,
  setStep,
  isStreaming,
  onReset,
  canNavigateToLive,
}) => {
  return (
    <header className="border-b border-slate-800 bg-slate-900/90 backdrop-blur-md sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
        {/* Brand */}
        <div className="flex items-center gap-3">
          <div className="relative">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-600 via-teal-500 to-cyan-400 p-0.5 flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <div className="w-full h-full bg-slate-950 rounded-[10px] flex items-center justify-center">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
              </div>
            </div>
            {isStreaming && (
              <span className="absolute -top-1 -right-1 flex h-3 w-3">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span>
              </span>
            )}
          </div>

          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-white flex items-center gap-1.5">
                Park<span className="text-emerald-400">Vision</span>
              </h1>
              <span className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 rounded-full tracking-wide">
                YOLO11n + HOMOGRAPHY
              </span>
            </div>
            <p className="text-xs text-slate-400 hidden sm:block">AI-Powered Smart Parking & Top-View Telemetry</p>
          </div>
        </div>

        {/* Step Navigation */}
        <div className="flex items-center bg-slate-950/70 p-1 rounded-xl border border-slate-800">
          <button
            onClick={() => setStep(1)}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all ${
              currentStep === 1
                ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-900/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Video className="w-3.5 h-3.5" />
            <span>1. Upload & Calibrate</span>
          </button>

          <button
            onClick={() => canNavigateToLive && setStep(2)}
            disabled={!canNavigateToLive}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all ${
              currentStep === 2
                ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md shadow-emerald-900/40'
                : canNavigateToLive
                ? 'text-slate-400 hover:text-slate-200 cursor-pointer'
                : 'text-slate-600 cursor-not-allowed'
            }`}
          >
            <Radio className={`w-3.5 h-3.5 ${isStreaming ? 'animate-pulse text-emerald-400' : ''}`} />
            <span>2. Live Split-Screen</span>
          </button>
        </div>

        {/* Actions / Status */}
        <div className="flex items-center gap-3">
          <div className="hidden md:flex items-center gap-2 px-3 py-1 rounded-lg bg-slate-800/60 border border-slate-700/50 text-xs">
            <span
              className={`w-2 h-2 rounded-full ${
                isStreaming ? 'bg-emerald-400 animate-ping' : 'bg-slate-500'
              }`}
            />
            <span className="text-slate-300 font-medium">
              {isStreaming ? 'LIVE STREAMING' : 'READY'}
            </span>
          </div>

          <button
            onClick={onReset}
            title="Reset All"
            className="text-xs text-slate-400 hover:text-slate-200 px-3 py-1.5 rounded-lg bg-slate-800/40 hover:bg-slate-800 border border-slate-800 transition"
          >
            New Session
          </button>
        </div>
      </div>
    </header>
  );
};
