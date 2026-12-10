export function kameraMiniatur(bild: HTMLCanvasElement): string | null {
  const miniatur = document.createElement("canvas");
  const massstab = 160 / Math.max(bild.width, bild.height);
  miniatur.width = Math.max(1, Math.round(bild.width * massstab));
  miniatur.height = Math.max(1, Math.round(bild.height * massstab));
  const kontext = miniatur.getContext("2d");
  if (!kontext) return null;
  kontext.drawImage(bild, 0, 0, miniatur.width, miniatur.height);
  return miniatur.toDataURL("image/jpeg", 0.8);
}

export async function oeffneRueckkamera(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("Kamera nicht verfügbar", "NotFoundError");
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    audio: false,
  });
}
