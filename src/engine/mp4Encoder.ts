import { Muxer, StreamTarget } from 'mp4-muxer';

export interface OfflineMp4Config {
  width: number;
  height: number;
  fps: number;
  videoBitrate: number;
  startTimeSec?: number;
  durationSec: number;
  audioSamples: Float32Array;
  audioBuffer: AudioBuffer | null;
  audioSampleRate: number;
  renderCanvas: HTMLCanvasElement;
  drawFrameAt: (sec: number) => void | Promise<void>;
  onProgress: (pct: number, currentFrame: number, totalFrames: number) => void;
  signal?: AbortSignal;
}

/**
 * Random-access paged byte buffer for `mp4-muxer` `StreamTarget`.
 * Supports both sequential streaming writes (avoiding giant contiguous ArrayBuffer
 * reallocations on long 1080p60 videos) and backward seeks when `muxer.finalize()`
 * patches the `mdat` box size header at the beginning of the file.
 */
export class PagedStreamBuffer {
  private readonly pageSize: number;
  private readonly pages: Uint8Array[] = [];
  private totalLength = 0;

  constructor(pageSize = 4 * 1024 * 1024) {
    if (!Number.isInteger(pageSize) || pageSize <= 0) {
      throw new RangeError('pageSize must be a positive integer');
    }
    this.pageSize = pageSize;
  }

  get byteLength(): number {
    return this.totalLength;
  }

  write(data: Uint8Array, position: number): void {
    if (position < 0 || !Number.isFinite(position)) {
      throw new RangeError(`Invalid MP4 stream write position: ${position}`);
    }
    let srcOffset = 0;
    let dstPos = position;
    let remaining = data.byteLength;

    while (remaining > 0) {
      const pageIdx = Math.floor(dstPos / this.pageSize);
      const pageOffset = dstPos % this.pageSize;
      while (this.pages.length <= pageIdx) {
        this.pages.push(new Uint8Array(this.pageSize));
      }
      const copyLen = Math.min(remaining, this.pageSize - pageOffset);
      this.pages[pageIdx].set(data.subarray(srcOffset, srcOffset + copyLen), pageOffset);
      srcOffset += copyLen;
      dstPos += copyLen;
      remaining -= copyLen;
    }

    if (position + data.byteLength > this.totalLength) {
      this.totalLength = position + data.byteLength;
    }
  }

  toBlobParts(): BlobPart[] {
    const parts: BlobPart[] = [];
    let remaining = this.totalLength;
    for (let i = 0; i < this.pages.length && remaining > 0; i++) {
      const page = this.pages[i];
      if (remaining >= page.byteLength) {
        parts.push(page as Uint8Array<ArrayBuffer>);
        remaining -= page.byteLength;
      } else {
        parts.push(page.subarray(0, remaining) as Uint8Array<ArrayBuffer>);
        remaining = 0;
      }
    }
    return parts;
  }

  toBlob(mimeType = 'video/mp4'): Blob {
    return new Blob(this.toBlobParts(), { type: mimeType });
  }

  toUint8Array(): Uint8Array {
    const out = new Uint8Array(this.totalLength);
    let offset = 0;
    for (const part of this.toBlobParts()) {
      const view = part as Uint8Array;
      out.set(view, offset);
      offset += view.byteLength;
    }
    return out;
  }

  clear(): void {
    this.pages.length = 0;
    this.totalLength = 0;
  }
}

interface SupportedCodecs {
  videoCodec: string;
  hardwareAcceleration: HardwareAcceleration;
  latencyMode?: LatencyMode;
  audioCodec: 'aac' | 'opus';
  audioCodecString: string;
  audioSampleRate: number;
  audioChannels: number;
}

