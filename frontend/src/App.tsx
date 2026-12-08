import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Header } from './components/Header';
import { KPICards } from './components/KPICards';
import { CalibrateCanvas } from './components/CalibrateCanvas';
import { VideoPlayer } from './components/VideoPlayer';
import { TopViewMap } from './components/TopViewMap';
import { SlotTable } from './components/SlotTable';
import { ParkingSlot, UploadResponse, PresetResponse, TelemetryData } from './types';
import confetti from 'canvas-confetti';
import { Loader2 } from 'lucide-react';

export function App() {
  const [currentStep, setCurrentStep] = useState<1 | 2>(1);
  const [uploadData, setUploadData] = useState<UploadResponse | null>(null);
  const [lotCorners, setLotCorners] = useState<[number, number][]>([]);
  const [slots, setSlots] = useState<ParkingSlot[]>([]);
  const [manualStatuses, setManualStatuses] = useState<Record<string, 'vacant' | 'occupied'>>({});
  
  // Streaming state
  const [isStreaming, setIsStreaming] = useState(false);
  const [currentFrame, setCurrentFrame] = useState<string | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryData | null>(null);
  const [liveFps, setLiveFps] = useState<number>(20.0);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('Working...');
  const [loadingProgress, setLoadingProgress] = useState(0);
  const [isProgressEstimated, setIsProgressEstimated] = useState(true);
  const [showLoadingOverlay, setShowLoadingOverlay] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [noticeBanner, setNoticeBanner] = useState<string | null>(null);
  const [playbackTime, setPlaybackTime] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const connectionTimeoutRef = useRef<number | null>(null);
  const loadingOverlayDelayRef = useRef<number | null>(null);
  const loadingOverlayHideRef = useRef<number | null>(null);
  const loadingOverlayVisibleRef = useRef(false);
  const lastFrameTimeRef = useRef<number>(Date.now());
  const frameCountRef = useRef<number>(0);
  const playbackTimeRef = useRef(0);

  useEffect(() => {
    if (!isLoading || !isProgressEstimated) return;

    const interval = window.setInterval(() => {
      setLoadingProgress((current) => Math.min(92, current + Math.max(1, Math.ceil((92 - current) * 0.08))));
    }, 250);
    return () => window.clearInterval(interval);
  }, [isLoading, isProgressEstimated]);

  const beginLoading = (message: string, estimated = true) => {
    if (loadingOverlayDelayRef.current !== null) {
      window.clearTimeout(loadingOverlayDelayRef.current);
    }
    if (loadingOverlayHideRef.current !== null) {
      window.clearTimeout(loadingOverlayHideRef.current);
      loadingOverlayHideRef.current = null;
    }
    setLoadingMessage(message);
    setLoadingProgress(0);
    setIsProgressEstimated(estimated);
    setIsLoading(true);
    if (!loadingOverlayVisibleRef.current) {
      loadingOverlayDelayRef.current = window.setTimeout(() => {
        loadingOverlayDelayRef.current = null;
        loadingOverlayVisibleRef.current = true;
        setShowLoadingOverlay(true);
      }, 180);
    }
  };

  const finishLoading = () => {
    setIsLoading(false);
    if (loadingOverlayDelayRef.current !== null) {
      window.clearTimeout(loadingOverlayDelayRef.current);
      loadingOverlayDelayRef.current = null;
    }
    if (!loadingOverlayVisibleRef.current) {
      setLoadingProgress(0);
      return;
    }
    if (loadingOverlayHideRef.current !== null) {
      window.clearTimeout(loadingOverlayHideRef.current);
    }
    setLoadingProgress(100);
    loadingOverlayHideRef.current = window.setTimeout(() => {
      loadingOverlayHideRef.current = null;
      loadingOverlayVisibleRef.current = false;
      setShowLoadingOverlay(false);
      setLoadingProgress(0);
    }, 450);
  };

  const cancelLoading = () => {
    setIsLoading(false);
    if (loadingOverlayDelayRef.current !== null) {
      window.clearTimeout(loadingOverlayDelayRef.current);
      loadingOverlayDelayRef.current = null;
    }
    if (loadingOverlayHideRef.current !== null) {
      window.clearTimeout(loadingOverlayHideRef.current);
      loadingOverlayHideRef.current = null;
    }
    loadingOverlayVisibleRef.current = false;
    setShowLoadingOverlay(false);
    setLoadingProgress(0);
  };

  // Auto-connect to sample preset on first load for zero-click instant demo experience
  useEffect(() => {
    loadSamplePreset(false);
  }, []);

  // Upload MP4 video
  const handleUploadFile = async (file: File) => {
    beginLoading('Uploading video...', false);
    setErrorBanner(null);
    setNoticeBanner(null);
    try {
      const formData = new FormData();
      formData.append('file', file);

      const data = await new Promise<UploadResponse>((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open('POST', '/api/upload');
        request.responseType = 'json';
        request.upload.onprogress = (event) => {
          if (!event.lengthComputable) return;
          setLoadingProgress(Math.round((event.loaded / event.total) * 100));
          if (event.loaded >= event.total) {
            setLoadingMessage('Upload complete; processing video...');
          }
        };
        request.onload = () => {
          const response = request.response as UploadResponse & { detail?: string } | null;
          if (request.status < 200 || request.status >= 300) {
            reject(new Error(response?.detail || `Upload failed (${request.status})`));
            return;
          }
          if (!response?.video_id || !response.first_frame) {
            reject(new Error('The server returned an invalid upload response.'));
            return;
          }
          resolve(response);
        };
        request.onerror = () => reject(new Error('Network error while uploading video.'));
        request.onabort = () => reject(new Error('Video upload was canceled.'));
        request.send(formData);
      });
      setUploadData(data);
      // Reset coordinates for new custom video
      setLotCorners([]);
      setSlots([]);
      setManualStatuses({});
      playbackTimeRef.current = 0;
      setPlaybackTime(0);
      setCurrentStep(1);
    } catch (err: any) {
      setErrorBanner(err.message || 'Failed to upload video');
    } finally {
      finishLoading();
    }
  };

  // Load Preset
  const loadSamplePreset = async (switchStep = false) => {
    beginLoading('Loading sample parking video...');
    setErrorBanner(null);
    setNoticeBanner(null);
    try {
      const res = await fetch('/api/preset');
      if (!res.ok) throw new Error('Failed to fetch sample preset');
      const data: PresetResponse = await res.json();

      setUploadData({
        video_id: data.video_id,
        filename: 'parking_sample.mp4',
        width: data.width,
        height: data.height,
        fps: data.fps,
        first_frame: data.first_frame,
      });
      setLotCorners(data.lot_corners || []);
      setSlots(data.slots || []);
      setManualStatuses({});
      playbackTimeRef.current = 0;
      setPlaybackTime(0);

      if (switchStep) {
        confetti({ particleCount: 40, spread: 60, origin: { y: 0.8 } });
      }
    } catch (err: any) {
      setErrorBanner(err.message || 'Failed to load sample preset');
    } finally {
      finishLoading();
    }
  };

  // AI Auto-Detect slots using YOLO on parked vehicles
  const handleAutoDetectSlots = async () => {
    if (!uploadData?.video_id) return;
    beginLoading('Detecting and mapping parking bays...');
    setErrorBanner(null);
    setNoticeBanner(null);
    try {
      const res = await fetch('/api/auto-detect-slots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ video_id: uploadData.video_id }),
      });
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.detail || `Auto-detection failed (${res.status})`);
      }
      const data = await res.json();
      if (data.slots && data.slots.length > 0) {
        setSlots(data.slots);
        setManualStatuses({});
        const occupied = data.slots.filter((slot: ParkingSlot) => slot.status === 'occupied').length;
        const vacant = data.slots.length - occupied;
        setNoticeBanner(
          `Detected ${data.slots.length} bays: ${occupied} occupied, ${vacant} vacant. Check row ends for missing bays, adjust if needed, then start live detection.`
        );
      }
      if (data.lot_corners && data.lot_corners.length === 4) {
        setLotCorners(data.lot_corners);
      }
      confetti({ particleCount: 35, spread: 50, origin: { y: 0.7 } });
    } catch (err: any) {
      setNoticeBanner(null);
      setErrorBanner(err.message || 'Auto-detection failed');
    } finally {
      finishLoading();
    }
  };

  // Generate uniform row grid of slots
  const handleGenerateGrid = async (rows = 2, cols = 6) => {
    if (!uploadData) return;
    beginLoading('Generating parking grid...');
    setNoticeBanner(null);
    try {
      const res = await fetch('/api/generate-grid', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          width: uploadData.width,
          height: uploadData.height,
          rows,
          cols,
          lot_corners: lotCorners,
        }),
      });
      if (!res.ok) throw new Error('Grid generation failed');
      const data = await res.json();
      setSlots(data.slots || []);
      setManualStatuses({});
      if (data.lot_corners && lotCorners.length < 4) {
        setLotCorners(data.lot_corners);
      }
    } catch (err: any) {
      setErrorBanner(err.message || 'Grid generation failed');
    } finally {
      finishLoading();
    }
  };

  // Start Live Detection (WebSocket)
  const startDetection = () => {
    if (!uploadData || slots.length === 0) return;

    setManualStatuses({});
    setCurrentStep(2);
    connectWebSocket();
    confetti({ particleCount: 50, spread: 70, origin: { y: 0.6 } });
  };

  const connectWebSocket = () => {
    // Close existing socket if open
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    if (connectionTimeoutRef.current !== null) {
      window.clearTimeout(connectionTimeoutRef.current);
    }

    beginLoading('Connecting to live detection...');
    let receivedInitialData = false;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/stream`;

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;
    connectionTimeoutRef.current = window.setTimeout(() => {
      if (wsRef.current !== ws || receivedInitialData) return;
      receivedInitialData = true;
      finishLoading();
      setErrorBanner('Live detection timed out before the first frame arrived. Please try again.');
      ws.close();
    }, 15000);

    ws.onopen = () => {
      setIsStreaming(true);
      setErrorBanner(null);
      // Send initial configuration payload
      ws.send(
        JSON.stringify({
          video_id: uploadData?.video_id || 'sample_default',
          slots: slots,
          lot_corners: lotCorners,
          start_time: playbackTimeRef.current,
        })
      );
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.error) {
          receivedInitialData = true;
          finishLoading();
          setErrorBanner(data.error);
          ws.close();
          return;
        }
        if (data.frame) {
          setCurrentFrame(data.frame);
        }
        if (data.telemetry) {
          setTelemetry(data.telemetry);
        }
        if (!receivedInitialData && (data.frame || data.telemetry)) {
          receivedInitialData = true;
          finishLoading();
          if (connectionTimeoutRef.current !== null) {
            window.clearTimeout(connectionTimeoutRef.current);
            connectionTimeoutRef.current = null;
          }
        }

        // Calculate smooth FPS
        const now = Date.now();
        const delta = (now - lastFrameTimeRef.current) / 1000;
        frameCountRef.current++;
        if (delta >= 1.0) {
          setLiveFps(frameCountRef.current / delta);
          frameCountRef.current = 0;
          lastFrameTimeRef.current = now;
        }
      } catch (e) {
        console.error('Error parsing WS message', e);
      }
    };

    ws.onerror = (err) => {
      console.error('WebSocket error:', err);
      if (wsRef.current === ws) {
        receivedInitialData = true;
        finishLoading();
        setErrorBanner('Could not connect to live detection. Check that the backend is running and try again.');
      }
      setIsStreaming(false);
    };

    ws.onclose = () => {
      if (wsRef.current !== ws) return;
      if (connectionTimeoutRef.current !== null) {
        window.clearTimeout(connectionTimeoutRef.current);
        connectionTimeoutRef.current = null;
      }
      if (!receivedInitialData) {
        finishLoading();
        setErrorBanner('Live detection closed before the first frame arrived. Please try again.');
      }
      setIsStreaming(false);
    };
  };

  const toggleStreaming = () => {
    if (isStreaming) {
      if (wsRef.current) {
        wsRef.current.close();
      }
      setIsStreaming(false);
    } else {
      connectWebSocket();
    }
  };

  const restartStream = () => {
    connectWebSocket();
  };

  const handleReset = () => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setIsStreaming(false);
    setCurrentFrame(null);
    setTelemetry(null);
    setUploadData(null);
    cancelLoading();
    setNoticeBanner(null);
    setLotCorners([]);
    setSlots([]);
    setManualStatuses({});
    playbackTimeRef.current = 0;
    setPlaybackTime(0);
    setCurrentStep(1);
  };

  const handleManualStatusChange = (slotId: string, status: 'vacant' | 'occupied') => {
    setManualStatuses((previous) => ({ ...previous, [slotId]: status }));
  };

  const displayedTelemetry = useMemo(() => {
    if (!telemetry) return null;

    const slotStatuses = telemetry.slot_statuses.map((slot) => ({
      ...slot,
      ...(manualStatuses[slot.id]
        ? { status: manualStatuses[slot.id], is_manually_set: true }
        : { is_manually_set: false }),
    }));
    const topViewSlots = telemetry.top_view_slots.map((slot) => ({
      ...slot,
      ...(manualStatuses[slot.id]
        ? { status: manualStatuses[slot.id], is_manually_set: true }
        : { is_manually_set: false }),
    }));
    const occupied = slotStatuses.length
      ? slotStatuses.filter((slot) => slot.status === 'occupied').length
      : telemetry.occupied;
    const total = telemetry.total;

    return {
      ...telemetry,
      occupied,
      vacant: Math.max(0, total - occupied),
      occupancy_rate: total > 0 ? Math.round((occupied / total) * 1000) / 10 : 0,
      slot_statuses: slotStatuses,
      top_view_slots: topViewSlots,
    };
  }, [telemetry, manualStatuses]);

  // Close WS on unmount
  useEffect(() => {
    return () => {
      if (connectionTimeoutRef.current !== null) {
        window.clearTimeout(connectionTimeoutRef.current);
      }
      if (loadingOverlayDelayRef.current !== null) {
        window.clearTimeout(loadingOverlayDelayRef.current);
      }
      if (loadingOverlayHideRef.current !== null) {
        window.clearTimeout(loadingOverlayHideRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, []);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Navigation Header */}
      <Header
        currentStep={currentStep}
        setStep={(step) => {
          if (step === 2 && !isStreaming) {
            connectWebSocket();
          }
          if (step === 1 && wsRef.current) {
            wsRef.current.close();
            wsRef.current = null;
            setIsStreaming(false);
          }
          setCurrentStep(step);
        }}
        isStreaming={isStreaming}
        onReset={handleReset}
        canNavigateToLive={Boolean(uploadData && slots.length > 0)}
      />

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* Error Alert */}
        {errorBanner && (
          <div className="mb-6 p-4 rounded-2xl bg-rose-950/60 border border-rose-500/40 text-rose-300 text-sm flex items-center justify-between">
            <span>{errorBanner}</span>
            <button
              onClick={() => setErrorBanner(null)}
              className="text-xs text-rose-400 hover:text-white px-2 py-1 rounded bg-rose-900/50"
            >
              Dismiss
            </button>
          </div>
        )}
        {noticeBanner && (
          <div className="mb-6 p-4 rounded-2xl bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 text-sm">
            {noticeBanner}
          </div>
        )}

        {/* STEP 1: Upload & Calibrate */}
        {currentStep === 1 && (
          <div>
            <div className="mb-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-bold text-white tracking-tight">
                  Step 1: Calibration & Slot Mapping
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Click 4 boundary corners for homography & 4 points per slot. Or load the sample preset.
                </p>
              </div>

              {uploadData && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => loadSamplePreset(true)}
                    className="px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-emerald-500/30 text-emerald-300 text-xs font-medium transition flex items-center gap-1.5"
                  >
                    Load Sample Preset
                  </button>

                  <button
                    onClick={startDetection}
                    disabled={slots.length === 0}
                    className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white text-xs font-semibold shadow-lg shadow-emerald-900/40 transition disabled:opacity-40"
                  >
                    Start Live Detection →
                  </button>
                </div>
              )}
            </div>

            <CalibrateCanvas
              uploadData={uploadData}
              lotCorners={lotCorners}
              setLotCorners={setLotCorners}
              slots={slots}
              setSlots={setSlots}
              onUploadFile={handleUploadFile}
              onLoadPreset={() => loadSamplePreset(true)}
              onAutoDetect={handleAutoDetectSlots}
              onGenerateGrid={handleGenerateGrid}
              onStartDetection={startDetection}
              isLoading={isLoading}
            />
          </div>
        )}

        {/* STEP 2: Live Split-Screen Dashboard */}
        {currentStep === 2 && (
          <div>
            {/* Top KPI Cards */}
            <KPICards telemetry={displayedTelemetry} fps={liveFps} />

            {/* Split Screen Grid: Left Camera Feed + Right 2D Top-View Map */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
              {/* Left Panel: Camera Stream */}
              <div className="h-full min-h-[500px]">
                <VideoPlayer
                  currentFrame={currentFrame}
                  isStreaming={isStreaming}
                  videoUrl={uploadData ? `/api/video/${encodeURIComponent(uploadData.video_id)}` : null}
                  slots={slots}
                  sourceDimensions={{
                    width: uploadData?.width ?? 0,
                    height: uploadData?.height ?? 0,
                  }}
                  telemetry={displayedTelemetry}
                  videoFps={uploadData?.fps ?? 0}
                  initialTime={playbackTime}
                  onPlaybackTimeChange={(time) => {
                    playbackTimeRef.current = time;
                    setPlaybackTime(time);
                  }}
                  onTogglePlay={toggleStreaming}
                  onRestart={restartStream}
                  onBackToCalibrate={() => {
                    wsRef.current?.close();
                    wsRef.current = null;
                    setIsStreaming(false);
                    setCurrentStep(1);
                  }}
                  fps={liveFps}
                />
              </div>

              {/* Right Panel: 2D Top-View Road Map */}
              <div className="h-full min-h-[500px]">
                <TopViewMap
                  telemetry={displayedTelemetry}
                  sourceDimensions={{
                    width: uploadData?.width ?? 960,
                    height: uploadData?.height ?? 540,
                  }}
                  manualStatuses={manualStatuses}
                  onManualStatusChange={handleManualStatusChange}
                  onClearManualStatuses={() => setManualStatuses({})}
                />
              </div>
            </div>

            {/* Bottom Real-time Slot Telemetry Table */}
            <SlotTable slotStatuses={displayedTelemetry?.slot_statuses || []} />
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-900 py-4 text-center text-xs text-slate-500">
        ParkVision • AI-Powered Smart Parking • Ultralytics YOLO11n & Shapely IoU Polygon Telemetry
      </footer>

      {showLoadingOverlay && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/85 px-4 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-labelledby="loading-title"
          aria-describedby="loading-description"
        >
          <div className="w-full max-w-md rounded-3xl border border-slate-700 bg-slate-900 p-7 shadow-2xl shadow-black/50">
            <div className="mb-5 flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/10">
                <Loader2 className="h-5 w-5 animate-spin text-emerald-400" />
              </div>
              <div>
                <h2 id="loading-title" className="text-base font-semibold text-white">
                  {loadingMessage}
                </h2>
                <p id="loading-description" className="mt-1 text-xs text-slate-400">
                  Please wait while ParkVision finishes this step.
                </p>
              </div>
            </div>

            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="text-slate-400">
                {isProgressEstimated ? 'Estimated progress' : 'Upload progress'}
              </span>
              <span className="font-mono font-semibold text-emerald-300">
                {Math.round(loadingProgress)}%
              </span>
            </div>
            <div
              className="h-2.5 overflow-hidden rounded-full bg-slate-800"
              role="progressbar"
              aria-label={isProgressEstimated ? 'Estimated progress' : 'Upload progress'}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(loadingProgress)}
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-400 transition-[width] duration-300 ease-out"
                style={{ width: `${loadingProgress}%` }}
              />
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
              {isProgressEstimated
                ? 'The percentage is an estimate while the server processes this request.'
                : 'Upload progress tracks bytes sent. Video processing may continue after upload completes.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
