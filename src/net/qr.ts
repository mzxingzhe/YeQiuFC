import qrcode from 'qrcode-generator';
import jsQR from 'jsqr';

/**
 * Render a crisp high-contrast QR code onto a Canvas element (offline, zero network).
 */
export function renderQrToCanvas(canvas: HTMLCanvasElement, text: string, sizePx = 220): boolean {
  try {
    const qr = qrcode(0, 'L');
    qr.addData(text, 'Byte');
    qr.make();
    const count = qr.getModuleCount();
    const margin = 3;
    const total = count + margin * 2;
    const cell = Math.max(2, Math.floor(sizePx / total));
    const finalSize = cell * total;

    canvas.width = finalSize;
    canvas.height = finalSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, finalSize, finalSize);
    ctx.fillStyle = '#0f172a';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          ctx.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Decode a QR code from an image File (works even on file:// where live camera API is blocked!).
 */
export function decodeQrFromImageFile(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 960;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        const res = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
        resolve(res ? res.data.trim() : null);
      } catch {
        resolve(null);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

/**
 * Live rear-camera QR scanner using getUserMedia + jsQR.
 */
export class QrCameraScanner {
  private stream: MediaStream | null = null;
  private timer: number | null = null;
  private workCanvas = document.createElement('canvas');

  public async start(
    video: HTMLVideoElement,
    onResult: (code: string) => void,
    onError: (msg: string) => void
  ): Promise<boolean> {
    this.stop();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      onError(
        '当前打开方式（如直接双击本地 file:// HTML 或非 HTTPS 网页）不允许调用摄像头。请直接点「复制/粘贴连接码」，或拍下对方二维码后点「相册识别二维码」！'
      );
      return false;
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      video.srcObject = this.stream;
      video.setAttribute('playsinline', 'true');
      await video.play();

      const ctx = this.workCanvas.getContext('2d', { willReadFrequently: true });
      this.timer = window.setInterval(() => {
        if (!ctx || video.readyState < 2 || video.videoWidth === 0) return;
        const w = Math.min(640, video.videoWidth);
        const h = Math.round((video.videoHeight / video.videoWidth) * w);
        if (this.workCanvas.width !== w || this.workCanvas.height !== h) {
          this.workCanvas.width = w;
          this.workCanvas.height = h;
        }
        ctx.drawImage(video, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h);
        const found = jsQR(data.data, w, h, { inversionAttempts: 'dontInvert' });
        if (found && found.data) {
          const text = found.data.trim();
          if (text.startsWith('CF1:')) {
            this.stop();
            onResult(text);
          }
        }
      }, 140);
      return true;
    } catch (err) {
      this.stop();
      const msg = err instanceof Error ? err.message : String(err);
      onError(
        `无法启动摄像头（${msg}）。请改用「相册识别二维码」或「复制/粘贴连接码」。`
      );
      return false;
    }
  }

  public stop() {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
  }
}
