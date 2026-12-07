import React, { useMemo, useState } from 'react';
import JSZip from 'jszip';
import { Check, Copy, Download, FolderArchive } from 'lucide-react';
import {
  CloudWorkflowDefaults,
  generateCloudRenderYaml,
  generateRenderEnginePy,
  generateRequirementsTxt,
} from '../engine/codeTemplates';

interface CloudPipelineViewProps {
  defaults: CloudWorkflowDefaults;
}

type RepoFileKey = 'requirements' | 'engine' | 'workflow';

export const CloudPipelineView: React.FC<CloudPipelineViewProps> = ({ defaults }) => {
  const [activeFile, setActiveFile] = useState<RepoFileKey>('workflow');
  const [copiedKey, setCopiedKey] = useState<RepoFileKey | null>(null);
  const [zipError, setZipError] = useState<string | null>(null);

  const files = useMemo(() => {
    return {
      requirements: {
        path: 'requirements.txt',
        filename: 'requirements.txt',
        summary: 'รายการไลบรารี Python สำหรับประมวลผลเสียงและภาพบน Ubuntu Runner',
        content: generateRequirementsTxt(),
      },
      engine: {
        path: 'render_engine.py',
        filename: 'render_engine.py',
        summary: 'โค้ดหลักระบบ Bass-Sync Physics (20–150Hz), 64-Band Neon Bloom และ Direct FFmpeg Pipe',
        content: generateRenderEnginePy(),
      },
      workflow: {
        path: '.github/workflows/cloud_render.yml',
        filename: 'cloud_render.yml',
        summary: 'ไฟล์ตั้งค่าเมนูสั่งงานบนหน้าเว็บ GitHub Actions (ค่าเริ่มต้นซิ้งกับสตูดิโอปัจจุบัน)',
        content: generateCloudRenderYaml(defaults),
      },
    };
  }, [defaults]);

  const current = files[activeFile];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(current.content);
      setCopiedKey(activeFile);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      const el = document.createElement('textarea');
      el.value = current.content;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopiedKey(activeFile);
      setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  const handleDownloadSingle = () => {
    const blob = new Blob([current.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = current.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadZip = async () => {
    try {
      setZipError(null);
      const zip = new JSZip();
      zip.file('requirements.txt', files.requirements.content);
      zip.file('render_engine.py', files.engine.content);
      zip.file('.github/workflows/cloud_render.yml', files.workflow.content);
      zip.file(
        'input/README.txt',
        'วางไฟล์รูปภาพ (.jpg, .png, .webp, .bmp) 1 รูป และไฟล์เพลง (.mp3, .wav, .flac, .m4a, .aac, .ogg, .opus, .wma, .aiff) 1 เพลง ในโฟลเดอร์นี้\n'
      );

      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'miximage-cloud-pipeline.zip';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setZipError(err instanceof Error ? err.message : 'ไม่สามารถสร้างไฟล์ ZIP ได้');
    }
  };

  return (
    <section
      aria-label="ชุดโค้ดพร้อมใช้งานสำหรับ GitHub Actions"
      className="flex flex-col gap-6"
    >
      {/* Header Row */}
      <div className="metal-panel-3d rounded-[24px] p-5 sm:p-6 flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-bold tracking-tight text-engraved">
            ชุดโค้ดพร้อมใช้งานบน GitHub Actions
          </h1>
          <p className="text-sm text-engraved-sub mt-1.5 leading-relaxed">
            โค้ด Python และเวิร์กโฟลว์สำหรับรันเรนเดอร์แบบ Headless บน Ubuntu Cloud Runner
            โดยค่าเริ่มต้นในไฟล์ <span className="font-mono font-semibold text-engraved">cloud_render.yml</span>{' '}
            ถูกซิ้งให้ตรงกับการตั้งค่าในสตูดิโอของคุณโดยอัตโนมัติ ({defaults.ratio} · {defaults.style} ·{' '}
            {defaults.theme} · {defaults.bass.toFixed(1)}x · {defaults.fit} · {defaults.fps} FPS)
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownloadZip}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl metal-btn-active text-sm font-semibold whitespace-nowrap shrink-0 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
        >
          <FolderArchive className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>ดาวน์โหลดทั้งโปรเจกต์ (.ZIP)</span>
        </button>
      </div>

      {zipError && (
        <p role="alert" className="text-sm font-medium text-rose-900 bg-rose-200/70 border border-rose-500/60 rounded-xl px-4 py-2">
          {zipError}
        </p>
      )}

      {/* Repository Structure + Code Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Tree & File Switcher */}
        <div className="lg:col-span-4 metal-panel-3d rounded-[24px] p-5 flex flex-col gap-4">
          <div>
            <h2 className="text-sm font-bold text-engraved">
              โครงสร้าง Repository
            </h2>
            <p className="text-xs text-engraved-sub mt-1">
              สร้าง 3 ไฟล์นี้และโฟลเดอร์ <span className="font-mono font-semibold text-engraved">input/</span>{' '}
              ใน Repository ของคุณ
            </p>
          </div>

          <pre className="font-mono text-xs text-engraved font-medium metal-well-3d rounded-2xl p-4 overflow-x-auto leading-relaxed">
{`miximage-art-audio/
├── input/
├── requirements.txt
├── render_engine.py
└── .github/
    └── workflows/
        └── cloud_render.yml`}
          </pre>

          <div
            className="flex flex-col gap-2"
            role="tablist"
            aria-label="เลือกไฟล์โค้ด"
          >
            {(['workflow', 'engine', 'requirements'] as RepoFileKey[]).map((key) => {
              const item = files[key];
              const active = activeFile === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveFile(key)}
                  className={`px-4 py-3 rounded-2xl text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 ${
                    active
                      ? 'metal-btn-active'
                      : 'metal-btn-3d'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold truncate">{item.path}</span>
                    {active && (
                      <span className="text-[11px] text-slate-200 font-medium shrink-0">
                        กำลังดู
                      </span>
                    )}
                  </div>
                  <div
                    className={`text-[11px] mt-1 line-clamp-2 ${
                      active ? 'text-slate-300' : 'text-engraved-sub'
                    }`}
                  >
                    {item.summary}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Code Viewer */}
        <div className="lg:col-span-8 metal-panel-3d rounded-[24px] overflow-hidden flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-500/35">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono text-xs font-bold text-engraved truncate">
                {current.path}
              </span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-xs text-engraved-sub font-mono tabular-nums whitespace-nowrap">
                {current.content.split('\n').length} บรรทัด
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl metal-btn-3d text-xs font-semibold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
              >
                {copiedKey === activeFile ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-800" aria-hidden="true" />
                    <span>คัดลอกแล้ว</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>คัดลอกโค้ด</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleDownloadSingle}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl metal-btn-3d text-xs font-semibold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>ดาวน์โหลดไฟล์</span>
              </button>
            </div>
          </div>

          <div className="p-3 sm:p-4">
            <pre className="p-4 sm:p-5 font-mono text-xs text-[#0D1117] metal-well-3d rounded-2xl overflow-x-auto max-h-[600px] leading-relaxed">
              <code>{current.content}</code>
            </pre>
          </div>
        </div>
      </div>
    </section>
  );
};