const H264_PROFILES = [
  'avc1.64002a', // High Profile Level 4.2 (1080p60)
  'avc1.4d002a', // Main Profile Level 4.2
  'avc1.42002a', // Baseline Profile Level 4.2
  'avc1.640032', // High Profile Level 5.0
  'avc1.4d0032', // Main Profile Level 5.0
  'avc1.420032', // Baseline Profile Level 5.0
  'avc1.640028', // High Profile Level 4.0 (1080p30)
  'avc1.4d0028', // Main Profile Level 4.0
  'avc1.420028', // Baseline Profile Level 4.0
  'avc1.42E01E', // Baseline Profile Level 3.0 (<= 720p)
];

export function isWebCodecsAvailable(): boolean {
  return (
    typeof VideoEncoder !== 'undefined' &&
    typeof AudioEncoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined' &&
    typeof AudioData !== 'undefined'
  );
}

export async function probeWebCodecsMp4Support(
  width: number,
  height: number,
  fps: number,
  videoBitrate: number,
  sourceSampleRate: number,
  sourceChannels: number,
  hwModes: HardwareAcceleration[] = ['prefer-hardware', 'no-preference']
): Promise<SupportedCodecs | null> {
  if (!isWebCodecsAvailable()) return null;

  let videoCodec: string | null = null;
  let hardwareAcceleration: HardwareAcceleration = 'no-preference';
  let latencyMode: LatencyMode | undefined = 'realtime';

  // Prefer hardware GPU H.264 encoder with latencyMode: 'realtime' first to prevent
  // B-frame timestamp reordering and achieve fast 1080p60 encoding.
  const latencyCandidates: Array<LatencyMode | undefined> = ['realtime', undefined];
  outer: for (const hwMode of hwModes) {
    for (const latMode of latencyCandidates) {
      for (const candidate of H264_PROFILES) {
        try {
          const cfg: VideoEncoderConfig = {
            codec: candidate,
            width,
            height,
            bitrate: videoBitrate,
            framerate: fps,
            hardwareAcceleration: hwMode,
            ...(latMode ? { latencyMode: latMode } : {}),
          };
          const support = await VideoEncoder.isConfigSupported(cfg);
          if (support.supported) {
            videoCodec = candidate;
            hardwareAcceleration = hwMode;
            latencyMode = latMode;
            break outer;
          }
        } catch {
          // Try next H.264 profile
        }
      }
    }
  }
  if (!videoCodec) return null;

  const targetChannels = Math.min(2, Math.max(1, sourceChannels));
  const srCandidates = Array.from(new Set([sourceSampleRate, 48000, 44100]));

  // Prefer AAC-LC (mp4a.40.2) for widest player compatibility; fallback to Opus in MP4
  for (const sr of srCandidates) {
    try {
      const support = await AudioEncoder.isConfigSupported({
        codec: 'mp4a.40.2',
        sampleRate: sr,
        numberOfChannels: targetChannels,
        bitrate: 192_000,
      });
      if (support.supported) {
        return {
          videoCodec,
          hardwareAcceleration,
          latencyMode,
          audioCodec: 'aac',
          audioCodecString: 'mp4a.40.2',
          audioSampleRate: sr,
          audioChannels: targetChannels,
        };
      }
    } catch {
      // Try next sample rate
    }
  }

  for (const sr of [48000, sourceSampleRate]) {
    try {
      const support = await AudioEncoder.isConfigSupported({
        codec: 'opus',
        sampleRate: sr,
        numberOfChannels: targetChannels,
        bitrate: 192_000,
      });
      if (support.supported) {
        return {
          videoCodec,
          hardwareAcceleration,
          latencyMode,
          audioCodec: 'opus',
          audioCodecString: 'opus',
          audioSampleRate: sr,
          audioChannels: targetChannels,
        };
      }
    } catch {
      // Try next sample rate
    }
  }

  return null;
}

