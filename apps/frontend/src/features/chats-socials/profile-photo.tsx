import { useEffect, useRef, useState } from 'react';

type Crop = { zoom: number; horizontal: number; vertical: number };
const initialCrop: Crop = { zoom: 100, horizontal: 50, vertical: 50 };

export function ProfilePhoto({ change, cancel }: { change: (photo: string | null) => void; cancel: () => void }) {
 const canvas = useRef<HTMLCanvasElement>(null);
 const [image, setImage] = useState<ImageBitmap>();
 const [crop, setCrop] = useState(initialCrop);
 const [error, setError] = useState('');
 const [loading, setLoading] = useState(false);
 useEffect(() => () => image?.close(), [image]);
 useEffect(() => {
  const ctx = canvas.current?.getContext('2d');
  if (!ctx || !image) return;
  const length = Math.min(image.width, image.height) * 100 / crop.zoom;
  ctx.fillStyle = getComputedStyle(ctx.canvas).backgroundColor;
  ctx.fillRect(0, 0, 400, 400);
  ctx.drawImage(image, (image.width - length) * crop.horizontal / 100,
   (image.height - length) * crop.vertical / 100, length, length, 0, 0, 400, 400);
 }, [crop, image]);

 async function open(file?: File) {
  if (!file) return;
  setError('');
  setImage(undefined);
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
   setError('Choose a JPEG, PNG or WebP up to 5 MB.');
   return;
  }
  setLoading(true);
  try {
   const bitmap = await createImageBitmap(file);
   setCrop(initialCrop);
   setImage(bitmap);
  } catch {
   setError('This photo could not be opened. Choose another image.');
  } finally {
   setLoading(false);
  }
 }

 return <div className="socials-form">
  <label>Upload a photo<input type="file" disabled={loading} accept="image/jpeg,image/png,image/webp" onChange={e => void open(e.target.files?.[0])}/></label>
  <p className="small">JPEG, PNG or WebP up to 5 MB. Only the cropped photo is saved.</p>
  {error && <p role="alert">{error}</p>}
  {image && <>
   <canvas className="profile-crop" aria-label="Cropped profile photo" ref={canvas} width="400" height="400"/>
   {(['zoom', 'horizontal', 'vertical'] as const).map(key => <label key={key}>
    {{ zoom: 'Zoom', horizontal: 'Horizontal position', vertical: 'Vertical position' }[key]}
    <input type="range" min={key === 'zoom' ? 100 : 0} max={key === 'zoom' ? 300 : 100} value={crop[key]}
     onChange={event => setCrop({ ...crop, [key]: event.target.valueAsNumber })}/>
   </label>)}
  </>}
  <div className="network-actions">
   <button className="btn ghost" type="button" onClick={cancel}>Cancel</button>
   <button className="btn pri" type="button" disabled={!image} onClick={() => {
    if (canvas.current) change(canvas.current.toDataURL('image/jpeg', .9));
   }}>Use photo</button>
  </div>
 </div>;
}
