// Show a text as a QR code, and read one with the camera.
// Uses lib/qrcode.js (global qrcode) and lib/jsQR.js (global jsQR), loaded in index.html.

export function drawQR(canvas, text) {
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const n = qr.getModuleCount(), q = 4, g = canvas.getContext("2d");
  canvas.width = canvas.height = n + 2 * q;
  g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect(c + q, r + q, 1, 1);
}

let scanning = null;      // the camera stream while scanning

export const isScanning = () => !!scanning;
export function stopScan() { scanning = null; }

// Shows the camera in video until it sees a QR code. Returns its text, or null when stopped.
export async function scanQR(video) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
  scanning = stream;
  const cv = document.createElement("canvas"), g = cv.getContext("2d", { willReadFrequently: true });
  video.srcObject = stream; video.hidden = false;
  try {
    await video.play();
    while (scanning === stream) {
      await new Promise((r) => setTimeout(r, 100));
      if (!video.videoWidth) continue;
      const s = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
      cv.width = Math.round(video.videoWidth * s); cv.height = Math.round(video.videoHeight * s);
      g.drawImage(video, 0, 0, cv.width, cv.height);
      const hit = jsQR(g.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: "dontInvert" });
      if (hit && hit.data) return hit.data;
    }
    return null;
  } finally {
    stream.getTracks().forEach((t) => t.stop());
    if (scanning === stream) scanning = null;
    video.hidden = true; video.srcObject = null;
  }
}
