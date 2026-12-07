import { VideoLoopMode } from './presets';

export interface MappedVideoTime {
  videoTime: number;
  isReverse: boolean;
}

/**
 * Maps an audio timeline timestamp (`timelineSec`) onto a looping video timeline (`[0, videoDuration)`).
 * - `repeat`: 0 -> D -> 0 -> D ...
 * - `pingpong`: 0 -> D -> 0 -> D ... (forward then reverse continuously)
 */
export function mapTimelineToVideoTime(
  timelineSec: number,
  videoDuration: number,
  loopMode: VideoLoopMode,
  speed = 1.0
): MappedVideoTime {
  const safeDur = Number.isFinite(videoDuration) && videoDuration > 0.05 ? videoDuration : 1;
  const maxSafeTime = Math.max(0, safeDur - 0.02);
  const safeSpeed = Number.isFinite(speed) ? Math.max(0.25, Math.min(4.0, speed)) : 1.0;
  const scaled = Math.max(0, Number.isFinite(timelineSec) ? timelineSec : 0) * safeSpeed;

  if (loopMode === 'pingpong') {
    const cycleLen = safeDur * 2;
    const cyclePos = scaled % cycleLen;
    if (cyclePos <= safeDur) {
      return {
        videoTime: Math.max(0, Math.min(maxSafeTime, cyclePos)),
        isReverse: false,
      };
    }
    const revTime = cycleLen - cyclePos;
    return {
      videoTime: Math.max(0, Math.min(maxSafeTime, revTime)),
      isReverse: true,
    };
  }

  const repeatPos = scaled % safeDur;
  return {
    videoTime: Math.max(0, Math.min(maxSafeTime, repeatPos)),
    isReverse: false,
  };
}

/**
 * Checks whether a File looks like a video upload based on MIME type or extension.
 */
export function isVideoFile(file: File): boolean {
  if (file.type && file.type.startsWith('video/')) return true;
  const lower = file.name.toLowerCase();
  return ['.mp4', '.webm', '.mov', '.m4v', '.mkv'].some((ext) => lower.endsWith(ext));
}

/**
 * Loads an HTMLVideoElement from an object URL and waits until frame 0 is decodable.
 */
export async function loadVideoElementFromUrl(
  url: string
): Promise<{ video: HTMLVideoElement; duration: number; width: number; height: number }> {
  const video = document.createElement('video');
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onError);
    };
    const onReady = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('เบราว์เซอร์ไม่สามารถเปิดไฟล์วิดีโอนี้ได้'));
    };
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('error', onError);
    video.src = url;
    video.load();
  });

  const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 10;
  const width = video.videoWidth || 1280;
  const height = video.videoHeight || 720;

  return { video, duration, width, height };
}

/**
 * Deterministically seeks an HTMLVideoElement to `targetTime` and waits for `seeked`.
 */
export async function seekVideoToTime(
  video: HTMLVideoElement,
  targetTime: number,
  timeoutMs = 2000
): Promise<void> {
  const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
  const clamped = Math.max(0, Math.min(targetTime, Math.max(0, dur - 0.02)));

  if (Math.abs(video.currentTime - clamped) < 0.004 && video.readyState >= 2) {
    return;
  }

  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      video.removeEventListener('seeked', finish);
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    video.addEventListener('seeked', finish);
    video.currentTime = clamped;
  });
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('ไม่สามารถแคชเฟรมวิดีโอได้'));
      },
      'image/jpeg',
      quality
    );
  });
}

export interface VideoLoopFrameCache {
  blobs: Blob[];
  duration: number;
  width: number;
  height: number;
  fps: number;
}

/**
 * Pre-extracts a short video loop strictly sequentially forward into compact JPEG blobs
 * so both repeat and ping-pong (reverse) playback/export run deterministically at full speed
 * without slow backward keyframe seeking or screen recording.
 */
export async function extractVideoLoopFrames(options: {
  videoUrl: string;
  fps: number;
  maxDim: number;
  quality?: number;
  signal?: AbortSignal;
  onProgress?: (pct: number) => void;
}): Promise<VideoLoopFrameCache> {
  const { videoUrl, fps, maxDim, quality = 0.92, signal, onProgress } = options;
  const { video, duration, width, height } = await loadVideoElementFromUrl(videoUrl);

  const scale = Math.min(1, maxDim / Math.max(1, width, height));
  const cacheW = Math.max(2, Math.floor((width * scale) / 2) * 2);
  const cacheH = Math.max(2, Math.floor((height * scale) / 2) * 2);

  const canvas = document.createElement('canvas');
  canvas.width = cacheW;
  canvas.height = cacheH;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('ไม่สามารถสร้าง Canvas สำหรับแคชเฟรมวิดีโอได้');
  }

  const totalFrames = Math.max(1, Math.round(duration * fps));
  const blobs: Blob[] = [];

  try {
    for (let f = 0; f < totalFrames; f++) {
      if (signal?.aborted) {
        throw new Error('RENDER_ABORTED');
      }
      const t = Math.min(Math.max(0, duration - 0.02), f / fps);
      await seekVideoToTime(video, t);
      ctx.drawImage(video, 0, 0, cacheW, cacheH);
      const blob = await canvasToJpegBlob(canvas, quality);
      blobs.push(blob);

      if (onProgress && (f % 4 === 0 || f === totalFrames - 1)) {
        onProgress(Math.round(((f + 1) / totalFrames) * 100));
      }
    }

    return {
      blobs,
      duration,
      width: cacheW,
      height: cacheH,
      fps,
    };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
}

export interface LoopBlobFrameSampler {
  getBitmapAtVideoTime: (videoTime: number) => Promise<ImageBitmap>;
  dispose: () => void;
}

/**
 * Decodes cached loop frame blobs on demand with a 1-slot ImageBitmap cache.
 */
export function createLoopBlobFrameSampler(cache: VideoLoopFrameCache): LoopBlobFrameSampler {
  let cachedIdx = -1;
  let cachedBitmap: ImageBitmap | null = null;

  return {
    async getBitmapAtVideoTime(videoTime: number): Promise<ImageBitmap> {
      const idx = Math.max(
        0,
        Math.min(cache.blobs.length - 1, Math.round(videoTime * cache.fps))
      );
      if (idx === cachedIdx && cachedBitmap) {
        return cachedBitmap;
      }
      const nextBitmap = await createImageBitmap(cache.blobs[idx]);
      if (cachedBitmap) {
        cachedBitmap.close();
      }
      cachedIdx = idx;
      cachedBitmap = nextBitmap;
      return nextBitmap;
    },
    dispose() {
      if (cachedBitmap) {
        cachedBitmap.close();
        cachedBitmap = null;
      }
      cachedIdx = -1;
    },
  };
}