async function prepareChannelData(
  audioSamples: Float32Array,
  audioBuffer: AudioBuffer | null,
  sourceSampleRate: number,
  targetSampleRate: number,
  targetChannels: number
): Promise<Float32Array[]> {
  const srcChannels = audioBuffer ? audioBuffer.numberOfChannels : 1;
  const srcLength = audioBuffer ? audioBuffer.length : audioSamples.length;
  const srcSr = audioBuffer ? audioBuffer.sampleRate : sourceSampleRate;

  // Fast path: sample rate matches and channel count fits directly
  if (srcSr === targetSampleRate) {
    const out: Float32Array[] = [];
    if (audioBuffer) {
      for (let ch = 0; ch < targetChannels; ch++) {
        const channelIdx = Math.min(ch, srcChannels - 1);
        out.push(audioBuffer.getChannelData(channelIdx));
      }
    } else {
      for (let ch = 0; ch < targetChannels; ch++) {
        out.push(audioSamples);
      }
    }
    return out;
  }

  // Resample cleanly with OfflineAudioContext if sample rate differs
  const targetLen = Math.max(1, Math.round((srcLength / srcSr) * targetSampleRate));
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (!OfflineCtx) {
    throw new Error('เบราว์เซอร์ไม่รองรับการปรับ Sample Rate ของเสียง');
  }

  const offline = new OfflineCtx(targetChannels, targetLen, targetSampleRate);
  const srcBuf = offline.createBuffer(targetChannels, srcLength, srcSr);
  if (audioBuffer) {
    for (let ch = 0; ch < targetChannels; ch++) {
      srcBuf.getChannelData(ch).set(audioBuffer.getChannelData(Math.min(ch, srcChannels - 1)));
    }
  } else {
    for (let ch = 0; ch < targetChannels; ch++) {
      srcBuf.getChannelData(ch).set(audioSamples);
    }
  }

  const srcNode = offline.createBufferSource();
  srcNode.buffer = srcBuf;
  srcNode.connect(offline.destination);
  srcNode.start(0);
  const rendered = await offline.startRendering();

  const out: Float32Array[] = [];
  for (let ch = 0; ch < targetChannels; ch++) {
    out.push(rendered.getChannelData(ch));
  }
  return out;
}

const yieldToEventLoop = (): Promise<void> =>
  new Promise<void>((resolve) => {
    if (typeof MessageChannel !== 'undefined') {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        ch.port1.close();
        ch.port2.close();
        resolve();
      };
      ch.port2.postMessage(null);
    } else {
      setTimeout(resolve, 0);
    }
  });

function createDequeueWaiter(
  encoder: VideoEncoder | AudioEncoder,
  signal?: AbortSignal
): {
  notify: () => void;
  waitIfFull: (maxQueue: number, getFailure: () => Error | null) => Promise<void>;
} {
  let pendingResolve: (() => void) | null = null;
  const notify = () => {
    if (pendingResolve) {
      const r = pendingResolve;
      pendingResolve = null;
      r();
    }
  };

  const waitIfFull = async (maxQueue: number, getFailure: () => Error | null) => {
    while (encoder.encodeQueueSize >= maxQueue) {
      if (signal?.aborted) throw new Error('RENDER_ABORTED');
      const err = getFailure();
      if (err) throw err;
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(fallbackTimer);
          signal?.removeEventListener('abort', finish);
          if (pendingResolve === finish) pendingResolve = null;
          resolve();
        };
        pendingResolve = finish;
        const fallbackTimer = setTimeout(finish, 30);
        signal?.addEventListener('abort', finish, { once: true });
      });
    }
  };

  return { notify, waitIfFull };
}

export async function exportVideoWithWebCodecs(
  config: OfflineMp4Config
): Promise<Blob> {
  const { width, height, fps, videoBitrate, audioBuffer, audioSampleRate, signal } = config;
  const srcChannels = audioBuffer ? audioBuffer.numberOfChannels : 1;
  const srcSr = audioBuffer ? audioBuffer.sampleRate : audioSampleRate;

  const codecs = await probeWebCodecsMp4Support(
    width,
    height,
    fps,
    videoBitrate,
    srcSr,
    srcChannels
  );
  if (!codecs) {
    throw new Error('WEBCODECS_UNSUPPORTED');
  }

  try {
    return await encodeWithSelectedCodecs(config, codecs);
  } catch (err) {
    if (
      signal?.aborted ||
      (err instanceof Error && err.message === 'RENDER_ABORTED') ||
      codecs.hardwareAcceleration !== 'prefer-hardware'
    ) {
      throw err;
    }
    const fallbackCodecs = await probeWebCodecsMp4Support(
      width,
      height,
      fps,
      videoBitrate,
      srcSr,
      srcChannels,
      ['no-preference']
    );
    if (!fallbackCodecs) {
      throw err;
    }
    config.onProgress(0, 0, Math.max(1, Math.round(config.durationSec * fps)));
    return await encodeWithSelectedCodecs(config, fallbackCodecs);
  }
}

