// Draws the picture anew as a JPEG. That shrinks it and drops hidden data such as the place where it was taken.
export async function cleanPicture(file: File): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => { throw new Error('picture_invalid'); });
  const scale = Math.min(1, 2000 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('picture_invalid'))), 'image/jpeg', 0.85));
}
