import React, { useRef, useState } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import { STUDIO_LOGO_URL } from '../engine/demoArtworks';
import { verifyPin } from '../engine/pinAuth';

interface PinLoginGateProps {
  onAuthenticated: () => void;
}

export const PinLoginGate: React.FC<PinLoginGateProps> = ({ onAuthenticated }) => {
  const [pin, setPin] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handlePinChange = (rawValue: string) => {
    const digitsOnly = rawValue.replace(/\D/g, '').slice(0, 6);
    setPin(digitsOnly);
    if (errorMsg) setErrorMsg(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pin.length < 6) {
      setErrorMsg('กรุณากรอกรหัส PIN ให้ครบ 6 หลัก');
      inputRef.current?.focus();
      return;
    }

    if (verifyPin(pin)) {
      setErrorMsg(null);
      onAuthenticated();
    } else {
      setErrorMsg('รหัส PIN ไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง');
      setPin('');
      inputRef.current?.focus();
    }
  };

  return (
    <div className="min-h-screen metal-canvas-bg text-[#11161E] flex items-center justify-center p-4 sm:p-6 relative overflow-hidden">
      {/* Subtle 3D curved metallic vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_28%,rgba(255,255,255,0.45),transparent_60%)]"
      />

      <main className="relative z-10 w-full max-w-md metal-panel-3d rounded-[28px] p-6 sm:p-8 flex flex-col items-center gap-6">
        <div className="flex flex-col items-center text-center gap-3.5">
          <div className="w-36 h-24 rounded-2xl metal-well-3d p-1.5 flex items-center justify-center">
            <div className="w-full h-full rounded-xl bg-white/95 border border-slate-300/80 shadow-inner flex items-center justify-center p-1.5 overflow-hidden">
              <img
                src={STUDIO_LOGO_URL}
                alt="MixImage Studio Logo"
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
            </div>
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-engraved">
              เข้าสู่ระบบ MixImage Studio
            </h1>
            <p className="text-xs sm:text-sm text-engraved-sub mt-1">
              กรุณากรอกรหัส PIN 6 หลักด้วยตนเองเพื่อเข้าใช้งานสตูดิโอ
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="w-full flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-2">
            <label
              htmlFor="pin-login-input"
              className="text-xs font-semibold text-engraved flex items-center gap-1.5"
            >
              <Lock className="w-3.5 h-3.5 text-slate-900" aria-hidden="true" />
              <span>รหัส PIN 6 หลัก</span>
            </label>

            {/* 6 visual masked dot indicators carved into matte silver */}
            <div
              aria-hidden="true"
              onClick={() => inputRef.current?.focus()}
              className="grid grid-cols-6 gap-2 cursor-text"
            >
              {[0, 1, 2, 3, 4, 5].map((idx) => {
                const filled = idx < pin.length;
                const activeSlot = idx === Math.min(pin.length, 5);
                return (
                  <div
                    key={idx}
                    className={`h-11 rounded-xl flex items-center justify-center transition-all ${
                      filled
                        ? 'metal-well-3d border-slate-800/80 bg-slate-400/30'
                        : activeSlot
                          ? 'metal-well-3d border-slate-700/70'
                          : 'metal-well-3d'
                    }`}
                  >
                    <span
                      className={`w-2.5 h-2.5 rounded-full transition-all ${
                        filled
                          ? 'bg-slate-950 scale-100 shadow-[0_1px_0_rgba(255,255,255,0.6)]'
                          : 'bg-slate-600/40 scale-75'
                      }`}
                    />
                  </div>
                );
              })}
            </div>

            <input
              ref={inputRef}
              id="pin-login-input"
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              autoComplete="off"
              autoFocus
              aria-label="กรอกรหัส PIN 6 หลัก"
              placeholder="กรอกรหัส PIN 6 หลัก"
              value={pin}
              onChange={(e) => handlePinChange(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl metal-well-3d focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/25 text-center font-mono text-base font-semibold tracking-[0.4em] text-[#0D1117] placeholder:tracking-normal placeholder:text-xs placeholder:font-normal placeholder:text-slate-600"
            />
          </div>

          {errorMsg && (
            <p
              role="alert"
              className="text-xs font-medium text-rose-900 bg-rose-200/70 border border-rose-500/60 rounded-xl px-3 py-2 text-center shadow-inner"
            >
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl metal-btn-active text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            <span>เข้าสู่ระบบ</span>
          </button>
        </form>
      </main>
    </div>
  );
};
