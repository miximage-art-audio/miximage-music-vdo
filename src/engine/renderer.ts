import { computeFitGeometry } from './dsp';
import {
  COLOR_THEMES,
  ColorThemeKey,
  FitMode,
  WaveformColorMix,
  WaveformLayoutConfig,
  WaveformStyle,
  getDefaultWaveformLayout,
  hexToRgb,
} from './presets';

export interface RenderSurface {
  baseCanvas: HTMLCanvasElement;
  overlayCanvas: HTMLCanvasElement;
  glowCanvas: HTMLCanvasElement;
  workCanvas: HTMLCanvasElement;
  width: number;
  height: number;
  baseCtx?: CanvasRenderingContext2D | null;
  overlayCtx?: CanvasRenderingContext2D | null;
  glowCtx?: CanvasRenderingContext2D | null;
  workCtx?: CanvasRenderingContext2D | null;
  backdropGrad?: CanvasGradient | null;
}

function rgbStr(c: [number, number, number], alpha = 1): string {
  return alpha >= 1
    ? `rgb(${c[0]}, ${c[1]}, ${c[2]})`
    : `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${alpha})`;
}

function lerpColor(
  c1: [number, number, number],
  c2: [number, number, number],
  t: number
): [number, number, number] {
  return [
    Math.round(c1[0] * (1 - t) + c2[0] * t),
    Math.round(c1[1] * (1 - t) + c2[1] * t),
    Math.round(c1[2] * (1 - t) + c2[2] * t),
  ];
}

function sampleColor3(
  c1: [number, number, number],
  cMid: [number, number, number],
  c2: [number, number, number],
  u: number
): [number, number, number] {
  const t = Math.max(0, Math.min(1, u));
  if (t <= 0.5) {
    return lerpColor(c1, cMid, t * 2);
  }
  return lerpColor(cMid, c2, (t - 0.5) * 2);
}

/**
 * Updates the base canvas background with an image or canvas,
 * implementing `center`, `cover`, and `blur_pad` modes.
 */
export function updateRenderSurfaceBase(
  surface: RenderSurface,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  fitMode: FitMode,
  isVideoFrame = false
): void {
  const { baseCanvas, width: targetW, height: targetH } = surface;
  const ctx =
    surface.baseCtx ??
    baseCanvas.getContext('2d', { alpha: false }) ??
    baseCanvas.getContext('2d')!;
  const geom = computeFitGeometry(srcW, srcH, targetW, targetH);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = isVideoFrame ? 'medium' : 'high';

  // Studio dark radial backdrop ensures transparent PNG artwork renders with rich depth
  const drawDarkBackdrop = () => {
    let bgGrad = surface.backdropGrad;
    if (!bgGrad) {
      bgGrad = ctx.createRadialGradient(
        targetW * 0.5,
        targetH * 0.48,
        Math.min(targetW, targetH) * 0.05,
        targetW * 0.5,
        targetH * 0.5,
        Math.max(targetW, targetH) * 0.72
      );
      bgGrad.addColorStop(0, '#131C33');
      bgGrad.addColorStop(0.55, '#090D16');
      bgGrad.addColorStop(1, '#050810');
      surface.backdropGrad = bgGrad;
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, targetW, targetH);
  };

  if (fitMode === 'center') {
    drawDarkBackdrop();
    ctx.drawImage(
      source,
      geom.center.x,
      geom.center.y,
      geom.center.w,
      geom.center.h
    );
  } else if (fitMode === 'cover') {
    if (!isVideoFrame) {
      drawDarkBackdrop();
    }
    ctx.drawImage(source, geom.cover.x, geom.cover.y, geom.cover.w, geom.cover.h);
  } else {
    // blur_pad: Downsampled Gaussian blurred cover background dimmed by ~61% + centered full image
    const blurScale = Math.max(12, Math.round(Math.min(targetW, targetH) * 0.032));
    const gCanvas = surface.glowCanvas;
    const gW = gCanvas.width;
    const gH = gCanvas.height;
    const gCtx = surface.glowCtx ?? gCanvas.getContext('2d')!;
    const scaleX = gW / targetW;
    const scaleY = gH / targetH;
    const smallBlur = Math.max(2, Math.round(blurScale * scaleX));
    const padX = smallBlur * 2;
    const padY = smallBlur * 2;

    if (!isVideoFrame) {
      drawDarkBackdrop();
      gCtx.clearRect(0, 0, gW, gH);
    } else {
      gCtx.fillStyle = '#090D16';
      gCtx.fillRect(0, 0, gW, gH);
    }

    gCtx.save();
    gCtx.imageSmoothingEnabled = true;
    gCtx.imageSmoothingQuality = isVideoFrame ? 'low' : 'medium';
    gCtx.filter = `blur(${smallBlur}px) brightness(${isVideoFrame ? '0.39' : '0.45'})`;
    gCtx.drawImage(
      source,
      geom.cover.x * scaleX - padX,
      geom.cover.y * scaleY - padY,
      geom.cover.w * scaleX + padX * 2,
      geom.cover.h * scaleY + padY * 2
    );
    gCtx.restore();
    gCtx.filter = 'none';

    ctx.drawImage(gCanvas, 0, 0, targetW, targetH);

    if (!isVideoFrame) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
      ctx.fillRect(0, 0, targetW, targetH);
    }

    ctx.drawImage(
      source,
      geom.contain.x,
      geom.contain.y,
      geom.contain.w,
      geom.contain.h
    );
  }
}

/**
 * Prepares the offscreen base canvas implementing `center`, `cover`, and `blur_pad` modes.
 */
export function createRenderSurface(
  img: HTMLImageElement | HTMLCanvasElement,
  targetW: number,
  targetH: number,
  fitMode: FitMode
): RenderSurface {
  const baseCanvas = document.createElement('canvas');
  baseCanvas.width = targetW;
  baseCanvas.height = targetH;

  const overlayCanvas = document.createElement('canvas');
  overlayCanvas.width = targetW;
  overlayCanvas.height = targetH;

  const workCanvas = document.createElement('canvas');
  workCanvas.width = Math.max(96, Math.round(targetW / 4));
  workCanvas.height = Math.max(96, Math.round(targetH / 4));

  const glowCanvas = document.createElement('canvas');
  glowCanvas.width = Math.max(64, Math.round(targetW / 8));
  glowCanvas.height = Math.max(64, Math.round(targetH / 8));

  const surface: RenderSurface = {
    baseCanvas,
    overlayCanvas,
    glowCanvas,
    workCanvas,
    width: targetW,
    height: targetH,
    baseCtx: baseCanvas.getContext('2d', { alpha: false }) ?? baseCanvas.getContext('2d'),
    overlayCtx: overlayCanvas.getContext('2d'),
    glowCtx: glowCanvas.getContext('2d'),
    workCtx: workCanvas.getContext('2d'),
    backdropGrad: null,
  };

  const srcW =
    ('naturalWidth' in img && img.naturalWidth ? img.naturalWidth : 0) ||
    img.width ||
    targetW;
  const srcH =
    ('naturalHeight' in img && img.naturalHeight ? img.naturalHeight : 0) ||
    img.height ||
    targetH;

  updateRenderSurfaceBase(surface, img, srcW, srcH, fitMode);

  return surface;
}

/**
 * Releases offscreen Canvas backing stores immediately so failed, canceled, or finished
 * renders do not retain GPU/RAM textures.
 */
export function disposeRenderSurface(surface: RenderSurface | null | undefined): void {
  if (!surface) return;
  const canvases = [
    surface.baseCanvas,
    surface.overlayCanvas,
    surface.glowCanvas,
    surface.workCanvas,
  ];
  for (const c of canvases) {
    if (c) {
      c.width = 0;
      c.height = 0;
    }
  }
  surface.baseCtx = null;
  surface.overlayCtx = null;
  surface.glowCtx = null;
  surface.workCtx = null;
  surface.backdropGrad = null;
}

function sampleSpec(specCol: Float32Array | number[], u: number): number {
  const n = specCol.length;
  if (n === 0) return 0;
  const clamped = Math.max(0, Math.min(1, u));
  const pos = clamped * (n - 1);
  const i0 = Math.floor(pos);
  const i1 = Math.min(n - 1, i0 + 1);
  const t = pos - i0;
  const smoothT = t * t * (3 - 2 * t);
  return (specCol[i0] ?? 0) * (1 - smoothT) + (specCol[i1] ?? 0) * smoothT;
}

/**
 * True Pitch & Beat Spectrum Sampler:
 * Samples the 64-band musical Mel spectrogram directly (without artificial timers or bass overrides).
 * When `symmetric = true`, maps low-to-mid fundamental beats/vocals at the center (u = 0.5)
 * and mid-to-high harmonics toward the left/right wings with subtle stereo offset.
 */
function sampleMusicalSpec(
  specCol: Float32Array | number[],
  u: number,
  symmetric = false
): number {
  const clampedU = Math.max(0, Math.min(1, u));
  if (!symmetric) {
    // Full-range musical pitch mapping (30Hz -> 10kHz active musical range)
    const bandPos = Math.pow(clampedU, 0.92) * 0.92;
    return sampleSpec(specCol, bandPos);
  }
  // Center-outward pitch mapping for symmetrical styles
  const distFromCenter = Math.abs(clampedU - 0.5) * 2; // 0 at center, 1 at wings
  const stereoOffset = clampedU < 0.5 ? 0.0 : 0.035;
  const symBandPos = Math.min(0.94, Math.pow(distFromCenter, 0.9) * 0.88 + stereoOffset);
  return sampleSpec(specCol, symBandPos);
}

function drawSmoothCurve(
  ctx: CanvasRenderingContext2D,
  pts: ReadonlyArray<readonly [number, number] | [number, number, ...number[]]>,
  moveToFirst = true
): void {
  if (pts.length === 0) return;
  if (moveToFirst) {
    ctx.moveTo(pts[0][0], pts[0][1]);
  } else {
    ctx.lineTo(pts[0][0], pts[0][1]);
  }
  if (pts.length === 1) return;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) * 0.5;
    const my = (pts[i][1] + pts[i + 1][1]) * 0.5;
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0], last[1]);
}

