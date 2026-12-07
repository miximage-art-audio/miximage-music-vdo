# MixImage Studio

ระบบสร้างวิดีโอซิ้งจังหวะเบสและคลื่นเสียงเรืองแสงอัตโนมัติ (Audio-Reactive Music Video Studio) พร้อมระบบส่งออก `.MP4` ในเบราว์เซอร์ (WebCodecs / MediaRecorder), การเชื่อมต่อ Google Drive และชุดโค้ด GitHub Actions Cloud Rendering

## ความสามารถหลัก

- **Bass-Sync Physics (20–150Hz):** วิเคราะห์ความถี่ต่ำและ Onset Flux เพื่อควบคุม Dynamic Zoom Punch, Micro-Shake และ Flash Boost
- **64-Band Mel Spectrogram & 20 Waveform Styles:** เลือกสไตล์คลื่นเสียงได้ 20 แบบ (รวมสไตล์ DJ Smooth 5 แบบ), 14 โทนสี และมิกซ์สีเอง 3 สี
- **Image & Video Loop Support:** รองรับภาพนิ่งและวิดีโอลูป (Repeat / Ping-Pong, ปรับความเร็ว, ปิดหรือดึงเสียงจากวิดีโอ) พร้อมปรับ Trim จุดเริ่มต้นและความยาวคลิป
- **Browser Offline MP4 Export:** เข้ารหัส H.264 + AAC/Opus เป็นไฟล์ `.mp4` บนเครื่องโดยตรงผ่าน WebCodecs (`mp4-muxer`)
- **Google Drive Integration:** นำเข้ารูปภาพ วิดีโอ และเพลงจาก Google Drive และอัปโหลดไฟล์วิดีโอที่เรนเดอร์เสร็จกลับขึ้น Drive
- **GitHub Actions Pipeline Generator:** สร้างชุดโค้ด `requirements.txt`, `render_engine.py` และ `.github/workflows/cloud_render.yml`

## การรันและพัฒนาในเครื่อง (Local Development)

**ข้อกำหนด:** Node.js 22+ หรือ Bun 1.x

```bash
# ติดตั้ง dependencies
bun install

# รันเซิร์ฟเวอร์พัฒนา (Express + Vite ที่พอร์ต 3000)
bun run dev
```

คำสั่งตรวจสอบคุณภาพโค้ด:

```bash
bun run lint   # ตรวจสอบ TypeScript (strict mode)
bun run test   # รัน Unit Tests
bun run build  # สร้างไฟล์ Production ในโฟลเดอร์ dist/
```

## การ Deploy ขึ้น GitHub Pages

โปรเจกต์ตั้งค่า `base: './'` ใน `vite.config.ts` และมีเวิร์กโฟลว์ `.github/workflows/deploy-pages.yml` พร้อมใช้งาน:

1. Push โค้ดขึ้น Branch `main` บน GitHub Repository
2. ไปที่ **Settings → Pages → Build and deployment → Source** แล้วเลือก **GitHub Actions**
3. เวิร์กโฟลว์จะรัน `lint`, `test`, `build` และ Deploy โฟลเดอร์ `dist/` ขึ้น GitHub Pages ให้อัตโนมัติ
