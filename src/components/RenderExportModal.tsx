import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Download, Film, HardDrive, RotateCcw, X } from 'lucide-react';
import { DspAnalysisResult, analyzeAudioSamples, sampleDspAtTime } from '../engine/dsp';
import {
  DriveFileItem,
  findDriveFileByExactName,
  uploadBlobToDrive,
} from '../engine/googleDrive';
import { GoogleSignInButton } from './GoogleSignInButton';
import { isWebCodecsAvailable, exportVideoWithWebCodecs } from '../engine/mp4Encoder';
import {
  ASPECT_RATIOS,
  AspectRatioKey,
  ColorThemeKey,
  FitMode,
  FpsOption,
  MediaInputType,
  VideoLoopMode,
  WaveformColorMix,
  WaveformLayoutConfig,
  WaveformStyle,
  formatTime,
  resolveAudioTrimRange,
} from '../engine/presets';
import {
  RenderSurface,
  createRenderSurface,
  disposeRenderSurface,
  renderStudioFrame,
  updateRenderSurfaceBase,
} from '../engine/renderer';
import {
  LoopBlobFrameSampler,
  createLoopBlobFrameSampler,
  extractVideoLoopFrames,
  loadVideoElementFromUrl,
  mapTimelineToVideoTime,
  seekVideoToTime,
} from '../engine/videoLoop';
import {
  findSupportedRecordingFormat,
  RecordingFormat,
  resolveRecordingFormat,
} from '../engine/recordingFormat';

export interface RenderExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  mediaType?: MediaInputType;
  imageEl: HTMLImageElement | null;
  videoSrc?: string | null;
  videoDuration?: number;
  videoLoopMode?: VideoLoopMode;
  videoSpeed?: number;
  startTime?: number;
  renderDuration?: number;
  songDuration?: number;
  showWaveform?: boolean;
  audioSamples: Float32Array | null;
  audioBuffer: AudioBuffer | null;
  audioSampleRate: number;
  cachedDsp: DspAnalysisResult | null;
  ratio: AspectRatioKey;
  fitMode: FitMode;
  style: WaveformStyle;
  theme: ColorThemeKey;
  colorMix: WaveformColorMix;
  bassIntensity: number;
  fps: FpsOption;
  waveformLayout: WaveformLayoutConfig;
  driveNeedsAuth?: boolean;
  driveAccessToken?: string | null;
  driveIsSigningIn?: boolean;
  onDriveSignIn?: () => Promise<void>;
  onDriveRequireReauth?: () => void;
}

type RenderStatus = 'idle' | 'rendering' | 'done' | 'error';

function getBrowserRecordingFormat(): RecordingFormat | null {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return null;
  }
  return findSupportedRecordingFormat((mimeType) => MediaRecorder.isTypeSupported(mimeType));
}

function getAudioContextConstructor(): typeof AudioContext | null {
  const browserWindow = window as Window & { webkitAudioContext?: typeof AudioContext };
  return window.AudioContext || browserWindow.webkitAudioContext || null;
}

