import test from 'node:test';
import assert from 'node:assert/strict';
import { ArrayBufferTarget, Muxer, StreamTarget } from 'mp4-muxer';
import { PagedStreamBuffer } from './mp4Encoder';

test('PagedStreamBuffer supports sequential writes, cross-page writes, and backward header patches', () => {
  const buf = new PagedStreamBuffer(8); // tiny 8-byte pages to exercise page boundaries

  buf.write(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 0);
  buf.write(new Uint8Array([11, 12, 13, 14]), 10);
  // Seek back across page boundary to patch bytes 6..9 (simulates mdat size patch)
  buf.write(new Uint8Array([99, 98, 97, 96]), 6);

  assert.equal(buf.byteLength, 14);
  assert.deepEqual(
    Array.from(buf.toUint8Array()),
    [1, 2, 3, 4, 5, 6, 99, 98, 97, 96, 11, 12, 13, 14]
  );
});

test('PagedStreamBuffer with chunked StreamTarget matches ArrayBufferTarget byte-for-byte even when finalize() seeks back to patch mdat', () => {
  const paged = new PagedStreamBuffer(2048);
  const positions: number[] = [];

  const streamMuxer = new Muxer({
    target: new StreamTarget({
      onData: (data, position) => {
        positions.push(position);
        paged.write(data, position);
      },
      chunked: true,
      chunkSize: 1024, // small chunkSize forces chunk 0 flush BEFORE finalize() patches mdat
    }),
    video: { codec: 'avc', width: 720, height: 720, frameRate: 60 },
    fastStart: false,
    firstTimestampBehavior: 'offset',
  });

  const arrayTarget = new ArrayBufferTarget();
  const refMuxer = new Muxer({
    target: arrayTarget,
    video: { codec: 'avc', width: 720, height: 720, frameRate: 60 },
    fastStart: false,
    firstTimestampBehavior: 'offset',
  });

  const fakeAvcDesc = new Uint8Array([
    1, 0x64, 0x00, 0x2a, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x64, 0x00, 0x2a, 0x01, 0x00, 0x02, 0x68, 0xce,
  ]);

  // Write enough 60fps frames (> 16 KB) so multiple 1024-byte chunks flush before finalize()
  for (let f = 0; f < 60; f++) {
    const payload = new Uint8Array(512);
    payload.fill((f + 1) & 0xff);
    const ts = Math.round((f / 60) * 1_000_000);
    const nextTs = Math.round(((f + 1) / 60) * 1_000_000);
    const dur = nextTs - ts;
    const type = f === 0 ? 'key' : 'delta';
    const meta =
      f === 0
        ? { decoderConfig: { codec: 'avc1.64002a', description: fakeAvcDesc } }
        : undefined;

    streamMuxer.addVideoChunkRaw(payload, type, ts, dur, meta);
    refMuxer.addVideoChunkRaw(payload, type, ts, dur, meta);
  }

  streamMuxer.finalize();
  refMuxer.finalize();

  // Confirm finalize() actually performed a backward seek (out-of-order write) to patch mdat
  let sawBackwardSeek = false;
  for (let i = 1; i < positions.length; i++) {
    if (positions[i] < positions[i - 1]) {
      sawBackwardSeek = true;
      break;
    }
  }
  assert.equal(sawBackwardSeek, true, 'Expected mp4-muxer finalize() to seek backward for mdat patch');

  const streamedBytes = paged.toUint8Array();
  const referenceBytes = new Uint8Array(arrayTarget.buffer);
  assert.equal(streamedBytes.byteLength, referenceBytes.byteLength);
  assert.deepEqual(streamedBytes, referenceBytes);

  // Calling clear() drops all pages and resets byteLength to 0
  paged.clear();
  assert.equal(paged.byteLength, 0);
  assert.equal(paged.toBlobParts().length, 0);
  assert.equal(paged.toUint8Array().byteLength, 0);
});

test('disposeRenderSurface resets all offscreen canvas dimensions to 0 and clears cached contexts', async () => {
  const { disposeRenderSurface } = await import('./renderer');
  const makeCanvas = (w: number, h: number) => ({ width: w, height: h }) as HTMLCanvasElement;
  const surface = {
    width: 1920,
    height: 1080,
    baseCanvas: makeCanvas(1920, 1080),
    overlayCanvas: makeCanvas(1920, 1080),
    glowCanvas: makeCanvas(240, 135),
    workCanvas: makeCanvas(480, 270),
    baseCtx: {} as CanvasRenderingContext2D,
    overlayCtx: {} as CanvasRenderingContext2D,
    glowCtx: {} as CanvasRenderingContext2D,
    workCtx: {} as CanvasRenderingContext2D,
    backdropGrad: {} as CanvasGradient,
  };

  disposeRenderSurface(surface);

  assert.equal(surface.baseCanvas.width, 0);
  assert.equal(surface.baseCanvas.height, 0);
  assert.equal(surface.overlayCanvas.width, 0);
  assert.equal(surface.overlayCanvas.height, 0);
  assert.equal(surface.glowCanvas.width, 0);
  assert.equal(surface.glowCanvas.height, 0);
  assert.equal(surface.workCanvas.width, 0);
  assert.equal(surface.workCanvas.height, 0);
  assert.equal(surface.baseCtx, null);
  assert.equal(surface.overlayCtx, null);
  assert.equal(surface.glowCtx, null);
  assert.equal(surface.workCtx, null);
  assert.equal(surface.backdropGrad, null);
});