function drawSmoothCurveReverse(
  ctx: CanvasRenderingContext2D,
  pts: ReadonlyArray<readonly [number, number] | [number, number, ...number[]]>
): void {
  const n = pts.length;
  if (n === 0) return;
  ctx.lineTo(pts[n - 1][0], pts[n - 1][1]);
  if (n === 1) return;
  for (let i = n - 2; i >= 1; i--) {
    const mx = (pts[i][0] + pts[i - 1][0]) * 0.5;
    const my = (pts[i][1] + pts[i - 1][1]) * 0.5;
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  ctx.lineTo(pts[0][0], pts[0][1]);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

/**
 * 3-Pass Volumetric Neon Glass Tube stroke:
 * 1) Wide soft outer neon jacket
 * 2) Saturated neon glass body
 * 3) White-hot plasma core filament
 */
function strokeNeonTube(
  ctx: CanvasRenderingContext2D,
  pts: ReadonlyArray<readonly [number, number] | [number, number, ...number[]]>,
  outerStyle: string | CanvasGradient,
  bodyStyle: string | CanvasGradient,
  bodyWidth: number,
  coreWidth: number,
  coreAlpha = 0.92
): void {
  if (pts.length < 2) return;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Pass 1: Soft outer neon jacket
  ctx.beginPath();
  drawSmoothCurve(ctx, pts);
  ctx.strokeStyle = outerStyle;
  ctx.lineWidth = bodyWidth * 2.55;
  ctx.stroke();

  // Pass 2: Saturated neon tube body
  ctx.beginPath();
  drawSmoothCurve(ctx, pts);
  ctx.strokeStyle = bodyStyle;
  ctx.lineWidth = bodyWidth;
  ctx.stroke();

  // Pass 3: White-hot inner plasma filament
  if (coreWidth > 0 && coreAlpha > 0) {
    ctx.beginPath();
    drawSmoothCurve(ctx, pts);
    ctx.strokeStyle = `rgba(246, 252, 255, ${coreAlpha})`;
    ctx.lineWidth = coreWidth;
    ctx.stroke();
  }
}

/**
 * Fast 3-layer luminous neon orb (zero radial gradient allocations).
 */
function drawNeonOrb(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  col: [number, number, number],
  alpha = 1
): void {
  if (r <= 0.1 || alpha <= 0.01) return;
  ctx.fillStyle = rgbStr(col, 0.22 * alpha);
  ctx.beginPath();
  ctx.arc(x, y, r * 2.35, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = rgbStr(col, 0.78 * alpha);
  ctx.beginPath();
  ctx.arc(x, y, r * 1.15, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(1, 0.96 * alpha)})`;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.56, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Tapered glowing neon horizon spine with bright plasma core.
 */
function drawHorizonLaser(
  ctx: CanvasRenderingContext2D,
  xStart: number,
  xEnd: number,
  y: number,
  c1: [number, number, number],
  cMid: [number, number, number],
  c2: [number, number, number],
  scaleFactor: number,
  alpha = 1
): void {
  const outerG = ctx.createLinearGradient(xStart, y, xEnd, y);
  outerG.addColorStop(0, rgbStr(c1, 0));
  outerG.addColorStop(0.14, rgbStr(c1, 0.34 * alpha));
  outerG.addColorStop(0.5, rgbStr(cMid, 0.46 * alpha));
  outerG.addColorStop(0.86, rgbStr(c2, 0.34 * alpha));
  outerG.addColorStop(1, rgbStr(c2, 0));

  ctx.lineCap = 'round';
  ctx.strokeStyle = outerG;
  ctx.lineWidth = Math.max(3.5, 6.2 * scaleFactor);
  ctx.beginPath();
  ctx.moveTo(xStart, y);
  ctx.lineTo(xEnd, y);
  ctx.stroke();

  const coreG = ctx.createLinearGradient(xStart, y, xEnd, y);
  coreG.addColorStop(0, rgbStr(c1, 0));
  coreG.addColorStop(0.16, rgbStr(lerpColor(c1, [255, 255, 255], 0.45), 0.85 * alpha));
  coreG.addColorStop(0.5, `rgba(255, 255, 255, ${Math.min(1, 0.96 * alpha)})`);
  coreG.addColorStop(0.84, rgbStr(lerpColor(c2, [255, 255, 255], 0.45), 0.85 * alpha));
  coreG.addColorStop(1, rgbStr(c2, 0));

  ctx.strokeStyle = coreG;
  ctx.lineWidth = Math.max(1.2, 1.9 * scaleFactor);
  ctx.beginPath();
  ctx.moveTo(xStart, y);
  ctx.lineTo(xEnd, y);
  ctx.stroke();
}

function taperEnvelope(u: number): number {
  // Smooth organic arch taper so wings dissolve gracefully into neon atmosphere
  const s = Math.sin(Math.max(0, Math.min(1, u)) * Math.PI);
  return Math.pow(s, 0.62) * 0.66 + 0.34;
}

/**
 * Renders a single frame onto `targetCtx`:
 * 1) Background Artwork = Bass-Sync Physics (20Hz-150Hz Sub-bass & Kick Onset Zoom/Shake/Flash)
 * 2) Foreground Waveform = Volumetric 3D Neon Engine synced to 64-band Musical Pitch/Beat Spectrum
 */
export function renderStudioFrame(
  targetCtx: CanvasRenderingContext2D,
  surface: RenderSurface,
  specCol: Float32Array | number[],
  bassVal: number,
  style: WaveformStyle,
  themeKey: ColorThemeKey,
  intensityMult: number,
  framePhase = 0,
  layout?: WaveformLayoutConfig,
  onsetFlux?: number,
  customColors?: WaveformColorMix,
  showWaveform = true
): void {
  const { width: w, height: h, baseCanvas, overlayCanvas, glowCanvas, workCanvas } = surface;
  const theme = COLOR_THEMES[themeKey] ?? COLOR_THEMES.cyberpunk;
  const c1 = customColors ? hexToRgb(customColors.c1, theme.c1Rgb) : theme.c1Rgb;
  const cMid = customColors
    ? hexToRgb(customColors.c2, theme.cMidRgb ?? lerpColor(theme.c1Rgb, theme.c2Rgb, 0.5))
    : (theme.cMidRgb ?? lerpColor(theme.c1Rgb, theme.c2Rgb, 0.5));
  const c2 = customColors ? hexToRgb(customColors.c3, theme.c2Rgb) : theme.c2Rgb;
  const wfLayout = layout ?? getDefaultWaveformLayout(style);
  const scaleFactor = Math.min(w, h) / 1080;

  // 1. Background Screen Bass-Sync Engine (Smooth Velvety Breathing Zoom + Soft Ambient Bloom)
  // Blend sub-bass weight with transient onset to get a cohesive, musical pulse (zero jerky camera shake)
  const rawPunch = onsetFlux !== undefined
    ? bassVal * 0.58 + onsetFlux * 0.42
    : bassVal;

  // Smooth Hermite S-curve easing cushions the bounce and eliminates harsh step changes
  const clampedPunch = Math.min(1.0, Math.max(0.0, rawPunch));
  const smoothPunch = clampedPunch * clampedPunch * (3.0 - 2.0 * clampedPunch);

  // Organic, cushioned breathing zoom: max ~4.8% at 1.0x intensity for a lush, fluid pump
  const zoom = 1.0 + Math.pow(smoothPunch, 1.4) * 0.048 * intensityMult;

  targetCtx.save();
  if (zoom < 1.0) {
    targetCtx.fillStyle = '#090D16';
    targetCtx.fillRect(0, 0, w, h);
  }

  // Center-anchored zoom with zero jittery screen shake
  if (zoom !== 1.0) {
    targetCtx.translate(w / 2, h / 2);
    targetCtx.scale(zoom, zoom);
    targetCtx.translate(-w / 2, -h / 2);
  }

  targetCtx.drawImage(baseCanvas, 0, 0, w, h);

  // Soft, continuous ambient bloom on heavy bass drops (quadratic falloff without harsh flashing cutoff)
  if (smoothPunch > 0.10 && intensityMult > 0) {
    const bloomAlpha = Math.min(0.22, Math.pow(smoothPunch, 2.2) * 0.28 * intensityMult);
    if (bloomAlpha > 0.005) {
      targetCtx.globalCompositeOperation = 'lighter';
      targetCtx.globalAlpha = bloomAlpha;
      targetCtx.drawImage(baseCanvas, 0, 0, w, h);
    }
  }
  targetCtx.restore();

  if (!showWaveform || wfLayout.opacity <= 0.001) {
    return;
  }

  // 2. Draw 20 Volumetric 3D Neon Waveform Styles synced to 64-band Musical Spectrum (specCol)
  const oCtx = surface.overlayCtx ?? overlayCanvas.getContext('2d')!;
  oCtx.clearRect(0, 0, w, h);
  const anchorX = w * wfLayout.posX;
  const anchorY = h * wfLayout.posY;
  const spanW = w * 0.84;
  const xStart = -spanW / 2;
  const xEnd = spanW / 2;
  const flowPhase = framePhase * 0.026;
  const energyPulse = 0.88 + smoothPunch * 0.24;

  const makeSpanGrad = (alpha = 1, fadeEdges = false) => {
    const g = oCtx.createLinearGradient(xStart, 0, xEnd, 0);
    if (fadeEdges) {
      g.addColorStop(0, rgbStr(c1, 0));
      g.addColorStop(0.1, rgbStr(c1, alpha));
      g.addColorStop(0.5, rgbStr(cMid, alpha));
      g.addColorStop(0.9, rgbStr(c2, alpha));
      g.addColorStop(1, rgbStr(c2, 0));
    } else {
      g.addColorStop(0, rgbStr(c1, alpha));
      g.addColorStop(0.5, rgbStr(cMid, alpha));
      g.addColorStop(1, rgbStr(c2, alpha));
    }
    return g;
  };

  oCtx.save();
  oCtx.translate(anchorX, anchorY);
  oCtx.scale(wfLayout.scale, wfLayout.scale);

  if (style === 'bars_3d') {
    // 1. 3D Neon Glass Isometric Equalizer Towers + Floating Plasma Peak Caps + Glossy Floor
    const count = 34;
    const step = spanW / count;
    const barW = Math.max(5 * scaleFactor, step * 0.56);
    const depthX = Math.max(3.0, barW * 0.42);
    const depthY = Math.max(2.4, barW * 0.30);
    const maxBarH = h * 0.19;
    const baseLineY = maxBarH * 0.16;
    const cornerR = Math.max(1.8, barW * 0.22);

    // Subtle reflective glass floor glow behind towers
    drawHorizonLaser(oCtx, xStart - step * 0.3, xEnd + step * 0.4, baseLineY, c1, cMid, c2, scaleFactor, 0.78);

    for (let i = 0; i < count; i++) {
      const u = i / (count - 1);
      const val = sampleMusicalSpec(specCol, u, false);
      const col = sampleColor3(c1, cMid, c2, u);
      const sideCol = lerpColor(col, [14, 18, 38], 0.52);
      const topCol = lerpColor(col, [255, 255, 255], 0.72);
      const hotCol = lerpColor(col, [255, 255, 255], 0.36);

      const bh = Math.max(
        5 * scaleFactor,
        Math.pow(val, 1.04) * maxBarH * taperEnvelope(u)
      );
      const x = xStart + i * step + (step - barW) * 0.25;
      const yTop = baseLineY - bh;

      // Soft volumetric bottom glass reflection
      const reflH = bh * 0.46;
      const reflGrad = oCtx.createLinearGradient(0, baseLineY + 2 * scaleFactor, 0, baseLineY + reflH);
      reflGrad.addColorStop(0, rgbStr(col, 0.42));
      reflGrad.addColorStop(0.55, rgbStr(col, 0.12));
      reflGrad.addColorStop(1, rgbStr(col, 0));
      oCtx.fillStyle = reflGrad;
      drawRoundedRect(oCtx, x, baseLineY + 2 * scaleFactor, barW, reflH, cornerR * 0.7);
      oCtx.fill();

      // Soft outer aura jacket behind bar
      oCtx.fillStyle = rgbStr(col, 0.16);
      drawRoundedRect(
        oCtx,
        x - barW * 0.18,
        yTop - barW * 0.14,
        barW * 1.36,
        bh + barW * 0.14,
        cornerR * 1.4
      );
      oCtx.fill();

      // Right 3D extruded glass side face
      const sideGrad = oCtx.createLinearGradient(0, yTop - depthY, 0, baseLineY);
      sideGrad.addColorStop(0, rgbStr(lerpColor(col, [30, 40, 75], 0.38), 0.92));
      sideGrad.addColorStop(1, rgbStr(sideCol, 0.72));
      oCtx.fillStyle = sideGrad;
      oCtx.beginPath();
      oCtx.moveTo(x + barW, yTop + cornerR * 0.4);
      oCtx.lineTo(x + barW + depthX, yTop - depthY);
      oCtx.lineTo(x + barW + depthX, baseLineY - depthY);
      oCtx.lineTo(x + barW, baseLineY);
      oCtx.closePath();
      oCtx.fill();

      // Top 3D illuminated bevel cap
      oCtx.fillStyle = rgbStr(topCol, 0.96);
      oCtx.beginPath();
      oCtx.moveTo(x + cornerR * 0.3, yTop);
      oCtx.lineTo(x + depthX, yTop - depthY);
      oCtx.lineTo(x + barW + depthX, yTop - depthY);
      oCtx.lineTo(x + barW, yTop);
      oCtx.closePath();
      oCtx.fill();

      // Front translucent neon glass face
      const faceGrad = oCtx.createLinearGradient(0, yTop, 0, baseLineY);
      faceGrad.addColorStop(0, rgbStr(hotCol, 0.98));
      faceGrad.addColorStop(0.35, rgbStr(col, 0.92));
      faceGrad.addColorStop(1, rgbStr(lerpColor(col, [10, 14, 32], 0.35), 0.78));
      oCtx.fillStyle = faceGrad;
      drawRoundedRect(oCtx, x, yTop, barW, bh, cornerR);
      oCtx.fill();

      // Crisp inner white-hot plasma tube filament + left specular glass rim
      const coreW = Math.max(1.4, barW * 0.24);
      const coreGrad = oCtx.createLinearGradient(0, yTop, 0, baseLineY);
      coreGrad.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
      coreGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.34)');
      coreGrad.addColorStop(1, 'rgba(255, 255, 255, 0.04)');
      oCtx.fillStyle = coreGrad;
      drawRoundedRect(
        oCtx,
        x + (barW - coreW) * 0.5,
        yTop + cornerR * 0.5,
        coreW,
        Math.max(2, bh - cornerR),
        coreW * 0.5
      );
      oCtx.fill();

      // Floating glowing 3D peak cap hovering above tower
      const capGap = (5 + val * 11) * scaleFactor;
      const capH = Math.max(2.6 * scaleFactor, barW * 0.22);
      const capY = yTop - depthY - capGap - capH;
      oCtx.fillStyle = rgbStr(topCol, 0.92);
      drawRoundedRect(oCtx, x + depthX * 0.35, capY, barW, capH, capH * 0.5);
      oCtx.fill();
      oCtx.fillStyle = 'rgba(255, 255, 255, 0.95)';
      drawRoundedRect(
        oCtx,
        x + depthX * 0.35 + barW * 0.16,
        capY + capH * 0.25,
        barW * 0.68,
        capH * 0.5,
        capH * 0.25
      );
      oCtx.fill();
    }
  } else if (style === 'layered_fluid') {
    // 2. Dual-Layer Volumetric Neon Glass Capsules with Hot Plasma Cores
    const count = 31;
    const step = spanW / count;
    const barW = Math.max(5.5 * scaleFactor, step * 0.44);
    const maxHalfH = h * 0.185;
    oCtx.lineCap = 'round';

    // Luminous center spine connecting all neon tubes
    drawHorizonLaser(oCtx, xStart, xEnd, 0, c1, cMid, c2, scaleFactor, 0.68);

    oCtx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < count; i++) {
      const u = i / (count - 1);
      const val = sampleMusicalSpec(specCol, u, true);
      const halfH = Math.max(
        barW * 0.48,
        Math.pow(val, 1.04) * maxHalfH * taperEnvelope(u)
      );
      const x = xStart + (i + 0.5) * step;
      const col = sampleColor3(c1, cMid, c2, u);
      const hotCol = lerpColor(col, [255, 255, 255], 0.42);

      // Layer A: Soft wide volumetric outer glass halo
      oCtx.strokeStyle = rgbStr(col, 0.24);
      oCtx.lineWidth = barW * 2.1;
      oCtx.beginPath();
      oCtx.moveTo(x, -halfH * 1.06);
      oCtx.lineTo(x, halfH * 1.06);
      oCtx.stroke();

      // Layer B: Saturated neon glass capsule body
      const vGrad = oCtx.createLinearGradient(x, -halfH, x, halfH);
      vGrad.addColorStop(0, rgbStr(col, 0.76));
      vGrad.addColorStop(0.28, rgbStr(hotCol, 0.94));
      vGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.98)');
      vGrad.addColorStop(0.72, rgbStr(hotCol, 0.94));
      vGrad.addColorStop(1, rgbStr(col, 0.76));
      oCtx.strokeStyle = vGrad;
      oCtx.lineWidth = barW;
      oCtx.beginPath();
      oCtx.moveTo(x, -halfH);
      oCtx.lineTo(x, halfH);
      oCtx.stroke();

      // Layer C: Fine white-hot inner plasma filament
      oCtx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
      oCtx.lineWidth = Math.max(1.3, barW * 0.26);
      oCtx.beginPath();
      oCtx.moveTo(x, -halfH * 0.78);
      oCtx.lineTo(x, halfH * 0.78);
      oCtx.stroke();

      // Tip starlight glints on strong peaks
      if (val > 0.42) {
        const sparkR = Math.max(1.5, barW * 0.26) * (0.7 + val * 0.5);
        drawNeonOrb(oCtx, x, -halfH - barW * 0.75, sparkR, col, 0.72 * val);
        drawNeonOrb(oCtx, x, halfH + barW * 0.75, sparkR, col, 0.52 * val);
      }
    }
  } else if (style === 'dot_halftone') {
    // 3. 3D Luminous Neon Orb Matrix with Plasma Center Spine & Halo Tips
    const cols = 48;
    const stepX = spanW / cols;
    const maxHalfH = h * 0.165;
    const dotStepY = Math.max(5.2, 7.6 * scaleFactor);

    drawHorizonLaser(oCtx, xStart, xEnd, 0, c1, cMid, c2, scaleFactor, 0.65);

    oCtx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < cols; i++) {
      const u = i / (cols - 1);
      const val = sampleMusicalSpec(specCol, u, true);
      const col = sampleColor3(c1, cMid, c2, u);
      const hotCol = lerpColor(col, [255, 255, 255], 0.45);
      const halfH = Math.max(
        dotStepY * 0.6,
        Math.pow(val, 1.04) * maxHalfH * taperEnvelope(u)
      );
      const x = xStart + (i + 0.5) * stepX;
      const exactDots = halfH / dotStepY;
      const numDots = Math.max(1, Math.ceil(exactDots));

      for (let d = 0; d <= numDots; d++) {
        const distFrac = d / Math.max(1, numDots);
        const isTip = d === numDots;
        const tipFade = isTip ? Math.max(0.24, exactDots - Math.floor(exactDots) || 1) : 1;
        const r = Math.max(1.4, (3.6 - distFrac * 1.55) * scaleFactor);
        const yOff = d * dotStepY;

        if (isTip) {
          drawNeonOrb(oCtx, x, -yOff, r * 1.1, hotCol, 0.92 * tipFade);
          if (d > 0) drawNeonOrb(oCtx, x, yOff, r * 1.0, hotCol, 0.78 * tipFade);
        } else {
          // Outer soft neon ring + bright inner core
          oCtx.fillStyle = rgbStr(col, (0.34 - distFrac * 0.14) * tipFade);
          oCtx.beginPath();
          oCtx.arc(x, -yOff, r * 1.7, 0, Math.PI * 2);
          if (d > 0) oCtx.arc(x, yOff, r * 1.7, 0, Math.PI * 2);
          oCtx.fill();

          oCtx.fillStyle = rgbStr(distFrac < 0.35 ? hotCol : col, (0.94 - distFrac * 0.34) * tipFade);
          oCtx.beginPath();
          oCtx.arc(x, -yOff, r, 0, Math.PI * 2);
          if (d > 0) oCtx.arc(x, yOff, r, 0, Math.PI * 2);
          oCtx.fill();

          if (distFrac < 0.45) {
            oCtx.fillStyle = `rgba(255, 255, 255, ${(0.82 - distFrac * 1.3) * tipFade})`;
            oCtx.beginPath();
            oCtx.arc(x, -yOff, r * 0.45, 0, Math.PI * 2);
            if (d > 0) oCtx.arc(x, yOff, r * 0.45, 0, Math.PI * 2);
            oCtx.fill();
          }
        }
      }
    }
  } else if (style === 'pixel_grid') {
    // 4. 3D Rounded Glass Neon LED Capsules with Inner Highlights & Floating Peak Glints
    const cols = 46;
    const stepX = spanW / cols;
    const cellW = Math.max(4 * scaleFactor, stepX * 0.66);
    const cellH = Math.max(3.5 * scaleFactor, cellW * 0.62);
    const gapY = Math.max(2.0 * scaleFactor, cellH * 0.38);
    const cellR = Math.max(1.5, cellH * 0.42);
    const maxHalfCells = 8;

    drawHorizonLaser(oCtx, xStart, xEnd, 0, c1, cMid, c2, scaleFactor, 0.55);

    oCtx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < cols; i++) {
      const u = i / (cols - 1);
      const val = sampleMusicalSpec(specCol, u, true);
      const col = sampleColor3(c1, cMid, c2, u);
      const hiCol = lerpColor(col, [255, 255, 255], 0.55);
      const exactCells = Math.max(
        0.5,
        Math.min(maxHalfCells, Math.pow(val, 1.04) * maxHalfCells * taperEnvelope(u))
      );
      const count = Math.max(1, Math.ceil(exactCells));
      const x = xStart + i * stepX + (stepX - cellW) / 2;

      if (count > 1) {
        for (let b = 0; b < count - 1; b++) {
          const offset = b * (cellH + gapY);
          const coreBoost = 1 - b / maxHalfCells;
          // Soft LED outer halo
          oCtx.fillStyle = rgbStr(col, 0.24);
          drawRoundedRect(oCtx, x - cellW * 0.12, -offset - cellH * 0.62, cellW * 1.24, cellH * 1.24, cellR * 1.2);
          oCtx.fill();
          if (b > 0) {
            drawRoundedRect(oCtx, x - cellW * 0.12, offset - cellH * 0.62, cellW * 1.24, cellH * 1.24, cellR * 1.2);
            oCtx.fill();
          }

          // Glass LED body
          oCtx.fillStyle = rgbStr(col, 0.72 + coreBoost * 0.22);
          drawRoundedRect(oCtx, x, -offset - cellH / 2, cellW, cellH, cellR);
          oCtx.fill();
          if (b > 0) {
            drawRoundedRect(oCtx, x, offset - cellH / 2, cellW, cellH, cellR);
            oCtx.fill();
          }

          // Top specular neon filament
          oCtx.fillStyle = `rgba(255, 255, 255, ${0.32 + coreBoost * 0.38})`;
          oCtx.fillRect(x + cellW * 0.18, -offset - cellH * 0.15, cellW * 0.64, Math.max(1, cellH * 0.26));
          if (b > 0) {
            oCtx.fillRect(x + cellW * 0.18, offset - cellH * 0.15, cellW * 0.64, Math.max(1, cellH * 0.26));
          }
        }
      }

      // Radiant white-hot tip LED block
      const tipB = count - 1;
      const tipOffset = tipB * (cellH + gapY);
      const tipAlpha = Math.max(0.24, exactCells - Math.floor(exactCells) || 1);
      oCtx.fillStyle = rgbStr(hiCol, 0.92 * tipAlpha);
      drawRoundedRect(oCtx, x, -tipOffset - cellH / 2, cellW, cellH, cellR);
      oCtx.fill();
      oCtx.fillStyle = `rgba(255, 255, 255, ${0.9 * tipAlpha})`;
      drawRoundedRect(oCtx, x + cellW * 0.16, -tipOffset - cellH * 0.24, cellW * 0.68, cellH * 0.48, cellR * 0.5);
      oCtx.fill();
      if (tipB > 0) {
        oCtx.fillStyle = rgbStr(hiCol, 0.76 * tipAlpha);
        drawRoundedRect(oCtx, x, tipOffset - cellH / 2, cellW, cellH, cellR);
        oCtx.fill();
      }
    }
  } else if (style === 'mesh_ribbon') {
    // 5. True 3D Z-Depth Helical Neon Silk Mesh (Silky Woven Strands + Depth-Sorted Glowing Nodes)
    const strands = 9;
    const pts = 72;
    const maxAmp = h * 0.16;

    const ptX = new Float64Array(pts);
    const ptU = new Float64Array(pts);
    const ptAmp = new Float64Array(pts);
    const ptVal = new Float64Array(pts);
    for (let i = 0; i < pts; i++) {
      const u = i / (pts - 1);
      const val = sampleMusicalSpec(specCol, u, false);
      ptX[i] = xStart + u * spanW;
      ptU[i] = u;
      ptVal[i] = val;
      ptAmp[i] = Math.pow(val, 1.02) * maxAmp * taperEnvelope(u);
    }

    oCtx.globalCompositeOperation = 'lighter';
    const strandList: Array<{
      s: number;
      zAvg: number;
      phase: number;
      coords: Array<[number, number, number]>;
    }> = [];

    for (let s = 0; s < strands; s++) {
      const sFrac = s / (strands - 1);
      const strandPhase = (sFrac - 0.5) * Math.PI * 1.45 + flowPhase * 0.65;
      const coords: Array<[number, number, number]> = [];
      let zSum = 0;
      for (let i = 0; i < pts; i++) {
        const angle = ptU[i] * Math.PI * 3.2 + strandPhase;
        const depth = (Math.cos(angle) + 1) * 0.5; // 0 = far back, 1 = front
        const persp = 0.76 + depth * 0.34;
        const y = Math.sin(angle) * ptAmp[i] * persp;
        coords.push([ptX[i], y, depth]);
        zSum += depth;
      }
      strandList.push({ s, zAvg: zSum / pts, phase: strandPhase, coords });
    }

    // Back-to-front depth sort
    strandList.sort((a, b) => a.zAvg - b.zAvg);

    for (const item of strandList) {
      const isFront = item.zAvg > 0.52;
      const lineAlpha = 0.22 + item.zAvg * 0.62;
      const lw = Math.max(1.1, (1.1 + item.zAvg * 2.1) * scaleFactor);

      // Silky woven neon strand line
      oCtx.beginPath();
      drawSmoothCurve(oCtx, item.coords);
      oCtx.strokeStyle = makeSpanGrad(lineAlpha, true);
      oCtx.lineWidth = lw;
      oCtx.lineCap = 'round';
      oCtx.stroke();

      if (isFront) {
        oCtx.beginPath();
        drawSmoothCurve(oCtx, item.coords);
        oCtx.strokeStyle = `rgba(255, 255, 255, ${0.32 + (item.zAvg - 0.5) * 0.9})`;
        oCtx.lineWidth = Math.max(0.8, lw * 0.36);
        oCtx.stroke();
      }

      // 3D depth-scaled luminous mesh nodes along the strand
      for (let i = 2; i < pts - 2; i += 3) {
        const [nx, ny, depth] = item.coords[i];
        const col = sampleColor3(c1, cMid, c2, ptU[i]);
        const r = Math.max(1.0, (1.1 + depth * 1.9 + ptVal[i] * 1.3) * scaleFactor);
        if (depth > 0.65) {
          drawNeonOrb(oCtx, nx, ny, r, col, 0.55 + depth * 0.42);
        } else {
          oCtx.fillStyle = rgbStr(col, 0.28 + depth * 0.45);
          oCtx.beginPath();
          oCtx.arc(nx, ny, r, 0, Math.PI * 2);
          oCtx.fill();
        }
      }
    }
  } else if (style === 'smooth_osc') {
    // 6. Volumetric Multi-Layer Plasma Oscilloscope (3D Harmonic Neon Tubes + Energy Veil)
    const pts = 88;
    const maxAmp = h * 0.175;
    const primary: Array<[number, number]> = [];
    const echo: Array<[number, number]> = [];
    const subWave: Array<[number, number]> = [];

    for (let i = 0; i < pts; i++) {
      const u = i / (pts - 1);
      const x = xStart + u * spanW;
      const val = sampleMusicalSpec(specCol, u, true);
      const env = Math.pow(val, 1.02) * maxAmp * taperEnvelope(u);
      const cMain =
        Math.sin(u * Math.PI * 4.5 - flowPhase) * 0.78 +
        Math.sin(u * Math.PI * 9.0 + flowPhase * 0.6) * 0.22;
      const cEcho =
        Math.sin(u * Math.PI * 4.5 - flowPhase + 1.05) * 0.72 +
        Math.cos(u * Math.PI * 7.5 - flowPhase * 0.4) * 0.28;
      const cSub = Math.sin(u * Math.PI * 3.0 + flowPhase * 0.75);

      primary.push([x, cMain * env]);
      echo.push([x, -cEcho * env * 0.74]);
      subWave.push([x, cSub * env * 0.46]);
    }

    // Center luminous horizon baseline
    drawHorizonLaser(oCtx, xStart, xEnd, 0, c1, cMid, c2, scaleFactor, 0.55);

    oCtx.globalCompositeOperation = 'lighter';

    // Volumetric translucent plasma veil between primary & echo waves
    const veilGrad = oCtx.createLinearGradient(0, -maxAmp, 0, maxAmp);
    veilGrad.addColorStop(0, rgbStr(c1, 0.34));
    veilGrad.addColorStop(0.5, rgbStr(cMid, 0.06));
    veilGrad.addColorStop(1, rgbStr(c2, 0.30));
    oCtx.beginPath();
    drawSmoothCurve(oCtx, primary, true);
    drawSmoothCurveReverse(oCtx, echo);
    oCtx.closePath();
    oCtx.fillStyle = veilGrad;
    oCtx.fill();

    // Back depth harmonic tube
    strokeNeonTube(
      oCtx,
      subWave,
      makeSpanGrad(0.14, true),
      makeSpanGrad(0.42, true),
      Math.max(2.2, 3.6 * scaleFactor),
      Math.max(0.8, 1.1 * scaleFactor),
      0.38
    );

    // Mid counter-phase neon tube
    strokeNeonTube(
      oCtx,
      echo,
      makeSpanGrad(0.22, true),
      makeSpanGrad(0.76, true),
      Math.max(2.4, 3.8 * scaleFactor),
      Math.max(1.0, 1.4 * scaleFactor),
      0.66
    );

    // Hero front neon plasma tube with bright white-hot core
    strokeNeonTube(
      oCtx,
      primary,
      makeSpanGrad(0.32, true),
      makeSpanGrad(0.98, true),
      Math.max(3.2, 5.2 * scaleFactor),
      Math.max(1.4, 2.2 * scaleFactor),
      0.96
    );

    // Glowing crest energy orbs at peak points
    for (let i = 6; i < pts - 6; i += 9) {
      const [px, py] = primary[i];
      if (Math.abs(py) > maxAmp * 0.22) {
        const u = i / (pts - 1);
        const col = sampleColor3(c1, cMid, c2, u);
        drawNeonOrb(oCtx, px, py, Math.max(2.0, 3.2 * scaleFactor), col, 0.85);
      }
    }
  } else if (style === 'mirror_needles') {
    // 7. Precision Neon Laser Needles with Hot Core & Diamond Starlight Tips
    const count = 78;
    const step = spanW / count;
    const maxHalfH = h * 0.175;
    oCtx.lineCap = 'round';

    drawHorizonLaser(oCtx, xStart, xEnd, 0, c1, cMid, c2, scaleFactor, 0.85);

    oCtx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < count; i++) {
      const u = i / (count - 1);
      const val = sampleMusicalSpec(specCol, u, true);
      const col = sampleColor3(c1, cMid, c2, u);
      const halfH = Math.max(
        3.0 * scaleFactor,
        Math.pow(val, 1.04) * maxHalfH * taperEnvelope(u)
      );
      const x = xStart + (i + 0.5) * step;

      // Soft wide outer laser aura
      oCtx.strokeStyle = rgbStr(col, 0.22);
      oCtx.lineWidth = Math.max(3.6, 6.0 * scaleFactor);
      oCtx.beginPath();
      oCtx.moveTo(x, -halfH);
      oCtx.lineTo(x, halfH);
      oCtx.stroke();

      // Main neon needle beam
      const vGrad = oCtx.createLinearGradient(x, -halfH, x, halfH);
      vGrad.addColorStop(0, rgbStr(col, 0.22));
      vGrad.addColorStop(0.2, rgbStr(col, 0.92));
      vGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.98)');
      vGrad.addColorStop(0.8, rgbStr(col, 0.92));
      vGrad.addColorStop(1, rgbStr(col, 0.22));
      oCtx.strokeStyle = vGrad;
      oCtx.lineWidth = Math.max(1.7, 2.7 * scaleFactor);
      oCtx.beginPath();
      oCtx.moveTo(x, -halfH);
      oCtx.lineTo(x, halfH);
      oCtx.stroke();

      // Fine white-hot center filament
      oCtx.strokeStyle = 'rgba(255, 255, 255, 0.86)';
      oCtx.lineWidth = Math.max(0.9, 1.15 * scaleFactor);
      oCtx.beginPath();
      oCtx.moveTo(x, -halfH * 0.56);
      oCtx.lineTo(x, halfH * 0.56);
      oCtx.stroke();

      // Glowing laser tip beads on energetic columns
      if (val > 0.28) {
        const tipR = Math.max(1.2, (1.3 + val * 1.4) * scaleFactor);
        drawNeonOrb(oCtx, x, -halfH, tipR, col, 0.78 * val);
        drawNeonOrb(oCtx, x, halfH, tipR * 0.88, col, 0.58 * val);
      }
    }
  } else if (style === 'silk_aura') {
    // 8. Dimensional Flowing Neon Aurora Silk Curtain (Volumetric Light Shafts + Glowing Silk Contours)
    const pts = 84;
    const maxHalfH = h * 0.185;
    const topOuter: Array<[number, number]> = [];
    const botOuter: Array<[number, number]> = [];
    const topInner: Array<[number, number]> = [];
    const botInner: Array<[number, number]> = [];

    for (let i = 0; i < pts; i++) {
      const u = i / (pts - 1);
      const x = xStart + u * spanW;
      const val = sampleMusicalSpec(specCol, u, true);
      const ripple = 0.86 + 0.14 * Math.sin(u * Math.PI * 5.0 - flowPhase);
      const halfH = Math.max(
        4 * scaleFactor,
        Math.pow(val, 1.02) * maxHalfH * taperEnvelope(u) * ripple
      );
      topOuter.push([x, -halfH]);
      botOuter.push([x, halfH * 0.92]);
      topInner.push([x, -halfH * 0.56]);
      botInner.push([x, halfH * 0.52]);
    }

    oCtx.globalCompositeOperation = 'lighter';

    // Layer A: Volumetric vertical aurora shimmer veil
    const outerGrad = oCtx.createLinearGradient(0, -maxHalfH, 0, maxHalfH);
    outerGrad.addColorStop(0, rgbStr(c1, 0.04));
    outerGrad.addColorStop(0.24, rgbStr(c1, 0.34));
    outerGrad.addColorStop(0.5, rgbStr(lerpColor(cMid, [255, 255, 255], 0.35), 0.52));
    outerGrad.addColorStop(0.76, rgbStr(c2, 0.32));
    outerGrad.addColorStop(1, rgbStr(c2, 0.04));
    oCtx.beginPath();
    drawSmoothCurve(oCtx, topOuter, true);
    drawSmoothCurveReverse(oCtx, botOuter);
    oCtx.closePath();
    oCtx.fillStyle = outerGrad;
    oCtx.fill();

    // Layer B: Fine vertical silk light threads inside the aurora curtain
    oCtx.lineCap = 'round';
    oCtx.lineWidth = Math.max(1.2, 1.9 * scaleFactor);
    for (let i = 1; i < pts - 1; i += 2) {
      const u = i / (pts - 1);
      const col = sampleColor3(c1, cMid, c2, u);
      const x = topOuter[i][0];
      const yT = topOuter[i][1];
      const yB = botOuter[i][1];
      const shaftG = oCtx.createLinearGradient(x, yT, x, yB);
      shaftG.addColorStop(0, rgbStr(col, 0));
      shaftG.addColorStop(0.5, rgbStr(lerpColor(col, [255, 255, 255], 0.45), 0.38));
      shaftG.addColorStop(1, rgbStr(col, 0));
      oCtx.strokeStyle = shaftG;
      oCtx.beginPath();
      oCtx.moveTo(x, yT);
      oCtx.lineTo(x, yB);
      oCtx.stroke();
    }

    // Layer C: Inner luminous silk core band
    const innerGrad = oCtx.createLinearGradient(0, -maxHalfH * 0.56, 0, maxHalfH * 0.56);
    innerGrad.addColorStop(0, rgbStr(c1, 0.14));
    innerGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.58)');
    innerGrad.addColorStop(1, rgbStr(c2, 0.14));
    oCtx.beginPath();
    drawSmoothCurve(oCtx, topInner, true);
    drawSmoothCurveReverse(oCtx, botInner);
    oCtx.closePath();
    oCtx.fillStyle = innerGrad;
    oCtx.fill();

    // Layer D: Glowing silk edge neon filaments on upper & lower crests
    strokeNeonTube(
      oCtx,
      topOuter,
      makeSpanGrad(0.28, true),
      makeSpanGrad(0.95, true),
      Math.max(2.2, 3.4 * scaleFactor),
      Math.max(1.0, 1.5 * scaleFactor),
      0.92
    );
    strokeNeonTube(
      oCtx,
      botOuter,
      makeSpanGrad(0.22, true),
      makeSpanGrad(0.78, true),
      Math.max(1.8, 2.8 * scaleFactor),
      Math.max(0.8, 1.2 * scaleFactor),
      0.76
    );
    drawHorizonLaser(oCtx, xStart, xEnd, 0, c1, cMid, c2, scaleFactor, 0.85);
  } else if (style === 'prism_peaks') {
    // 9. Prismatic Crystal Neon Glass Capsules with Refractive Core & Sparkles
    const count = 37;
    const step = spanW / count;
    const barW = Math.max(6 * scaleFactor, step * 0.60);
    const maxHalfH = h * 0.185;
    oCtx.lineCap = 'round';

    const coreCol = lerpColor(c1, [255, 255, 255], 0.42);
    drawHorizonLaser(oCtx, xStart, xEnd, 0, c1, cMid, c2, scaleFactor, 0.62);

    oCtx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < count; i++) {
      const u = i / (count - 1);
      const val = sampleMusicalSpec(specCol, u, true);
      const halfH = Math.max(
        barW * 0.46,
        Math.pow(val, 1.04) * maxHalfH * taperEnvelope(u)
      );
      const x = xStart + (i + 0.5) * step;

      // Soft prismatic halo jacket
      oCtx.strokeStyle = rgbStr(cMid, 0.20);
      oCtx.lineWidth = barW * 1.85;
      oCtx.beginPath();
      oCtx.moveTo(x, -halfH * 1.04);
      oCtx.lineTo(x, halfH * 1.04);
      oCtx.stroke();

      // Main 3-color prismatic crystal capsule
      const vGrad = oCtx.createLinearGradient(x, -halfH, x, halfH);
      vGrad.addColorStop(0, rgbStr(c2, 0.82));
      vGrad.addColorStop(0.24, rgbStr(cMid, 0.94));
      vGrad.addColorStop(0.5, rgbStr(coreCol, 1.0));
      vGrad.addColorStop(0.76, rgbStr(cMid, 0.94));
      vGrad.addColorStop(1, rgbStr(c2, 0.82));
      oCtx.strokeStyle = vGrad;
      oCtx.lineWidth = barW;
      oCtx.beginPath();
      oCtx.moveTo(x, -halfH);
      oCtx.lineTo(x, halfH);
      oCtx.stroke();

      // Internal white-hot glass refraction spine
      oCtx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      oCtx.lineWidth = Math.max(1.4, barW * 0.24);
      oCtx.beginPath();
      oCtx.moveTo(x, -halfH * 0.72);
      oCtx.lineTo(x, halfH * 0.72);
      oCtx.stroke();

      // Floating prism glints on strong beats
      if (val > 0.48) {
        const glintY = halfH + (7 + val * 12) * scaleFactor;
        drawNeonOrb(oCtx, x, -glintY, Math.max(1.5, barW * 0.2), c1, 0.75 * val);
      }
    }
  } else if (style === 'brush_spectrum') {
    // 10. Ethereal Neon Brushstroke Ribbon (Feathered Luminous Strokes + Flowing Energy Spine)
    const count = 96;
    const step = spanW / count;
    const maxHalfH = h * 0.17;
    const topPts: Array<[number, number]> = [];
    const botPts: Array<[number, number]> = [];

    oCtx.globalCompositeOperation = 'lighter';
    oCtx.lineCap = 'round';

    for (let i = 0; i < count; i++) {
      const u = i / (count - 1);
      const val = sampleMusicalSpec(specCol, u, false);
      const col = sampleColor3(c1, cMid, c2, u);
      const organicJitter = 0.84 + 0.16 * Math.sin(i * 1.9 + flowPhase * 0.8);
      const halfH = Math.max(
        3 * scaleFactor,
        Math.pow(val, 1.04) * maxHalfH * taperEnvelope(u) * organicJitter
      );
      const x = xStart + (i + 0.5) * step;
      topPts.push([x, -halfH]);
      botPts.push([x, halfH]);

      // Feathered painterly neon bristle stroke
      const vGrad = oCtx.createLinearGradient(x, -halfH, x, halfH);
      vGrad.addColorStop(0, rgbStr(col, 0));
      vGrad.addColorStop(0.24, rgbStr(col, 0.52));
      vGrad.addColorStop(0.5, rgbStr(lerpColor(col, [255, 255, 255], 0.52), 0.94));
      vGrad.addColorStop(0.76, rgbStr(col, 0.52));
      vGrad.addColorStop(1, rgbStr(col, 0));
      oCtx.strokeStyle = vGrad;
      oCtx.lineWidth = Math.max(2.2, step * 1.25);
      oCtx.beginPath();
      oCtx.moveTo(x, -halfH);
      oCtx.lineTo(x, halfH);
      oCtx.stroke();
    }

    // Flowing glowing neon contours tracing the upper & lower brush envelope
    strokeNeonTube(
      oCtx,
      topPts,
      makeSpanGrad(0.22, true),
      makeSpanGrad(0.82, true),
      Math.max(1.8, 2.6 * scaleFactor),
      Math.max(0.8, 1.1 * scaleFactor),
      0.84
    );
    strokeNeonTube(
      oCtx,
      botPts,
      makeSpanGrad(0.18, true),
      makeSpanGrad(0.68, true),
      Math.max(1.6, 2.2 * scaleFactor),
      Math.max(0.7, 0.95 * scaleFactor),
      0.66
    );
    drawHorizonLaser(oCtx, xStart, xEnd, 0, c1, cMid, c2, scaleFactor, 0.72);
  } else if (style === 'harmonic_waves') {
    // 11. 3D Layered Translucent Glass Harmonic Ribbons (Additive Neon Depth + White-Hot Edges)
    const pts = 76;
    const maxAmp = h * 0.17;
    const bands = [
      { bandOffset: 0.5, bandScale: 0.45, dir: 1, col: c2, fillAlpha: 0.30, depth: 0.75, phaseMul: -0.7 },
      { bandOffset: 0.25, bandScale: 0.5, dir: -1, col: cMid, fillAlpha: 0.34, depth: 0.88, phaseMul: 0.85 },
      { bandOffset: 0.0, bandScale: 0.45, dir: 1, col: c1, fillAlpha: 0.38, depth: 1.0, phaseMul: 1.1 },
    ];

    drawHorizonLaser(oCtx, xStart, xEnd, 0, c1, cMid, c2, scaleFactor, 0.58);
    oCtx.globalCompositeOperation = 'lighter';

    for (const b of bands) {
      const top: Array<[number, number]> = [];
      const bot: Array<[number, number]> = [];
      for (let i = 0; i < pts; i++) {
        const u = i / (pts - 1);
        const x = xStart + u * spanW;
        const dist = Math.abs(u - 0.5) * 2;
        const subBandU = Math.min(0.95, b.bandOffset + (1 - dist) * b.bandScale);
        const val = sampleSpec(specCol, subBandU);
        const swell = 0.86 + 0.14 * Math.sin(u * Math.PI * 3.5 + flowPhase * b.phaseMul);
        const amp = Math.pow(val, 1.03) * maxAmp * taperEnvelope(u) * swell * b.depth;
        top.push([x, b.dir * amp]);
        bot.push([x, -b.dir * amp * 0.58]);
      }

      const grad = oCtx.createLinearGradient(0, b.dir * maxAmp, 0, -b.dir * maxAmp * 0.6);
      grad.addColorStop(0, rgbStr(lerpColor(b.col, [255, 255, 255], 0.2), b.fillAlpha));
      grad.addColorStop(0.55, rgbStr(b.col, b.fillAlpha * 0.28));
      grad.addColorStop(1, rgbStr(b.col, b.fillAlpha * 0.65));

      oCtx.beginPath();
      drawSmoothCurve(oCtx, top, true);
      drawSmoothCurveReverse(oCtx, bot);
      oCtx.closePath();
      oCtx.fillStyle = grad;
      oCtx.fill();

      strokeNeonTube(
        oCtx,
        top,
        rgbStr(b.col, 0.26 * b.depth),
        rgbStr(lerpColor(b.col, [255, 255, 255], 0.22), 0.94 * b.depth),
        Math.max(2.2, 3.2 * scaleFactor * b.depth),
        Math.max(1.0, 1.5 * scaleFactor * b.depth),
        0.88 * b.depth
      );

      // Subtle glowing lower rim for true 3D glass ribbon edge
      oCtx.beginPath();
      drawSmoothCurve(oCtx, bot);
      oCtx.strokeStyle = rgbStr(b.col, 0.42 * b.depth);
      oCtx.lineWidth = Math.max(1.2, 1.6 * scaleFactor);
      oCtx.stroke();
    }
  } else if (style === 'dot_mountains') {
    // 12. Volumetric Neon Laser Waveform + Starlight Bokeh + Depth Echo
    const maxAmp = h * 0.185;
    oCtx.globalCompositeOperation = 'lighter';

    // Layer A: Soft multi-ring luminous out-of-focus bokeh orbs
    const bokehCount = 22;
    for (let b = 0; b < bokehCount; b++) {
      const bu = (b + 0.5) / bokehCount;
      const bVal = sampleMusicalSpec(specCol, bu, true);
      const bx = xStart + bu * spanW;
      const by = Math.sin(b * 2.3 + flowPhase * 0.25) * maxAmp * 0.52;
      const br = (10 + (b % 4) * 7.5) * scaleFactor * (0.8 + bVal * 0.45);
      const bCol = sampleColor3(c1, cMid, c2, bu);

      oCtx.fillStyle = rgbStr(bCol, 0.06 + bVal * 0.14);
      oCtx.beginPath();
      oCtx.arc(bx, by, br, 0, Math.PI * 2);
      oCtx.fill();

      oCtx.strokeStyle = rgbStr(lerpColor(bCol, [255, 255, 255], 0.35), 0.12 + bVal * 0.20);
      oCtx.lineWidth = Math.max(1.0, 1.5 * scaleFactor);
      oCtx.beginPath();
      oCtx.arc(bx, by, br * 0.88, 0, Math.PI * 2);
      oCtx.stroke();
    }

    // Layer B: Luminous horizontal center laser beam + center energy flare
    drawHorizonLaser(oCtx, xStart, xEnd, 0, c1, cMid, c2, scaleFactor, 0.98);
    drawNeonOrb(oCtx, 0, 0, (4.5 + smoothPunch * 4.5) * scaleFactor, cMid, 0.72);

    // Layer C: Main laser waveform + dimensional mirrored echo wave
    const pts = 96;
    const waveCoords: Array<[number, number]> = [];
    const echoCoords: Array<[number, number]> = [];
    for (let i = 0; i < pts; i++) {
      const u = i / (pts - 1);
      const x = xStart + u * spanW;
      const val = sampleMusicalSpec(specCol, u, true);
      const carrier = Math.sin(i * 1.48) * 0.74 + Math.cos(i * 0.76) * 0.26;
      const y = carrier * Math.pow(val, 1.04) * maxAmp * taperEnvelope(u);
      waveCoords.push([x, y]);
      echoCoords.push([x, -y * 0.48]);

      // Vertical volumetric light flare on active peaks
      if (Math.abs(y) > maxAmp * 0.18) {
        const flareH = Math.abs(y) * 1.38;
        const flareCol = sampleColor3(c1, cMid, c2, u);
        const fGrad = oCtx.createLinearGradient(x, -flareH, x, flareH);
        fGrad.addColorStop(0, rgbStr(flareCol, 0));
        fGrad.addColorStop(0.5, rgbStr(lerpColor(flareCol, [255, 255, 255], 0.45), 0.34));
        fGrad.addColorStop(1, rgbStr(flareCol, 0));
        oCtx.strokeStyle = fGrad;
        oCtx.lineWidth = Math.max(1.4, 2.2 * scaleFactor);
        oCtx.beginPath();
        oCtx.moveTo(x, -flareH);
        oCtx.lineTo(x, flareH);
        oCtx.stroke();
      }
    }

    // Translucent energy veil connecting wave to center laser
    const fillG = oCtx.createLinearGradient(0, -maxAmp, 0, maxAmp);
    fillG.addColorStop(0, rgbStr(c1, 0.28));
    fillG.addColorStop(0.5, rgbStr(cMid, 0.04));
    fillG.addColorStop(1, rgbStr(c2, 0.24));
    oCtx.beginPath();
    oCtx.moveTo(xStart, 0);
    drawSmoothCurve(oCtx, waveCoords, false);
    oCtx.lineTo(xEnd, 0);
    oCtx.closePath();
    oCtx.fillStyle = fillG;
    oCtx.fill();

    // Soft mirrored echo laser
    strokeNeonTube(
      oCtx,
      echoCoords,
      makeSpanGrad(0.14, true),
      makeSpanGrad(0.46, true),
      Math.max(1.8, 2.6 * scaleFactor),
      Math.max(0.7, 1.0 * scaleFactor),
      0.45
    );

    // Hero laser waveform tube
    strokeNeonTube(
      oCtx,
      waveCoords,
      makeSpanGrad(0.34, true),
      makeSpanGrad(0.98, true),
      Math.max(3.2, 5.0 * scaleFactor),
      Math.max(1.3, 2.0 * scaleFactor),
      0.98
    );

    // Layer D: 4-Point Starlight Sparkles with white-hot cores
    const sparkCount = 42;
    for (let s = 0; s < sparkCount; s++) {
      const su = (s + 0.3) / sparkCount;
      const sx = xStart + su * spanW;
      const sVal = sampleMusicalSpec(specCol, su, true);
      const sy = Math.sin(s * 3.7 + flowPhase * 0.35) * maxAmp * (0.08 + sVal * 0.58) * taperEnvelope(su);
      const sr = Math.max(1.3, (1.3 + sVal * 2.4) * scaleFactor);
      const sCol = sampleColor3(c1, cMid, c2, su);
      drawNeonOrb(oCtx, sx, sy, sr, sCol, 0.45 + sVal * 0.55);

      if (sVal > 0.45) {
        // Delicate cross starlight glint
        const arm = sr * 3.4;
        oCtx.strokeStyle = `rgba(255, 255, 255, ${0.42 * sVal})`;
        oCtx.lineWidth = Math.max(0.8, 1.0 * scaleFactor);
        oCtx.beginPath();
        oCtx.moveTo(sx - arm, sy);
        oCtx.lineTo(sx + arm, sy);
        oCtx.moveTo(sx, sy - arm);
        oCtx.lineTo(sx, sy + arm);
        oCtx.stroke();
      }
    }
  } else if (style === 'double_flame') {
    // 13. Glowing Rounded Neon LED Matrix with Center Plasma Divider & Radiant Peak Tips
    const cols = 50;
    const stepX = spanW / cols;
    const cellW = Math.max(3.6 * scaleFactor, stepX * 0.68);
    const cellH = Math.max(3.4 * scaleFactor, cellW * 0.80);
    const gapY = Math.max(1.8 * scaleFactor, cellH * 0.32);
    const centerGap = Math.max(6.5 * scaleFactor, cellH * 1.15);
    const cellR = Math.max(1.4, cellH * 0.36);
    const maxHalfRows = 10;

    // Glowing plasma divider beam right through the center gap
    drawHorizonLaser(oCtx, xStart, xEnd, 0, c1, cMid, c2, scaleFactor, 0.88);

    const rowCols: Array<[number, number, number]> = new Array(maxHalfRows);
    const rowTopFill: string[] = new Array(maxHalfRows);
    const rowBotFill: string[] = new Array(maxHalfRows);
    const rowYTop = new Float64Array(maxHalfRows);
    const rowYBot = new Float64Array(maxHalfRows);
    for (let r = 0; r < maxHalfRows; r++) {
      const vFrac = r / Math.max(1, maxHalfRows - 1);
      const rc = sampleColor3(c1, cMid, c2, vFrac);
      rowCols[r] = rc;
      rowTopFill[r] = rgbStr(rc, 0.94);
      rowBotFill[r] = rgbStr(rc, 0.78);
      rowYTop[r] = -centerGap / 2 - (r + 1) * cellH - r * gapY;
      rowYBot[r] = centerGap / 2 + r * (cellH + gapY);
    }

    const colX = new Float64Array(cols);
    const colRows = new Uint8Array(cols);
    const colTipAlpha = new Float32Array(cols);
    for (let i = 0; i < cols; i++) {
      const u = i / (cols - 1);
      const val = sampleMusicalSpec(specCol, u, false);
      const exactRows = Math.max(
        0.5,
        Math.min(maxHalfRows, Math.pow(val, 1.04) * maxHalfRows * taperEnvelope(u))
      );
      colX[i] = xStart + i * stepX + (stepX - cellW) / 2;
      colRows[i] = Math.max(1, Math.ceil(exactRows));
      colTipAlpha[i] = Math.max(0.22, exactRows - Math.floor(exactRows) || 1);
    }

    oCtx.globalCompositeOperation = 'lighter';
    for (let r = 0; r < maxHalfRows; r++) {
      const yTop = rowYTop[r];
      const yBot = rowYBot[r];
      oCtx.fillStyle = rowTopFill[r];
      for (let i = 0; i < cols; i++) {
        if (r < colRows[i] - 1) {
          drawRoundedRect(oCtx, colX[i], yTop, cellW, cellH, cellR);
          oCtx.fill();
        }
      }
      oCtx.fillStyle = rowBotFill[r];
      for (let i = 0; i < cols; i++) {
        if (r < colRows[i] - 1) {
          drawRoundedRect(oCtx, colX[i], yBot, cellW, cellH, cellR);
          oCtx.fill();
        }
      }
      // Subtle specular glass core on inner half of matrix
      if (r < 5) {
        oCtx.fillStyle = `rgba(255, 255, 255, ${0.42 - r * 0.06})`;
        for (let i = 0; i < cols; i++) {
          if (r < colRows[i] - 1) {
            oCtx.fillRect(colX[i] + cellW * 0.2, yTop + cellH * 0.34, cellW * 0.6, Math.max(1, cellH * 0.28));
            oCtx.fillRect(colX[i] + cellW * 0.2, yBot + cellH * 0.34, cellW * 0.6, Math.max(1, cellH * 0.28));
          }
        }
      }
    }

    // White-hot radiant tip capsules
    for (let i = 0; i < cols; i++) {
      const r = colRows[i] - 1;
      const tipAlpha = colTipAlpha[i];
      const rc = lerpColor(rowCols[r], [255, 255, 255], 0.45);
      oCtx.fillStyle = rgbStr(rc, 0.96 * tipAlpha);
      drawRoundedRect(oCtx, colX[i], rowYTop[r], cellW, cellH, cellR);
      oCtx.fill();
      oCtx.fillStyle = `rgba(255, 255, 255, ${0.92 * tipAlpha})`;
      drawRoundedRect(oCtx, colX[i] + cellW * 0.16, rowYTop[r] + cellH * 0.24, cellW * 0.68, cellH * 0.52, cellR * 0.5);
      oCtx.fill();

      oCtx.fillStyle = rgbStr(rc, 0.80 * tipAlpha);
      drawRoundedRect(oCtx, colX[i], rowYBot[r], cellW, cellH, cellR);
      oCtx.fill();
    }
  } else if (style === 'triple_sine') {
    // 14. 3D Intertwined Neon Plasma Ribbons (Depth-Layered Glowing Bands + White-Hot Filaments)
    const pts = 84;
    const maxAmp = h * 0.16;
    const ribbons = [
      { phase: 4.2, speed: -0.75, bandShift: 0.52, col: c2, lw: 3.4, depth: 0.78 },
      { phase: 2.1, speed: 0.95, bandShift: 0.26, col: cMid, lw: 3.8, depth: 0.90 },
      { phase: 0.0, speed: 1.25, bandShift: 0.0, col: c1, lw: 4.4, depth: 1.0 },
    ];

    drawHorizonLaser(oCtx, xStart, xEnd, 0, c1, cMid, c2, scaleFactor, 0.52);
    oCtx.globalCompositeOperation = 'lighter';

    for (const r of ribbons) {
      const coords: Array<[number, number]> = [];
      const shadowCoords: Array<[number, number]> = [];
      for (let i = 0; i < pts; i++) {
        const u = i / (pts - 1);
        const x = xStart + u * spanW;
        const bandU = Math.min(0.95, u * 0.48 + r.bandShift);
        const val = sampleSpec(specCol, bandU);
        const amp = Math.pow(val, 1.02) * maxAmp * taperEnvelope(u) * r.depth;
        const y = Math.sin(u * Math.PI * 4.2 + r.phase - flowPhase * r.speed) * amp;
        const yShadow = Math.sin(u * Math.PI * 4.2 + r.phase - flowPhase * r.speed - 0.38) * amp * 0.62;
        coords.push([x, y]);
        shadowCoords.push([x, yShadow]);
      }

      // Silky translucent neon ribbon veil between main strand and trailing harmonic shadow
      const veilGrad = oCtx.createLinearGradient(0, -maxAmp, 0, maxAmp);
      veilGrad.addColorStop(0, rgbStr(r.col, 0.24 * r.depth));
      veilGrad.addColorStop(0.5, rgbStr(r.col, 0.05 * r.depth));
      veilGrad.addColorStop(1, rgbStr(r.col, 0.24 * r.depth));
      oCtx.beginPath();
      drawSmoothCurve(oCtx, coords, true);
      drawSmoothCurveReverse(oCtx, shadowCoords);
      oCtx.closePath();
      oCtx.fillStyle = veilGrad;
      oCtx.fill();

      // 3-pass Neon Tube stroke with white-hot core
      strokeNeonTube(
        oCtx,
        coords,
        rgbStr(r.col, 0.28 * r.depth),
        rgbStr(lerpColor(r.col, [255, 255, 255], 0.22), 0.96 * r.depth),
        Math.max(2.4, r.lw * scaleFactor),
        Math.max(1.0, r.lw * 0.42 * scaleFactor),
        0.92 * r.depth
      );

      // Luminous harmonic nodes on front ribbon peaks
      if (r.depth >= 0.98) {
        for (let i = 8; i < pts - 8; i += 12) {
          if (Math.abs(coords[i][1]) > maxAmp * 0.2) {
            drawNeonOrb(oCtx, coords[i][0], coords[i][1], Math.max(1.8, 2.8 * scaleFactor), r.col, 0.85);
          }
        }
      }
    }
  } else if (style === 'seismic_line') {
    // 15. Neon Glass Equalizer with Floating Plasma Peak Caps & Glossy Liquid Reflection
    const count = 20;
    const step = spanW / count;
    const barW = Math.max(7 * scaleFactor, step * 0.58);
    const capH = Math.max(3.6 * scaleFactor, barW * 0.16);
    const maxBarH = h * 0.17;
    const barR = Math.max(2.2, barW * 0.24);
    const lineGap = Math.max(2.5, 3.5 * scaleFactor);

    oCtx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < count; i++) {
      const u = i / (count - 1);
      const val = sampleMusicalSpec(specCol, u, true);
      const col = sampleColor3(c1, cMid, c2, u);
      const hotCol = lerpColor(col, [255, 255, 255], 0.45);
      const barH = Math.max(
        5 * scaleFactor,
        Math.pow(val, 1.04) * maxBarH * taperEnvelope(u)
      );
      const capGap = Math.max(6 * scaleFactor, (6 + val * 15) * scaleFactor);
      const x = xStart + i * step + (step - barW) / 2;
      const yTop = -lineGap - barH;

      // Soft outer neon halo behind bar
      oCtx.fillStyle = rgbStr(col, 0.18);
      drawRoundedRect(oCtx, x - barW * 0.16, yTop - barW * 0.12, barW * 1.32, barH + barW * 0.12, barR * 1.3);
      oCtx.fill();

      // Main neon glass bar
      const barGrad = oCtx.createLinearGradient(0, yTop, 0, -lineGap);
      barGrad.addColorStop(0, rgbStr(hotCol, 0.98));
      barGrad.addColorStop(0.45, rgbStr(col, 0.92));
      barGrad.addColorStop(1, rgbStr(col, 0.62));
      oCtx.fillStyle = barGrad;
      drawRoundedRect(oCtx, x, yTop, barW, barH, barR);
      oCtx.fill();

      // White-hot inner glass tube filament
      const coreW = Math.max(1.5, barW * 0.22);
      const coreG = oCtx.createLinearGradient(0, yTop, 0, -lineGap);
      coreG.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
      coreG.addColorStop(0.7, 'rgba(255, 255, 255, 0.24)');
      coreG.addColorStop(1, 'rgba(255, 255, 255, 0.04)');
      oCtx.fillStyle = coreG;
      drawRoundedRect(oCtx, x + (barW - coreW) * 0.5, yTop + barR * 0.4, coreW, Math.max(2, barH - barR * 0.8), coreW * 0.5);
      oCtx.fill();

      // Soft vertical energy tether to floating cap
      const capY = yTop - capGap - capH;
      const tetherG = oCtx.createLinearGradient(0, capY + capH, 0, yTop);
      tetherG.addColorStop(0, rgbStr(hotCol, 0.36));
      tetherG.addColorStop(1, rgbStr(col, 0));
      oCtx.fillStyle = tetherG;
      oCtx.fillRect(x + barW * 0.36, capY + capH, barW * 0.28, capGap);

      // Upper floating plasma peak-hold cap
      oCtx.fillStyle = rgbStr(hotCol, 0.96);
      drawRoundedRect(oCtx, x, capY, barW, capH, capH * 0.5);
      oCtx.fill();
      oCtx.fillStyle = 'rgba(255, 255, 255, 0.96)';
      drawRoundedRect(oCtx, x + barW * 0.14, capY + capH * 0.24, barW * 0.72, capH * 0.52, capH * 0.26);
      oCtx.fill();

      // Lower mirrored water reflection bar
      const reflBarH = barH * 0.82;
      const reflGrad = oCtx.createLinearGradient(0, lineGap, 0, lineGap + reflBarH);
      reflGrad.addColorStop(0, rgbStr(col, 0.44));
      reflGrad.addColorStop(0.55, rgbStr(col, 0.14));
      reflGrad.addColorStop(1, rgbStr(col, 0));
      oCtx.fillStyle = reflGrad;
      drawRoundedRect(oCtx, x, lineGap, barW, reflBarH, barR);
      oCtx.fill();

      // Lower mirrored floating peak cap
      oCtx.fillStyle = rgbStr(col, 0.28);
      drawRoundedRect(oCtx, x, lineGap + reflBarH + capGap * 0.82, barW, capH, capH * 0.5);
      oCtx.fill();
    }

    // Continuous luminous horizon laser stage line
    drawHorizonLaser(oCtx, xStart - step * 0.2, xEnd + step * 0.2, 0, c1, cMid, c2, scaleFactor, 1.0);
    drawNeonOrb(oCtx, 0, 0, (3.2 + smoothPunch * 3.0) * scaleFactor, cMid, 0.65);
  } else if (style === 'dj_dual_deck') {
    // 16. DJ Holographic Dual-Deck Neon Waves (Outer Ghost Aura + Stereo Plasma Fills + Cue Laser)
    const pts = 88;
    const maxAmp = h * 0.165;
    const phase = framePhase * 0.036;
    const topDeck: Array<[number, number]> = [];
    const botDeck: Array<[number, number]> = [];
    const topGhost: Array<[number, number]> = [];
    const botGhost: Array<[number, number]> = [];

    for (let i = 0; i < pts; i++) {
      const u = i / (pts - 1);
      const x = xStart + u * spanW;
      const val = sampleMusicalSpec(specCol, u, true);
      const waveMotion = 0.84 + 0.16 * Math.sin(u * Math.PI * 3.2 - phase);
      const ghostMotion = 0.84 + 0.16 * Math.sin(u * Math.PI * 3.2 - phase + 0.85);
      const amp = Math.pow(val, 1.02) * maxAmp * taperEnvelope(u) * waveMotion;
      const gAmp = Math.pow(val, 1.02) * maxAmp * 1.18 * taperEnvelope(u) * ghostMotion;
      topDeck.push([x, -amp]);
      botDeck.push([x, amp * 0.86]);
      topGhost.push([x, -gAmp]);
      botGhost.push([x, gAmp * 0.84]);
    }

    oCtx.globalCompositeOperation = 'lighter';

    // Outer holographic ghost contour for 3D depth separation
    oCtx.beginPath();
    drawSmoothCurve(oCtx, topGhost);
    oCtx.strokeStyle = makeSpanGrad(0.28, true);
    oCtx.lineWidth = Math.max(1.5, 2.2 * scaleFactor);
    oCtx.stroke();

    oCtx.beginPath();
    drawSmoothCurve(oCtx, botGhost);
    oCtx.strokeStyle = makeSpanGrad(0.22, true);
    oCtx.lineWidth = Math.max(1.3, 1.9 * scaleFactor);
    oCtx.stroke();

    // Upper stereo deck translucent neon fill
    const topFill = oCtx.createLinearGradient(0, -maxAmp, 0, 0);
    topFill.addColorStop(0, rgbStr(c1, 0.62));
    topFill.addColorStop(0.55, rgbStr(cMid, 0.24));
    topFill.addColorStop(1, rgbStr(cMid, 0.06));
    oCtx.beginPath();
    oCtx.moveTo(xStart, 0);
    drawSmoothCurve(oCtx, topDeck, false);
    oCtx.lineTo(xEnd, 0);
    oCtx.closePath();
    oCtx.fillStyle = topFill;
    oCtx.fill();

    // Lower stereo deck translucent neon fill
    const botFill = oCtx.createLinearGradient(0, 0, 0, maxAmp);
    botFill.addColorStop(0, rgbStr(cMid, 0.06));
    botFill.addColorStop(0.45, rgbStr(cMid, 0.22));
    botFill.addColorStop(1, rgbStr(c2, 0.56));
    oCtx.beginPath();
    oCtx.moveTo(xStart, 0);
    drawSmoothCurve(oCtx, botDeck, false);
    oCtx.lineTo(xEnd, 0);
    oCtx.closePath();
    oCtx.fillStyle = botFill;
    oCtx.fill();

    // Full 3-pass Neon Tube contours on both decks
    strokeNeonTube(
      oCtx,
      topDeck,
      makeSpanGrad(0.30, true),
      makeSpanGrad(0.98, true),
      Math.max(2.6, 3.8 * scaleFactor),
      Math.max(1.1, 1.6 * scaleFactor),
      0.95
    );
    strokeNeonTube(
      oCtx,
      botDeck,
      makeSpanGrad(0.24, true),
      makeSpanGrad(0.84, true),
      Math.max(2.2, 3.2 * scaleFactor),
      Math.max(0.9, 1.3 * scaleFactor),
      0.80
    );

    // Crisp luminous center DJ cue laser + center beat flare
    drawHorizonLaser(oCtx, xStart, xEnd, 0, c1, cMid, c2, scaleFactor, 0.96);
    drawNeonOrb(oCtx, 0, 0, (3.6 + smoothPunch * 3.8) * scaleFactor, cMid, 0.78);
  } else if (style === 'dj_club_eq') {
    // 17. DJ Velvet Neon Tube Club Equalizer with Glowing Halo Orbs & Stage Floor
    const count = 28;
    const step = spanW / count;
    const barW = Math.max(6.5 * scaleFactor, step * 0.52);
    const maxBarH = h * 0.185;
    const baseY = maxBarH * 0.24;
    oCtx.lineCap = 'round';

    drawHorizonLaser(oCtx, xStart, xEnd, baseY + barW * 0.45, c1, cMid, c2, scaleFactor, 0.76);
    oCtx.globalCompositeOperation = 'lighter';

    for (let i = 0; i < count; i++) {
      const u = i / (count - 1);
      const val = sampleMusicalSpec(specCol, u, true);
      const col = sampleColor3(c1, cMid, c2, u);
      const hiCol = lerpColor(col, [255, 255, 255], 0.54);
      const bh = Math.max(barW * 0.72, Math.pow(val, 1.02) * maxBarH * taperEnvelope(u));
      const x = xStart + (i + 0.5) * step;
      const yTop = baseY - bh;

      // Soft bottom floor reflection fade
      const reflGrad = oCtx.createLinearGradient(x, baseY + barW * 0.5, x, baseY + bh * 0.46);
      reflGrad.addColorStop(0, rgbStr(col, 0.40));
      reflGrad.addColorStop(1, rgbStr(col, 0));
      oCtx.strokeStyle = reflGrad;
      oCtx.lineWidth = barW;
      oCtx.beginPath();
      oCtx.moveTo(x, baseY + barW * 0.55);
      oCtx.lineTo(x, baseY + bh * 0.46);
      oCtx.stroke();

      // Soft wide outer neon glass aura
      oCtx.strokeStyle = rgbStr(col, 0.22);
      oCtx.lineWidth = barW * 1.95;
      oCtx.beginPath();
      oCtx.moveTo(x, baseY);
      oCtx.lineTo(x, yTop);
      oCtx.stroke();

      // Main velvet neon tube body
      const vGrad = oCtx.createLinearGradient(x, yTop, x, baseY);
      vGrad.addColorStop(0, rgbStr(hiCol, 0.98));
      vGrad.addColorStop(0.42, rgbStr(col, 0.94));
      vGrad.addColorStop(1, rgbStr(lerpColor(col, [12, 16, 36], 0.35), 0.70));
      oCtx.strokeStyle = vGrad;
      oCtx.lineWidth = barW;
      oCtx.beginPath();
      oCtx.moveTo(x, baseY);
      oCtx.lineTo(x, yTop);
      oCtx.stroke();

      // White-hot inner neon filament inside each tube
      const coreG = oCtx.createLinearGradient(x, yTop, x, baseY);
      coreG.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
      coreG.addColorStop(0.65, 'rgba(255, 255, 255, 0.32)');
      coreG.addColorStop(1, 'rgba(255, 255, 255, 0.04)');
      oCtx.strokeStyle = coreG;
      oCtx.lineWidth = Math.max(1.5, barW * 0.25);
      oCtx.beginPath();
      oCtx.moveTo(x, baseY - barW * 0.1);
      oCtx.lineTo(x, yTop + barW * 0.05);
      oCtx.stroke();

      // Floating luminous halo orb above each tube
      const orbGap = Math.max(8 * scaleFactor, (8 + val * 14) * scaleFactor);
      const orbR = Math.max(2.2, barW * 0.32);
      drawNeonOrb(oCtx, x, yTop - orbGap, orbR, hiCol, 0.94);
    }
  } else if (style === 'dj_liquid_plasma') {
    // 18. DJ Iridescent 3D Liquid Plasma Aurora (Smooth Dual-Bezier Ribbons + Hot Plasma Crests)
    const pts = 82;
    const maxAmp = h * 0.175;
    const phase = framePhase * 0.032;
    const layers = [
      { speed: 0.65, freq: 4.0, shift: 3.2, bandShift: 0.48, col: c2, alpha: 0.30, depth: 0.80 },
      { speed: -0.78, freq: 3.2, shift: 1.6, bandShift: 0.24, col: cMid, alpha: 0.34, depth: 0.90 },
      { speed: 1.0, freq: 2.5, shift: 0.0, bandShift: 0.0, col: c1, alpha: 0.38, depth: 1.0 },
    ];

    drawHorizonLaser(oCtx, xStart, xEnd, 0, c1, cMid, c2, scaleFactor, 0.62);
    oCtx.globalCompositeOperation = 'lighter';

    for (const lyr of layers) {
      const topPts: Array<[number, number]> = [];
      const botPts: Array<[number, number]> = [];
      for (let i = 0; i < pts; i++) {
        const u = i / (pts - 1);
        const x = xStart + u * spanW;
        const bandU = Math.min(0.95, Math.abs(u - 0.5) * 1.1 + lyr.bandShift);
        const val = sampleSpec(specCol, bandU);
        const swell = 0.74 + 0.26 * Math.sin(u * Math.PI * lyr.freq + phase * lyr.speed + lyr.shift);
        const amp = Math.pow(val, 1.01) * maxAmp * taperEnvelope(u) * swell * lyr.depth;
        topPts.push([x, -amp]);
        botPts.push([x, amp * 0.74]);
      }

      const plasmaG = oCtx.createLinearGradient(0, -maxAmp, 0, maxAmp * 0.78);
      plasmaG.addColorStop(0, rgbStr(lerpColor(lyr.col, [255, 255, 255], 0.24), lyr.alpha));
      plasmaG.addColorStop(0.5, rgbStr(lyr.col, lyr.alpha * 0.22));
      plasmaG.addColorStop(1, rgbStr(lyr.col, lyr.alpha * 0.82));

      oCtx.beginPath();
      drawSmoothCurve(oCtx, topPts, true);
      drawSmoothCurveReverse(oCtx, botPts);
      oCtx.closePath();
      oCtx.fillStyle = plasmaG;
      oCtx.fill();

      // Top glowing plasma crest tube
      strokeNeonTube(
        oCtx,
        topPts,
        rgbStr(lyr.col, 0.26 * lyr.depth),
        rgbStr(lerpColor(lyr.col, [255, 255, 255], 0.28), 0.96 * lyr.depth),
        Math.max(2.2, 3.2 * scaleFactor * lyr.depth),
        Math.max(1.0, 1.45 * scaleFactor * lyr.depth),
        0.92 * lyr.depth
      );

      // Subtle glowing bottom edge
      oCtx.beginPath();
      drawSmoothCurve(oCtx, botPts);
      oCtx.strokeStyle = rgbStr(lyr.col, 0.44 * lyr.depth);
      oCtx.lineWidth = Math.max(1.2, 1.7 * scaleFactor);
      oCtx.stroke();

      // Drifting plasma motes along the hero front wave
      if (lyr.depth >= 0.98) {
        for (let m = 5; m < pts - 5; m += 11) {
          const [mx, my] = topPts[m];
          if (Math.abs(my) > maxAmp * 0.16) {
            drawNeonOrb(oCtx, mx, my - 5 * scaleFactor, Math.max(1.6, 2.5 * scaleFactor), lyr.col, 0.78);
          }
        }
      }
    }
  } else if (style === 'dj_pulse_horizon') {
    // 19. DJ Volumetric Sub-Bass Pulse Dome & Shimmering Neon Lake Reflection
    const pts = 92;
    const maxAmp = h * 0.19;
    const phase = framePhase * 0.028;
    const upperOuter: Array<[number, number]> = [];
    const upper: Array<[number, number]> = [];
    const lower: Array<[number, number]> = [];

    for (let i = 0; i < pts; i++) {
      const u = i / (pts - 1);
      const x = xStart + u * spanW;
      const val = sampleMusicalSpec(specCol, u, true);
      const flow = 0.88 + 0.12 * Math.cos(u * Math.PI * 4.0 - phase);
      const dome = Math.pow(val, 1.02) * maxAmp * taperEnvelope(u) * flow;
      upperOuter.push([x, -dome * 1.18]);
      upper.push([x, -dome]);
      lower.push([x, dome * 0.50]);
    }

    oCtx.globalCompositeOperation = 'lighter';

    // Outer translucent atmospheric dome halo
    const auraDomeG = oCtx.createLinearGradient(0, -maxAmp * 1.18, 0, 0);
    auraDomeG.addColorStop(0, rgbStr(c1, 0.24));
    auraDomeG.addColorStop(1, rgbStr(cMid, 0.02));
    oCtx.beginPath();
    oCtx.moveTo(xStart, 0);
    drawSmoothCurve(oCtx, upperOuter, false);
    oCtx.lineTo(xEnd, 0);
    oCtx.closePath();
    oCtx.fillStyle = auraDomeG;
    oCtx.fill();

    // Main luminous plasma dome
    const skyGrad = oCtx.createLinearGradient(0, -maxAmp, 0, 0);
    skyGrad.addColorStop(0, rgbStr(lerpColor(c1, [255, 255, 255], 0.2), 0.74));
    skyGrad.addColorStop(0.48, rgbStr(cMid, 0.42));
    skyGrad.addColorStop(1, rgbStr(c2, 0.08));
    oCtx.beginPath();
    oCtx.moveTo(xStart, 0);
    drawSmoothCurve(oCtx, upper, false);
    oCtx.lineTo(xEnd, 0);
    oCtx.closePath();
    oCtx.fillStyle = skyGrad;
    oCtx.fill();

    // Mirrored lake reflection fill
    const waterGrad = oCtx.createLinearGradient(0, 0, 0, maxAmp * 0.52);
    waterGrad.addColorStop(0, rgbStr(cMid, 0.44));
    waterGrad.addColorStop(0.6, rgbStr(c2, 0.14));
    waterGrad.addColorStop(1, rgbStr(c2, 0));
    oCtx.beginPath();
    oCtx.moveTo(xStart, 0);
    drawSmoothCurve(oCtx, lower, false);
    oCtx.lineTo(xEnd, 0);
    oCtx.closePath();
    oCtx.fillStyle = waterGrad;
    oCtx.fill();

    // Subtle shimmering horizontal neon water-ripple lines in the reflection
    const rippleRows = 4;
    for (let r = 1; r <= rippleRows; r++) {
      const ry = (r / (rippleRows + 0.5)) * maxAmp * 0.42;
      const rw = spanW * (0.76 - r * 0.11);
      const rGrad = oCtx.createLinearGradient(-rw / 2, ry, rw / 2, ry);
      rGrad.addColorStop(0, rgbStr(c1, 0));
      rGrad.addColorStop(0.5, rgbStr(lerpColor(cMid, [255, 255, 255], 0.35), 0.32 - r * 0.05));
      rGrad.addColorStop(1, rgbStr(c2, 0));
      oCtx.strokeStyle = rGrad;
      oCtx.lineWidth = Math.max(1.0, (1.8 - r * 0.25) * scaleFactor);
      oCtx.beginPath();
      oCtx.moveTo(-rw / 2, ry);
      oCtx.lineTo(rw / 2, ry);
      oCtx.stroke();
    }

    // Full 3-pass Neon Tube horizon crest
    strokeNeonTube(
      oCtx,
      upper,
      makeSpanGrad(0.32, true),
      makeSpanGrad(0.98, true),
      Math.max(2.8, 4.2 * scaleFactor),
      Math.max(1.2, 1.8 * scaleFactor),
      0.96
    );

    // Horizon laser beam + center starlight flare
    drawHorizonLaser(oCtx, xStart, xEnd, 0, c1, cMid, c2, scaleFactor, 1.0);
    drawNeonOrb(oCtx, 0, 0, (4.4 + smoothPunch * 4.2) * scaleFactor, cMid, 0.85);
  } else if (style === 'dj_vinyl_arc') {
    // 20. DJ 3D Holographic Vinyl Groove Ribbons (Translucent Energy Veil + 3-Pass Neon Strands + Halo Beads)
    const pts = 84;
    const maxAmp = h * 0.16;
    const phase = framePhase * 0.032;
    const strands = [
      { mult: 0.66, phaseOff: 2.7, bandShift: 0.44, col: c2, lw: 2.8, depth: 0.78 },
      { mult: 0.82, phaseOff: 1.35, bandShift: 0.22, col: cMid, lw: 3.3, depth: 0.90 },
      { mult: 1.0, phaseOff: 0.0, bandShift: 0.0, col: c1, lw: 4.0, depth: 1.0 },
    ];

    const allCoords: Array<Array<[number, number]>> = [];
    for (let sIdx = 0; sIdx < strands.length; sIdx++) {
      const sCfg = strands[sIdx];
      const coords: Array<[number, number]> = [];
      for (let i = 0; i < pts; i++) {
        const u = i / (pts - 1);
        const x = xStart + u * spanW;
        const bandU = Math.min(0.95, u * 0.52 + sCfg.bandShift);
        const val = sampleSpec(specCol, bandU);
        const carrier = Math.sin(u * Math.PI * 3.5 + phase + sCfg.phaseOff);
        const y = carrier * Math.pow(val, 1.01) * maxAmp * sCfg.mult * taperEnvelope(u);
        coords.push([x, y]);
      }
      allCoords.push(coords);
    }

    drawHorizonLaser(oCtx, xStart, xEnd, 0, c1, cMid, c2, scaleFactor, 0.50);
    oCtx.globalCompositeOperation = 'lighter';

    // Translucent holographic energy veil woven between back & front groove ribbons
    const veilG = oCtx.createLinearGradient(xStart, 0, xEnd, 0);
    veilG.addColorStop(0, rgbStr(c1, 0.16));
    veilG.addColorStop(0.5, rgbStr(cMid, 0.22));
    veilG.addColorStop(1, rgbStr(c2, 0.16));
    oCtx.beginPath();
    drawSmoothCurve(oCtx, allCoords[2], true);
    drawSmoothCurveReverse(oCtx, allCoords[0]);
    oCtx.closePath();
    oCtx.fillStyle = veilG;
    oCtx.fill();

    for (let sIdx = 0; sIdx < strands.length; sIdx++) {
      const sCfg = strands[sIdx];
      const coords = allCoords[sIdx];
      strokeNeonTube(
        oCtx,
        coords,
        rgbStr(sCfg.col, 0.26 * sCfg.depth),
        rgbStr(lerpColor(sCfg.col, [255, 255, 255], 0.24), 0.96 * sCfg.depth),
        Math.max(2.2, sCfg.lw * scaleFactor),
        Math.max(0.95, sCfg.lw * 0.42 * scaleFactor),
        0.94 * sCfg.depth
      );

      // Luminous orbiting neon groove beads with glowing halos & white cores
      if (sIdx >= 1) {
        const stepBead = sIdx === 2 ? 7 : 11;
        const beadR = Math.max(2.0, (sIdx === 2 ? 3.5 : 2.4) * scaleFactor);
        for (let b = 4; b < coords.length - 4; b += stepBead) {
          drawNeonOrb(oCtx, coords[b][0], coords[b][1], beadR, sCfg.col, sIdx === 2 ? 0.96 : 0.72);
        }
      }
    }
  }

  oCtx.restore();

  // 3. 3D Volumetric Neon Depth Separation + 3-Layer Cascaded Atmospheric Bloom
  // 3A: Localized soft contrast cushion behind the waveform so neon tubes pop off any background with 3D depth
  const cushionR = Math.max(spanW * 0.56, h * 0.24) * wfLayout.scale;
  targetCtx.save();
  targetCtx.translate(anchorX, anchorY);
  targetCtx.scale(1.0, 0.38);
  const depthShadow = targetCtx.createRadialGradient(0, 0, cushionR * 0.08, 0, 0, cushionR);
  depthShadow.addColorStop(0, `rgba(4, 7, 16, ${0.34 * wfLayout.opacity})`);
  depthShadow.addColorStop(0.55, `rgba(4, 7, 16, ${0.14 * wfLayout.opacity})`);
  depthShadow.addColorStop(1, 'rgba(4, 7, 16, 0)');
  targetCtx.fillStyle = depthShadow;
  targetCtx.beginPath();
  targetCtx.arc(0, 0, cushionR, 0, Math.PI * 2);
  targetCtx.fill();

  // Subtle bass-reactive ambient neon backlight spill onto the background
  targetCtx.globalCompositeOperation = 'lighter';
  const ambientGlow = targetCtx.createRadialGradient(0, 0, cushionR * 0.04, 0, 0, cushionR * 0.92);
  ambientGlow.addColorStop(0, rgbStr(cMid, (0.14 + smoothPunch * 0.12) * wfLayout.opacity));
  ambientGlow.addColorStop(0.45, rgbStr(c1, (0.07 + smoothPunch * 0.06) * wfLayout.opacity));
  ambientGlow.addColorStop(1, rgbStr(c2, 0));
  targetCtx.fillStyle = ambientGlow;
  targetCtx.beginPath();
  targetCtx.arc(0, 0, cushionR * 0.92, 0, Math.PI * 2);
  targetCtx.fill();
  targetCtx.restore();

  // 3B: Medium Tight Neon Tube Halo (workCanvas at 1/4 res for fast blur)
  const wCtx = surface.workCtx ?? workCanvas.getContext('2d')!;
  wCtx.clearRect(0, 0, workCanvas.width, workCanvas.height);
  const medBlurPx = Math.max(2, Math.round(10 * (workCanvas.width / w) * scaleFactor));
  wCtx.filter = `blur(${medBlurPx}px)`;
  wCtx.drawImage(overlayCanvas, 0, 0, workCanvas.width, workCanvas.height);
  wCtx.filter = 'none';

  // 3C: Wide Dreamy Atmospheric Neon Nebula Aura (cascaded from workCanvas into 1/8 res glowCanvas)
  const gCtx = surface.glowCtx ?? glowCanvas.getContext('2d')!;
  gCtx.clearRect(0, 0, glowCanvas.width, glowCanvas.height);
  const wideBlurPx = Math.max(2, Math.round(18 * (glowCanvas.width / w) * scaleFactor * 3.2));
  gCtx.filter = `blur(${wideBlurPx}px)`;
  gCtx.drawImage(workCanvas, 0, 0, glowCanvas.width, glowCanvas.height);
  gCtx.filter = 'none';

  targetCtx.save();
  targetCtx.globalCompositeOperation = 'lighter';
  // Wide atmospheric neon bloom (breathes subtly with bass energy)
  targetCtx.globalAlpha = Math.min(1, 0.96 * energyPulse * wfLayout.opacity);
  targetCtx.drawImage(glowCanvas, 0, 0, w, h);
  // Tight crisp neon halo
  targetCtx.globalAlpha = Math.min(1, 0.78 * energyPulse * wfLayout.opacity);
  targetCtx.drawImage(workCanvas, 0, 0, w, h);
  // Crisp white-hot core waveform
  targetCtx.globalAlpha = Math.min(1, 0.96 * wfLayout.opacity);
  targetCtx.drawImage(overlayCanvas, 0, 0, w, h);
  targetCtx.restore();
}