async function encodeWithSelectedCodecs(
  config: OfflineMp4Config,
  codecs: SupportedCodecs
): Promise<Blob> {
  const {
    width,
    height,
    fps,
    videoBitrate,
    startTimeSec = 0,
    durationSec,
    audioSamples,
    audioBuffer,
    audioSampleRate,
    renderCanvas,
    drawFrameAt,
    onProgress,
    signal,
  } = config;

  const pagedBuffer = new PagedStreamBuffer(4 * 1024 * 1024);
  const target = new StreamTarget({
    onData: (data, position) => {
      pagedBuffer.write(data, position);
    },
    chunked: true,
    chunkSize: 16 * 1024 * 1024,
  });

  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width,
      height,
      frameRate: fps,
    },
    audio: {
      codec: codecs.audioCodec,
      numberOfChannels: codecs.audioChannels,
      sampleRate: codecs.audioSampleRate,
    },
    // Stream media chunks directly into PagedStreamBuffer; finalize() patches mdat size in-place.
    fastStart: false,
    firstTimestampBehavior: 'offset',
  });

  let encoderFailure: Error | null = null;

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (encoderFailure) return;
      try {
        muxer.addVideoChunk(chunk, meta);
      } catch (err) {
        encoderFailure = err instanceof Error ? err : new Error(String(err));
        videoWaiter.notify();
      }
    },
    error: (err) => {
      encoderFailure = err instanceof Error ? err : new Error(String(err));
      videoWaiter.notify();
    },
  });

  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => {
      if (encoderFailure) return;
      try {
        muxer.addAudioChunk(chunk, meta);
      } catch (err) {
        encoderFailure = err instanceof Error ? err : new Error(String(err));
        audioWaiter.notify();
      }
    },
    error: (err) => {
      encoderFailure = err instanceof Error ? err : new Error(String(err));
      audioWaiter.notify();
    },
  });

  const videoWaiter = createDequeueWaiter(videoEncoder, signal);
  const audioWaiter = createDequeueWaiter(audioEncoder, signal);
  videoEncoder.ondequeue = () => videoWaiter.notify();
  audioEncoder.ondequeue = () => audioWaiter.notify();

  try {
    videoEncoder.configure({
      codec: codecs.videoCodec,
      width,
      height,
      bitrate: videoBitrate,
      framerate: fps,
      hardwareAcceleration: codecs.hardwareAcceleration,
      ...(codecs.latencyMode ? { latencyMode: codecs.latencyMode } : {}),
    });

    audioEncoder.configure({
      codec: codecs.audioCodecString,
      sampleRate: codecs.audioSampleRate,
      numberOfChannels: codecs.audioChannels,
      bitrate: 192_000,
    });

    // 1. Encode complete audio track cleanly for the exact full target durationSec
    const channelData = await prepareChannelData(
      audioSamples,
      audioBuffer,
      audioSampleRate,
      codecs.audioSampleRate,
      codecs.audioChannels
    );
    const srcLen = channelData[0].length;
    const startSampleOffset = Math.max(0, Math.round(startTimeSec * codecs.audioSampleRate));
    const totalAudioFrames = Math.max(1, Math.round(durationSec * codecs.audioSampleRate));
    const chunkFrames = 4096;
    const reusablePlanarBuffer = new Float32Array(chunkFrames * codecs.audioChannels);

    for (let offset = 0; offset < totalAudioFrames; offset += chunkFrames) {
      if (signal?.aborted) throw new Error('RENDER_ABORTED');
      if (encoderFailure) throw encoderFailure;

      const count = Math.min(chunkFrames, totalAudioFrames - offset);
      const planarSlice =
        count === chunkFrames
          ? reusablePlanarBuffer
          : reusablePlanarBuffer.subarray(0, count * codecs.audioChannels);
      const srcStart = (startSampleOffset + offset) % srcLen;

      for (let ch = 0; ch < codecs.audioChannels; ch++) {
        const chSrc = channelData[ch];
        const dstStart = ch * count;
        if (srcStart + count <= srcLen) {
          planarSlice.set(chSrc.subarray(srcStart, srcStart + count), dstStart);
        } else {
          for (let i = 0; i < count; i++) {
            planarSlice[dstStart + i] = chSrc[(srcStart + i) % srcLen];
          }
        }
      }

      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate: codecs.audioSampleRate,
        numberOfChannels: codecs.audioChannels,
        numberOfFrames: count,
        timestamp: Math.round((offset / codecs.audioSampleRate) * 1_000_000),
        data: planarSlice,
      });

      audioEncoder.encode(audioData);
      audioData.close();

      await audioWaiter.waitIfFull(36, () => encoderFailure);
    }

    // 2. Render & encode every video frame deterministically (0 .. totalFrames - 1)
    const totalFrames = Math.max(1, Math.round(durationSec * fps));
    const keyframeInterval = Math.max(1, fps * 2);
    const MAX_VIDEO_QUEUE = 16;
    let lastUiReportMs = performance.now();
    let lastReportedPct = -1;

    for (let f = 0; f < totalFrames; f++) {
      if (signal?.aborted) throw new Error('RENDER_ABORTED');
      if (encoderFailure) throw encoderFailure;

      const sec = f / fps;
      const frameDraw = drawFrameAt(sec);
      if (frameDraw) await frameDraw;

      const timestampUs = Math.round((f / fps) * 1_000_000);
      const nextTimestampUs = Math.round(((f + 1) / fps) * 1_000_000);
      const frameDurationUs = Math.max(1, nextTimestampUs - timestampUs);
      const videoFrame = new VideoFrame(renderCanvas, {
        timestamp: timestampUs,
        duration: frameDurationUs,
      });

      videoEncoder.encode(videoFrame, { keyFrame: f % keyframeInterval === 0 });
      videoFrame.close();

      await videoWaiter.waitIfFull(MAX_VIDEO_QUEUE, () => encoderFailure);

      const nowMs = performance.now();
      if (f === totalFrames - 1 || nowMs - lastUiReportMs >= 120) {
        lastUiReportMs = nowMs;
        const pct = Math.min(97, Math.floor(((f + 1) / totalFrames) * 96));
        if (pct !== lastReportedPct || f === totalFrames - 1) {
          lastReportedPct = pct;
          onProgress(pct, f + 1, totalFrames);
        }
        await yieldToEventLoop();
      }
    }

    if (encoderFailure) throw encoderFailure;
    onProgress(98, totalFrames, totalFrames);

    await Promise.all([videoEncoder.flush(), audioEncoder.flush()]);
    if (encoderFailure) throw encoderFailure;
    if (signal?.aborted) throw new Error('RENDER_ABORTED');

    onProgress(99, totalFrames, totalFrames);
    await yieldToEventLoop();

    muxer.finalize();
    onProgress(100, totalFrames, totalFrames);

    return pagedBuffer.toBlob('video/mp4');
  } finally {
    pagedBuffer.clear();
    try {
      videoEncoder.ondequeue = null;
      if (videoEncoder.state !== 'closed') videoEncoder.close();
    } catch {
      // ignore close error
    }
    try {
      audioEncoder.ondequeue = null;
      if (audioEncoder.state !== 'closed') audioEncoder.close();
    } catch {
      // ignore close error
    }
  }
}