export const RenderExportModal: React.FC<RenderExportModalProps> = ({
  isOpen,
  onClose,
  mediaType = 'image',
  imageEl,
  videoSrc = null,
  videoDuration = 10,
  videoLoopMode = 'repeat',
  videoSpeed = 1.0,
  startTime = 0,
  renderDuration,
  songDuration,
  showWaveform = true,
  audioSamples,
  audioBuffer,
  audioSampleRate,
  cachedDsp,
  ratio,
  fitMode,
  style,
  theme,
  colorMix,
  bassIntensity,
  fps,
  waveformLayout,
  driveNeedsAuth = true,
  driveAccessToken = null,
  driveIsSigningIn = false,
  onDriveSignIn,
  onDriveRequireReauth,
}) => {
  const [resolutionScale, setResolutionScale] = useState<'1080p' | '720p'>('1080p');
  const [status, setStatus] = useState<RenderStatus>('idle');
  const [progressPct, setProgressPct] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoFormat, setVideoFormat] = useState<RecordingFormat | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSavingToDrive, setIsSavingToDrive] = useState(false);
  const [driveSavedName, setDriveSavedName] = useState<string | null>(null);
  const [driveSaveError, setDriveSaveError] = useState<string | null>(null);
  const [overwriteCandidate, setOverwriteCandidate] = useState<{
    existing: DriveFileItem;
    fileName: string;
  } | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const renderedBlobRef = useRef<Blob | null>(null);
  const videoUrlRef = useRef<string | null>(null);

  const webCodecsAvailable = isWebCodecsAvailable();
  const supportedFallbackFormat = getBrowserRecordingFormat();
  const captureStreamSupported =
    typeof HTMLCanvasElement !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype;
  const canExport = webCodecsAvailable || (Boolean(supportedFallbackFormat) && captureStreamSupported);

  const fullSongSec = useMemo(() => {
    if (songDuration && songDuration > 0) return songDuration;
    if (cachedDsp?.durationSec && cachedDsp.durationSec > 0) return cachedDsp.durationSec;
    if (audioBuffer?.duration && audioBuffer.duration > 0) return audioBuffer.duration;
    if (audioSamples && audioSampleRate > 0) return audioSamples.length / audioSampleRate;
    return 16;
  }, [songDuration, cachedDsp?.durationSec, audioBuffer?.duration, audioSamples, audioSampleRate]);

  const trimInfo = useMemo(
    () => resolveAudioTrimRange(fullSongSec, startTime, renderDuration ?? null),
    [fullSongSec, startTime, renderDuration]
  );
  const clampedStartTime = trimInfo.startTime;
  const actualSongSec = trimInfo.maxAvailableDuration;

  const [selectedDuration, setSelectedDuration] = useState<number>(() => {
    return trimInfo.effectiveDuration;
  });

  useEffect(() => {
    if (isOpen) {
      setSelectedDuration(trimInfo.effectiveDuration);
    }
  }, [isOpen, trimInfo.effectiveDuration]);

  // Revoke any retained Object URL and drop blob references on unmount
  useEffect(() => {
    return () => {
      if (videoUrlRef.current) {
        URL.revokeObjectURL(videoUrlRef.current);
        videoUrlRef.current = null;
      }
      renderedBlobRef.current = null;
    };
  }, []);

  if (!isOpen) return null;

  const baseSpec = ASPECT_RATIOS[ratio];
  const scale = resolutionScale === '1080p' ? 1 : 2 / 3;
  const outW = Math.floor((baseSpec.width * scale) / 2) * 2;
  const outH = Math.floor((baseSpec.height * scale) / 2) * 2;

  const resetRenderState = (errorText: string | null = null) => {
    if (videoUrlRef.current) {
      URL.revokeObjectURL(videoUrlRef.current);
      videoUrlRef.current = null;
    }
    setVideoUrl(null);
    renderedBlobRef.current = null;
    setVideoFormat(null);
    setProgressPct(0);
    setStatusText('');
    setDriveSavedName(null);
    setDriveSaveError(null);
    setOverwriteCandidate(null);
    if (errorText) {
      setStatus('error');
      setErrorMsg(errorText);
    } else {
      setStatus('idle');
      setErrorMsg(null);
    }
  };

  const handleCancelRender = () => {
    abortControllerRef.current?.abort();
  };

  const handleClose = () => {
    if (status === 'rendering' || isSavingToDrive) return;
    resetRenderState();
    onClose();
  };

  const getOutputFileName = (ext: string) =>
    `miximage_${ratio.replace(':', 'x')}_${showWaveform ? style : 'no_wave'}_${fps}fps.${ext}`;

  const handleSaveToDrive = async (mode: 'check' | 'new' | 'overwrite' = 'check') => {
    const blob = renderedBlobRef.current;
    if (!blob || !videoFormat) return;
    if (!driveAccessToken) {
      onDriveRequireReauth?.();
      return;
    }

    const baseName = getOutputFileName(videoFormat.extension);
    setIsSavingToDrive(true);
    setDriveSaveError(null);

    try {
      if (mode === 'check') {
        const existing = await findDriveFileByExactName(baseName, driveAccessToken);
        if (existing) {
          setOverwriteCandidate({ existing, fileName: baseName });
          setIsSavingToDrive(false);
          return;
        }
      }

      const finalName =
        mode === 'new'
          ? `miximage_${ratio.replace(':', 'x')}_${Date.now()}.${videoFormat.extension}`
          : baseName;

      const uploaded = await uploadBlobToDrive({
        blob,
        fileName: finalName,
        mimeType: videoFormat.mimeType || blob.type,
        overwriteFileId: mode === 'overwrite' ? overwriteCandidate?.existing.id : undefined,
        accessToken: driveAccessToken,
      });

      setOverwriteCandidate(null);
      setDriveSavedName(uploaded.name);
    } catch (err) {
      if (err instanceof Error && err.message === 'AUTH_REQUIRED') {
        setOverwriteCandidate(null);
        onDriveRequireReauth?.();
      } else {
        setDriveSaveError(
          err instanceof Error ? err.message : 'ไม่สามารถบันทึกลง Google Drive ได้'
        );
      }
    } finally {
      setIsSavingToDrive(false);
    }
  };

  const renderWithMediaRecorderFallback = async (
    renderCanvas: HTMLCanvasElement,
    drawFrameAt: (sec: number) => void | Promise<void>,
    durationSec: number,
    signal: AbortSignal
  ): Promise<{ blob: Blob; format: RecordingFormat }> => {
    if (!supportedFallbackFormat || !captureStreamSupported) {
      throw new Error('เบราว์เซอร์นี้ไม่รองรับการบันทึกวิดีโอทั้ง WebCodecs และ MediaRecorder');
    }
    const AudioContextConstructor = getAudioContextConstructor();
    if (!AudioContextConstructor) {
      throw new Error('เบราว์เซอร์นี้ไม่รองรับ Web Audio API สำหรับรวมเพลงลงในวิดีโอ');
    }

    // Mount canvas inside hidden DOM container so Chrome does not throttle captureStream
    const domMount = document.createElement('div');
    domMount.setAttribute('aria-hidden', 'true');
    Object.assign(domMount.style, {
      position: 'fixed',
      top: '-9999px',
      left: '-9999px',
      width: '2px',
      height: '2px',
      opacity: '0.001',
      pointerEvents: 'none',
      overflow: 'hidden',
    });
    domMount.appendChild(renderCanvas);
    document.body.appendChild(domMount);

    let audioContext: AudioContext | null = null;
    let source: AudioBufferSourceNode | null = null;
    let recordingStream: MediaStream | null = null;
    let frameTimerId: number | null = null;

    try {
      await drawFrameAt(0);
      const canvasStream = renderCanvas.captureStream(fps);
      audioContext = new AudioContextConstructor();
      await audioContext.resume();

      const exportAudioBuffer =
        audioBuffer ??
        audioContext.createBuffer(1, audioSamples!.length, audioSampleRate);
      if (!audioBuffer) exportAudioBuffer.getChannelData(0).set(audioSamples!);

      const audioDestination = audioContext.createMediaStreamDestination();
      source = audioContext.createBufferSource();
      source.buffer = exportAudioBuffer;
      source.loop = exportAudioBuffer.duration - clampedStartTime < durationSec;
      source.connect(audioDestination);

      recordingStream = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...audioDestination.stream.getAudioTracks(),
      ]);

      const fallbackVideoBitrate =
        resolutionScale === '1080p'
          ? (fps >= 60 ? 12_000_000 : 8_000_000)
          : (fps >= 60 ? 7_500_000 : 5_000_000);
      const recorder = new MediaRecorder(recordingStream, {
        mimeType: supportedFallbackFormat.mimeType,
        videoBitsPerSecond: fallbackVideoBitrate,
        audioBitsPerSecond: 256_000,
      });

      const chunks: Blob[] = [];
      let recorderError: Error | null = null;
      const frameIntervalMs = Math.max(10, Math.floor(1000 / fps));

      const stopAll = () => {
        if (frameTimerId !== null) {
          clearInterval(frameTimerId);
          frameTimerId = null;
        }
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      };

      const onAbort = () => {
        recorderError = new Error('RENDER_ABORTED');
        stopAll();
      };
      signal.addEventListener('abort', onAbort);

      try {
        const recordedBlob = await new Promise<Blob>((resolve, reject) => {
          recorder.ondataavailable = (event: BlobEvent) => {
            if (event.data.size > 0) chunks.push(event.data);
          };
          recorder.onerror = () => {
            recorderError = new Error('MediaRecorder เกิดข้อผิดพลาดระหว่างบันทึกวิดีโอ');
            stopAll();
          };
          recorder.onstop = () => {
            if (frameTimerId !== null) {
              clearInterval(frameTimerId);
              frameTimerId = null;
            }
            if (recorderError) {
              reject(recorderError);
              return;
            }
            const actualFormat = resolveRecordingFormat(
              recorder.mimeType,
              supportedFallbackFormat
            );
            if (!actualFormat) {
              reject(new Error('เบราว์เซอร์รายงานชนิดไฟล์วิดีโอที่ไม่รู้จัก'));
              return;
            }
            const blob = new Blob(chunks, {
              type: actualFormat.mimeType || supportedFallbackFormat.mimeType,
            });
            if (blob.size === 0) {
              reject(new Error('เบราว์เซอร์ไม่ได้สร้างข้อมูลวิดีโอ'));
              return;
            }
            resolve(blob);
          };

          recorder.onstart = () => {
            const startedAtPerf = performance.now();
            const startedAtCtx = audioContext!.currentTime;
            source!.start(startedAtCtx, clampedStartTime, durationSec);
            setStatusText(
              `กำลังบันทึก Real-Time Fallback ${outW}×${outH} px (${formatTime(durationSec)})...`
            );

            frameTimerId = window.setInterval(() => {
              if (recorder.state === 'inactive') return;
              const wallElapsed = (performance.now() - startedAtPerf) / 1000;
              const audioElapsed = audioContext!.currentTime - startedAtCtx;
              const elapsed =
                audioContext!.state === 'running' && Math.abs(audioElapsed - wallElapsed) < 0.8
                  ? Math.max(0, audioElapsed)
                  : wallElapsed;

              drawFrameAt(Math.min(elapsed, durationSec));
              setProgressPct(Math.min(99, Math.floor((elapsed / durationSec) * 100)));

              if (elapsed >= durationSec) {
                drawFrameAt(durationSec);
                stopAll();
              }
            }, frameIntervalMs);
          };

          recorder.start(1000);
        });

        const actualFormat =
          resolveRecordingFormat(recorder.mimeType, supportedFallbackFormat) ??
          supportedFallbackFormat;
        return { blob: recordedBlob, format: actualFormat };
      } finally {
        chunks.length = 0;
        signal.removeEventListener('abort', onAbort);
      }
    } finally {
      if (frameTimerId !== null) clearInterval(frameTimerId);
      if (source) {
        source.onended = null;
        try {
          source.stop();
        } catch {
          // ignore
        }
      }
      if (audioContext && audioContext.state !== 'closed') {
        audioContext.close().catch(() => {});
      }
      if (recordingStream) {
        recordingStream.getTracks().forEach((track) => track.stop());
      }
      domMount.remove();
    }
  };

  const handleStartRender = async () => {
    const hasVisualMedia = mediaType === 'video' ? Boolean(videoSrc) : Boolean(imageEl);
    if (!hasVisualMedia || !audioSamples) {
      setErrorMsg('กรุณาเลือกรูปภาพหรือวิดีโอ และไฟล์เสียงก่อนเริ่มเรนเดอร์');
      setStatus('error');
      return;
    }

    const durationSec = selectedDuration > 0 ? selectedDuration : actualSongSec;
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      setErrorMsg('ไฟล์เสียงไม่มีความยาวที่ใช้เรนเดอร์ได้');
      setStatus('error');
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    let loopSampler: LoopBlobFrameSampler | null = null;
    let exportVideoEl: HTMLVideoElement | null = null;
    let extractedBlobs: Blob[] | null = null;
    let surface: RenderSurface | null = null;
    let renderCanvas: HTMLCanvasElement | null = null;

    try {
      resetRenderState();
      setStatus('rendering');
      setProgressPct(0);
      setStatusText('กำลังเตรียมข้อมูลคลื่นความถี่เบสและตัวเข้ารหัส MP4...');

      const dsp: DspAnalysisResult =
        cachedDsp && cachedDsp.fps === fps
          ? cachedDsp
          : analyzeAudioSamples(audioSamples, audioSampleRate, fps, 64);

      if (dsp.totalFrames <= 0) {
        throw new Error('ไฟล์เสียงไม่มีความยาวที่ใช้เรนเดอร์ได้');
      }

      let activeVideoDur = Math.max(0.1, videoDuration);

      if (mediaType === 'video' && videoSrc) {
        const blank = document.createElement('canvas');
        blank.width = outW;
        blank.height = outH;
        surface = createRenderSurface(blank, outW, outH, fitMode);
        blank.width = 0;
        blank.height = 0;

        if (activeVideoDur <= 30) {
          setStatusText('กำลังเตรียมเฟรมวิดีโอลูปบนเครื่อง (0%)...');
          const maxNeededVideoDur = Math.min(activeVideoDur, durationSec * videoSpeed + 0.05);
          const loopMaxDim =
            fitMode === 'center'
              ? Math.ceil(Math.max(outW * 0.68, outH * 0.6))
              : Math.max(outW, outH);
          const cache = await extractVideoLoopFrames({
            videoUrl: videoSrc,
            fps,
            maxDim: loopMaxDim,
            maxDurationSec: maxNeededVideoDur,
            quality: 0.86,
            signal: controller.signal,
            onProgress: (pct) => {
              setProgressPct(Math.round(pct * 0.15));
              setStatusText(`กำลังเตรียมเฟรมวิดีโอลูปบนเครื่อง (${pct}%)...`);
            },
          });
          activeVideoDur = cache.duration;
          extractedBlobs = cache.blobs;
          loopSampler = createLoopBlobFrameSampler(cache);
        } else {
          setStatusText('กำลังโหลดวิดีโอต้นฉบับสำหรับเรนเดอร์ทีละเฟรม...');
          const loaded = await loadVideoElementFromUrl(videoSrc);
          exportVideoEl = loaded.video;
          activeVideoDur = loaded.duration;
        }
      } else {
        surface = createRenderSurface(imageEl!, outW, outH, fitMode);
      }

      const activeSurface = surface;
      renderCanvas = document.createElement('canvas');
      renderCanvas.width = outW;
      renderCanvas.height = outH;
      const renderCtx = renderCanvas.getContext('2d', { alpha: false });
      if (!renderCtx) throw new Error('สร้าง Canvas สำหรับเรนเดอร์ไม่สำเร็จ');

      const specCol = new Float32Array(64);
      let lastRenderedVideoIdx = -1;
      const drawFrameAt = async (sec: number) => {
        if (mediaType === 'video') {
          const { videoTime } = mapTimelineToVideoTime(
            sec,
            activeVideoDur,
            videoLoopMode,
            videoSpeed
          );
          if (loopSampler) {
            const { idx, bitmap } = await loopSampler.getFrameAtVideoTime(videoTime);
            if (idx !== lastRenderedVideoIdx) {
              lastRenderedVideoIdx = idx;
              updateRenderSurfaceBase(activeSurface, bitmap, bitmap.width, bitmap.height, fitMode, true);
            }
          } else if (exportVideoEl) {
            await seekVideoToTime(exportVideoEl, videoTime, 2000, controller.signal);
            updateRenderSurfaceBase(
              activeSurface,
              exportVideoEl,
              exportVideoEl.videoWidth || outW,
              exportVideoEl.videoHeight || outH,
              fitMode,
              true
            );
          }
        }

        const songPos = clampedStartTime + sec;
        const audioSec =
          songPos <= dsp.durationSec ? songPos : songPos % (dsp.durationSec || 16);
        const { bassVal, onsetFlux, exactFrame } = sampleDspAtTime(dsp, audioSec, specCol);
        renderStudioFrame(
          renderCtx,
          activeSurface,
          specCol,
          bassVal,
          style,
          theme,
          bassIntensity,
          exactFrame,
          waveformLayout,
          onsetFlux,
          colorMix,
          showWaveform
        );
      };

      const videoBitrate =
        resolutionScale === '1080p'
          ? (fps >= 60 ? 12_000_000 : 8_000_000)
          : (fps >= 60 ? 7_500_000 : 5_000_000);
      let outputBlob: Blob;
      let outputFormat: RecordingFormat;

      const progressOffset = loopSampler ? 15 : 0;
      const progressScale = (100 - progressOffset) / 100;

      try {
        outputBlob = await exportVideoWithWebCodecs({
          width: outW,
          height: outH,
          fps,
          videoBitrate,
          startTimeSec: clampedStartTime,
          durationSec,
          audioSamples,
          audioBuffer,
          audioSampleRate,
          renderCanvas,
          drawFrameAt,
          signal: controller.signal,
          onProgress: (pct, curFrame, totFrames) => {
            setProgressPct(Math.min(100, Math.round(progressOffset + pct * progressScale)));
            setStatusText(
              `กำลังเรนเดอร์ .MP4 เฟรมที่ ${curFrame.toLocaleString()} / ${totFrames.toLocaleString()} (${formatTime(durationSec)})`
            );
          },
        });
        outputFormat = {
          mimeType: 'video/mp4',
          extension: 'mp4',
          label: 'MP4',
        };
      } catch (err) {
        if (err instanceof Error && err.message === 'RENDER_ABORTED') {
          throw err;
        }
        // Only fallback to MediaRecorder if WebCodecs is unsupported
        if (err instanceof Error && err.message === 'WEBCODECS_UNSUPPORTED') {
          const fallbackRes = await renderWithMediaRecorderFallback(
            renderCanvas,
            drawFrameAt,
            durationSec,
            controller.signal
          );
          outputBlob = fallbackRes.blob;
          outputFormat = fallbackRes.format;
        } else {
          throw err;
        }
      }

      const url = URL.createObjectURL(outputBlob);
      videoUrlRef.current = url;
      renderedBlobRef.current = outputBlob;
      setVideoUrl(url);
      setVideoFormat(outputFormat);
      setProgressPct(100);
      setStatus('done');
      setStatusText(
        `เรนเดอร์วิดีโอ .${outputFormat.extension.toUpperCase()} ความยาว ${formatTime(durationSec)} เสร็จสมบูรณ์!`
      );
    } catch (err) {
      if (err instanceof Error && err.message === 'RENDER_ABORTED') {
        resetRenderState();
      } else {
        resetRenderState(
          err instanceof Error ? err.message : 'เกิดข้อผิดพลาดระหว่างเรนเดอร์'
        );
      }
    } finally {
      disposeRenderSurface(surface);
      surface = null;
      if (renderCanvas) {
        renderCanvas.width = 0;
        renderCanvas.height = 0;
        renderCanvas = null;
      }
      loopSampler?.dispose();
      loopSampler = null;
      if (extractedBlobs) {
        extractedBlobs.length = 0;
        extractedBlobs = null;
      }
      if (exportVideoEl) {
        exportVideoEl.pause();
        exportVideoEl.removeAttribute('src');
        exportVideoEl.load();
        exportVideoEl = null;
      }
      abortControllerRef.current = null;
    }
  };

  const isBusy = status === 'rendering';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/55 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div className="metal-panel-3d rounded-[28px] max-w-lg w-full overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-500/35">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl metal-well-3d flex items-center justify-center text-engraved">
              <Film className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 id="export-modal-title" className="text-sm font-bold text-engraved">
                ส่งออกวิดีโอ {webCodecsAvailable ? '.MP4 (Offline Fast Render)' : supportedFallbackFormat ? `.${supportedFallbackFormat.extension.toUpperCase()}` : ''}
              </h2>
              <p className="text-[11px] text-engraved-sub font-medium">
                เรนเดอร์คลื่นเสียงเพลง ({formatTime(selectedDuration)})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isBusy}
            aria-label="ปิดหน้าต่างส่งออกวิดีโอ"
            className="p-2 rounded-xl metal-btn-3d disabled:opacity-40 transition-all"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 flex flex-col gap-4 overflow-y-auto">
          <div
            className={`p-3 rounded-xl text-xs leading-relaxed font-medium ${
              !canExport
                ? 'bg-amber-200/75 border border-amber-700/45 text-amber-950'
                : 'metal-well-3d text-engraved'
            }`}
          >
            {!canExport
              ? 'เบราว์เซอร์นี้ไม่รองรับการสร้างไฟล์วิดีโอในหน้าเว็บ'
              : webCodecsAvailable
                ? '⚡ ประมวลผลบนเครื่อง 100% ด้วย WebCodecs H.264/MP4 เรนเดอร์ทีละเฟรมตรงเวลา (ไม่ใช้วิธีอัดหน้าจอ) และยึดความยาวตามไฟล์เพลง'
                : 'เบราว์เซอร์นี้ใช้โหมดสร้างวิดีโอในเครื่องโดยตรง (แนะนำใช้ Chrome/Edge เพื่อใช้ WebCodecs แบบเรนเดอร์ออฟไลน์)'}
          </div>

          {(status === 'idle' || status === 'error') && (
            <div className="flex flex-col gap-3">
              {/* Duration selection section */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-engraved">
                    ความยาววิดีโอที่จะเรนเดอร์:
                  </span>
                  <span className="font-mono text-engraved font-bold text-xs tabular-nums">
                    {formatTime(selectedDuration)} ({selectedDuration.toFixed(1)} วินาที)
                  </span>
                </div>

                {/* Preset Chips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedDuration(actualSongSec)}
                    className={`px-2.5 py-1 rounded-xl text-xs font-semibold transition-all ${
                      Math.abs(selectedDuration - actualSongSec) < 0.2
                        ? 'metal-btn-active'
                        : 'metal-btn-3d'
                    }`}
                  >
                    🎵 เต็มเพลง ({formatTime(actualSongSec)})
                  </button>

                  {actualSongSec >= 15 && (
                    <button
                      type="button"
                      onClick={() => setSelectedDuration(15)}
                      className={`px-2.5 py-1 rounded-xl text-xs font-semibold transition-all ${
                        Math.abs(selectedDuration - 15) < 0.2
                          ? 'metal-btn-active'
                          : 'metal-btn-3d'
                      }`}
                    >
                      15 วิ
                    </button>
                  )}

                  {actualSongSec >= 30 && (
                    <button
                      type="button"
                      onClick={() => setSelectedDuration(30)}
                      className={`px-2.5 py-1 rounded-xl text-xs font-semibold transition-all ${
                        Math.abs(selectedDuration - 30) < 0.2
                          ? 'metal-btn-active'
                          : 'metal-btn-3d'
                      }`}
                    >
                      30 วิ
                    </button>
                  )}

                  {actualSongSec >= 60 && (
                    <button
                      type="button"
                      onClick={() => setSelectedDuration(60)}
                      className={`px-2.5 py-1 rounded-xl text-xs font-semibold transition-all ${
                        Math.abs(selectedDuration - 60) < 0.2
                          ? 'metal-btn-active'
                          : 'metal-btn-3d'
                      }`}
                    >
                      60 วิ (1 นาที)
                    </button>
                  )}
                </div>

                {/* Duration Slider & Number */}
                <div className="flex items-center gap-2.5">
                  <input
                    type="range"
                    aria-label="ปรับความยาวคลิปที่จะส่งออก"
                    min={1}
                    max={Math.max(1, actualSongSec)}
                    step={0.5}
                    value={selectedDuration}
                    onChange={(e) => setSelectedDuration(parseFloat(e.target.value))}
                    className="flex-1 h-1.5 bg-slate-500/45 rounded-lg appearance-none cursor-pointer accent-slate-900"
                  />
                  <input
                    type="number"
                    aria-label="ความยาวเป็นวินาที"
                    min={1}
                    max={Math.max(1, Number(actualSongSec.toFixed(1)))}
                    step={0.5}
                    value={Number(selectedDuration.toFixed(1))}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      if (Number.isFinite(v)) {
                        setSelectedDuration(Math.max(1, Math.min(v, actualSongSec)));
                      }
                    }}
                    className="w-16 px-1.5 py-0.5 rounded-lg metal-well-3d text-right font-mono font-bold text-engraved text-xs focus:outline-none focus:border-slate-900"
                  />
                </div>
              </div>

              {/* Resolution selection */}
              <div className="flex flex-col gap-2 pt-2 border-t border-slate-500/35">
                <span className="text-xs font-bold text-engraved">
                  เลือกความละเอียดในการส่งออก
                </span>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setResolutionScale('1080p')}
                    aria-pressed={resolutionScale === '1080p'}
                    className={`px-3 py-2.5 rounded-2xl text-left transition-all ${
                      resolutionScale === '1080p' ? 'metal-btn-active' : 'metal-btn-3d'
                    }`}
                  >
                    <div className="text-xs font-bold">1080p Full HD (ต้นฉบับ)</div>
                    <div
                      className={`text-[11px] font-mono mt-0.5 ${
                        resolutionScale === '1080p' ? 'text-slate-300' : 'text-engraved-sub'
                      }`}
                    >
                      {baseSpec.width} × {baseSpec.height} px
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setResolutionScale('720p')}
                    aria-pressed={resolutionScale === '720p'}
                    className={`px-3 py-2.5 rounded-2xl text-left transition-all ${
                      resolutionScale === '720p' ? 'metal-btn-active' : 'metal-btn-3d'
                    }`}
                  >
                    <div className="text-xs font-bold">720p Fast Render</div>
                    <div
                      className={`text-[11px] font-mono mt-0.5 ${
                        resolutionScale === '720p' ? 'text-slate-300' : 'text-engraved-sub'
                      }`}
                    >
                      เรนเดอร์เร็วขึ้น 2 เท่า
                    </div>
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="metal-well-3d rounded-2xl p-3.5 text-xs text-engraved font-medium flex flex-wrap gap-x-4 gap-y-1.5 font-mono tabular-nums">
            <span>
              สื่อ:{' '}
              {mediaType === 'video'
                ? `วิดีโอลูป (${videoLoopMode === 'pingpong' ? 'ไป-กลับ' : 'วนซ้ำ'} ${videoSpeed.toFixed(2).replace(/\.00$/, '')}x)`
                : 'ภาพนิ่ง'}
            </span>
            <span>อัตราส่วน: {ratio}</span>
            <span>จัดวาง: {fitMode}</span>
            <span>ขนาด: {outW}×{outH} px</span>
            <span>FPS: {fps}</span>
            <span>คลื่น: {showWaveform ? style : 'ไม่ใส่ (ปิด)'}</span>
            <span>เริ่ม: {formatTime(clampedStartTime)}</span>
            <span>ความยาว: {formatTime(selectedDuration)}</span>
            <span>เบส: {bassIntensity > 0 ? `${bassIntensity.toFixed(1)}x` : 'ไม่ใส่ (ปิดสั่น)'}</span>
          </div>

          {(isBusy || status === 'done') && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="text-engraved font-semibold truncate">{statusText}</span>
                <span className="font-mono tabular-nums font-bold text-engraved shrink-0">
                  {progressPct}%
                </span>
              </div>
              <div className="w-full h-2.5 metal-well-3d rounded-full overflow-hidden p-[1px]">
                <div
                  className="h-full bg-slate-900 rounded-full transition-all duration-150"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {status === 'done' && videoUrl && videoFormat && (
            <div className="flex flex-col gap-3">
              <video
                src={videoUrl}
                controls
                className="w-full max-h-[260px] rounded-2xl border-2 border-[#232934] bg-black shadow-lg"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <a
                  href={videoUrl}
                  download={getOutputFileName(videoFormat.extension)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl metal-btn-active text-sm font-semibold transition-all"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>ดาวน์โหลดไฟล์ .{videoFormat.extension.toUpperCase()}</span>
                </a>

                {driveNeedsAuth ? (
                  <div className="flex items-center justify-center">
                    <GoogleSignInButton
                      onClick={() => onDriveSignIn?.()}
                      disabled={driveIsSigningIn}
                      label={driveIsSigningIn ? 'กำลังเชื่อมต่อ...' : 'Sign in with Google'}
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isSavingToDrive}
                    onClick={() => handleSaveToDrive('check')}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl metal-btn-3d text-sm font-semibold transition-all disabled:opacity-50"
                  >
                    {driveSavedName ? (
                      <>
                        <Check className="w-4 h-4 text-emerald-800" aria-hidden="true" />
                        <span>บันทึกซ้ำลง Drive</span>
                      </>
                    ) : (
                      <>
                        <HardDrive className="w-4 h-4" aria-hidden="true" />
                        <span>
                          {isSavingToDrive ? 'กำลังอัปโหลด...' : 'บันทึกลง Google Drive'}
                        </span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {driveSavedName && (
                <p className="text-xs font-semibold text-engraved metal-well-3d rounded-xl px-3 py-2 text-center">
                  ✓ บันทึกไฟล์ "{driveSavedName}" ลงใน Google Drive เรียบร้อยแล้ว
                </p>
              )}

              {driveSaveError && (
                <p
                  role="alert"
                  className="text-xs font-medium text-rose-900 bg-rose-200/70 border border-rose-500/60 rounded-xl p-2.5"
                >
                  {driveSaveError}
                </p>
              )}

              {overwriteCandidate && (
                <div className="metal-well-3d rounded-2xl p-3.5 flex flex-col gap-2.5">
                  <p className="text-xs font-semibold text-engraved leading-relaxed">
                    พบไฟล์ชื่อ{' '}
                    <span className="font-mono font-bold">"{overwriteCandidate.fileName}"</span>{' '}
                    อยู่ใน Google Drive แล้ว คุณต้องการเขียนทับไฟล์เดิมหรือบันทึกเป็นไฟล์ใหม่?
                  </p>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={isSavingToDrive}
                      onClick={() => setOverwriteCandidate(null)}
                      className="px-3 py-1.5 rounded-lg metal-btn-3d text-xs font-semibold"
                    >
                      ยกเลิก
                    </button>
                    <button
                      type="button"
                      disabled={isSavingToDrive}
                      onClick={() => handleSaveToDrive('new')}
                      className="px-3 py-1.5 rounded-lg metal-btn-3d text-xs font-semibold"
                    >
                      บันทึกเป็นไฟล์ใหม่
                    </button>
                    <button
                      type="button"
                      disabled={isSavingToDrive}
                      onClick={() => handleSaveToDrive('overwrite')}
                      className="px-3 py-1.5 rounded-lg metal-btn-active text-xs font-semibold"
                    >
                      ยืนยันเขียนทับไฟล์เดิม
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {status === 'error' && errorMsg && (
            <div
              role="alert"
              className="text-xs font-medium text-rose-900 bg-rose-200/70 border border-rose-500/60 rounded-xl p-3 flex flex-col gap-1"
            >
              <span>{errorMsg}</span>
              <span className="text-[11px] text-rose-800/90">
                ล้างแคชและรีเซ็ตสถานะกลับเป็น 0% แล้ว เพื่อไม่ให้กินหน่วยความจำเบราว์เซอร์
              </span>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-500/35">
            <span className="text-[11px] text-engraved-sub font-medium">
              {webCodecsAvailable
                ? '💡 เรนเดอร์ตรงทุกเฟรมด้วย H.264 + AAC'
                : '💡 แนะนำเปิดหน้านี้ทิ้งไว้ขณะเรนเดอร์'}
            </span>
            <div className="flex items-center gap-2">
              {isBusy ? (
                <button
                  type="button"
                  onClick={handleCancelRender}
                  className="px-4 py-2 rounded-xl border border-rose-700/60 bg-rose-200/80 hover:bg-rose-300/80 text-xs font-bold text-rose-950 transition-colors"
                >
                  ยกเลิกและรีเซ็ตเป็น 0
                </button>
              ) : (
                <>
                  {(status === 'error' || status === 'done') && (
                    <button
                      type="button"
                      disabled={isSavingToDrive}
                      onClick={() => resetRenderState()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl metal-btn-3d text-xs font-semibold transition-all disabled:opacity-40"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>รีเซ็ตเป็น 0</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isSavingToDrive}
                    onClick={handleClose}
                    className="px-4 py-2 rounded-xl metal-btn-3d text-xs font-semibold transition-all disabled:opacity-40"
                  >
                    ปิด
                  </button>
                </>
              )}
              {(status === 'idle' || status === 'error') && (
                <button
                  type="button"
                  onClick={handleStartRender}
                  disabled={!canExport}
                  className="px-4 py-2 rounded-xl metal-btn-active text-xs font-semibold transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  เริ่มเรนเดอร์วิดีโอ ({formatTime(selectedDuration)})
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
