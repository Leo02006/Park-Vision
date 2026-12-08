import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Pause, Play, RotateCcw, Video, Radio, Settings, ShieldCheck, Layers } from 'lucide-react';
import { ParkingSlot, TelemetryData } from '../types';

interface VideoPlayerProps {
  currentFrame: string | null;
  isStreaming: boolean;
  videoUrl: string | null;
  slots: ParkingSlot[];
  sourceDimensions: { width: number; height: number };
  telemetry: TelemetryData | null;
  videoFps: number;
  initialTime: number;
  onPlaybackTimeChange: (time: number) => void;
  onTogglePlay: () => void;
  onRestart: () => void;
  onBackToCalibrate: () => void;
  fps: number;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  currentFrame,
  isStreaming,
  videoUrl,
  slots,
  sourceDimensions,
  telemetry,
  videoFps,
  initialTime,
  onPlaybackTimeChange,
  onTogglePlay,
  onRestart,
  onBackToCalibrate,
  fps,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [displayMode, setDisplayMode] = useState<'original' | 'ai'>('ai');

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !videoUrl) return;

    if (isStreaming) {
      video.play().catch((error) => console.error('Video playback failed:', error));
    } else {
      video.pause();
    }
  }, [isStreaming, videoUrl]);

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch((err) => console.error(err));
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch((err) => console.error(err));
      setIsFullscreen(false);
    }
  };

  const restartPlayback = () => {
    if (videoRef.current) {
      videoRef.current.currentTime = 0;
      onPlaybackTimeChange(0);
    }
    onRestart();
  };

  return (
    <div
      ref={containerRef}
      className="bg-slate-900/90 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl flex flex-col h-full"
    >
      {/* Panel Header */}
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between bg-slate-950/60">
        <div className="flex items-center gap-2">
          <div className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <span>Live Camera Feed</span>
            <span className="px-2 py-0.5 text-[10px] bg-slate-800 text-slate-300 rounded font-mono border border-slate-700">
              YOLO11n + SHAPELY
            </span>
          </h3>
        </div>

        {/* Live Badges */}
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-lg border border-slate-700 bg-slate-800/80 p-0.5 text-[10px]">
            <button
              type="button"
              onClick={() => setDisplayMode('original')}
              className={`rounded-md px-2 py-1 transition ${
                displayMode === 'original' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-white'
              }`}
            >
              Original
            </button>
            <button
              type="button"
              onClick={() => setDisplayMode('ai')}
              className={`rounded-md px-2 py-1 transition ${
                displayMode === 'ai' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-white'
              }`}
            >
              AI View
            </button>
          </div>
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-[11px] text-emerald-400 font-mono font-medium">
            <Radio className="w-3 h-3 animate-pulse" />
            <span>LIVE</span>
          </div>

          <div className="px-2.5 py-1 rounded-lg bg-slate-800/80 text-[10px] text-cyan-400 font-mono">
            VIDEO {videoFps > 0 ? videoFps.toFixed(1) : '—'} FPS
          </div>
          <div className="px-2.5 py-1 rounded-lg bg-slate-800/80 text-[10px] text-slate-300 font-mono">
            ANALYSIS {fps > 0 ? fps.toFixed(1) : '0.0'} FPS
          </div>
        </div>
      </div>

      {/* Video Canvas / Image Viewport */}
      <div className="relative flex-1 bg-slate-950 flex items-center justify-center min-h-[460px] overflow-hidden">
        {videoUrl && (
          <video
            ref={videoRef}
            src={videoUrl}
            muted
            loop
            playsInline
            preload="auto"
            className={`max-h-[70vh] max-w-full w-auto h-auto object-contain select-none ${
              displayMode === 'original' ? '' : 'hidden'
            }`}
            onTimeUpdate={(event) => onPlaybackTimeChange(event.currentTarget.currentTime)}
            onLoadedMetadata={(event) => {
              if (initialTime > 0) {
                const maxTime = Number.isFinite(event.currentTarget.duration)
                  ? Math.max(0, event.currentTarget.duration - 0.1)
                  : initialTime;
                event.currentTarget.currentTime = Math.min(
                  initialTime,
                  maxTime,
                );
              }
            }}
          />
        )}
        {videoUrl && displayMode === 'original' && slots.length > 0 &&
          sourceDimensions.width > 0 && sourceDimensions.height > 0 && (
            <svg
              viewBox={`0 0 ${sourceDimensions.width} ${sourceDimensions.height}`}
              width={sourceDimensions.width}
              height={sourceDimensions.height}
              preserveAspectRatio="xMidYMid meet"
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 h-auto w-auto max-h-[70vh] max-w-full -translate-x-1/2 -translate-y-1/2"
            >
              {slots.map((slot) => {
                const status = telemetry?.slot_statuses.find((item) => item.id === slot.id)?.status;
                const points = slot.points.map((point) => point.join(',')).join(' ');
                const centerX = slot.points.reduce((sum, point) => sum + point[0], 0) / slot.points.length;
                const centerY = slot.points.reduce((sum, point) => sum + point[1], 0) / slot.points.length;
                const color = status === 'occupied' ? '#f43f5e' : status === 'vacant' ? '#10b981' : '#38bdf8';
                return (
                  <g key={slot.id}>
                    <polygon
                      points={points}
                      fill={color}
                      fillOpacity={status ? 0.16 : 0.04}
                      stroke={color}
                      strokeWidth={Math.max(3, sourceDimensions.height * 0.002)}
                      vectorEffect="non-scaling-stroke"
                    />
                    <text
                      x={centerX}
                      y={centerY}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fill="#ffffff"
                      stroke="#020617"
                      strokeWidth={Math.max(3, sourceDimensions.height * 0.002)}
                      paintOrder="stroke"
                      fontSize={Math.max(16, Math.min(sourceDimensions.width, sourceDimensions.height) * 0.025)}
                      fontWeight="bold"
                    >
                      {slot.name}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        {currentFrame && displayMode === 'ai' ? (
          <img
            src={currentFrame}
            alt="AI-annotated video frame"
            className="max-h-[70vh] max-w-full w-auto h-auto object-contain select-none"
          />
        ) : displayMode === 'ai' || !videoUrl ? (
          <div className="text-center space-y-3 p-8">
            <div className="w-12 h-12 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center mx-auto text-slate-400 animate-pulse">
              <Video className="w-6 h-6" />
            </div>
            <p className="text-sm text-slate-400">Connecting to live camera stream...</p>
            <div className="w-6 h-6 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin mx-auto" />
          </div>
        ) : null}

        {/* Subtle Watermark Overlay */}
        <div className="absolute top-3 left-3 bg-slate-950/70 backdrop-blur-md px-2.5 py-1 rounded-lg border border-slate-800 text-[10px] text-slate-300 font-mono">
          CAMERA 01 • SURVEILLANCE
        </div>

        {/* Legend Overlay at Bottom-Left */}
        {displayMode === 'ai' ? (
          <div className="absolute bottom-3 left-3 bg-slate-950/80 backdrop-blur-md px-3 py-1.5 rounded-xl border border-slate-800 text-[11px] text-slate-300 flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)]" />
              <span>Vacant</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]" />
              <span>Occupied</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-2 rounded-sm border border-orange-400" />
              <span>Moving car</span>
            </div>
          </div>
        ) : (
          <div className="absolute bottom-3 left-3 bg-slate-950/80 backdrop-blur-md px-3 py-1.5 rounded-xl border border-slate-800 text-[11px] text-slate-300">
            Slot outlines and colors match the parking map
          </div>
        )}
      </div>

      {/* Bottom Controls Bar */}
      <div className="px-4 py-2.5 bg-slate-950/80 border-t border-slate-800 flex items-center justify-between text-xs">
        <div className="flex items-center gap-2">
          <button
            onClick={onTogglePlay}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium flex items-center gap-1.5 transition"
          >
            {isStreaming ? (
              <>
                <Pause className="w-3.5 h-3.5 text-amber-400" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 text-emerald-400 fill-emerald-400" />
                <span>Resume</span>
              </>
            )}
          </button>

          <button
            onClick={restartPlayback}
            title="Restart Video and Analysis"
            className="p-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 transition"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onBackToCalibrate}
            className="px-3 py-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 font-medium flex items-center gap-1.5 transition"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Re-Calibrate</span>
          </button>

          <button
            onClick={toggleFullscreen}
            title="Toggle Fullscreen"
            className="p-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 transition"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
