import * as THREE from 'three';

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  draw(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = 4;
  return t;
}

export function checkerTexture(cells = 8, rows = 2, a = '#ffffff', b = '#1d1f24'): THREE.CanvasTexture {
  return canvasTex(cells * 32, rows * 32, g => {
    for (let i = 0; i < cells; i++) for (let j = 0; j < rows; j++) {
      g.fillStyle = (i + j) % 2 ? b : a;
      g.fillRect(i * 32, j * 32, 32, 32);
    }
  });
}

export function chevronTexture(): THREE.CanvasTexture {
  return canvasTex(128, 256, g => {
    g.fillStyle = '#0b5e7a'; g.fillRect(0, 0, 128, 256);
    g.strokeStyle = '#6ff7ff'; g.lineWidth = 22; g.lineCap = 'round'; g.lineJoin = 'round';
    for (let k = 0; k < 2; k++) {
      const y = 70 + k * 128;
      g.beginPath(); g.moveTo(18, y + 34); g.lineTo(64, y - 20); g.lineTo(110, y + 34); g.stroke();
    }
  });
}

export function stripeTexture(a = '#ffffff', b = '#e0453a'): THREE.CanvasTexture {
  return canvasTex(64, 16, g => {
    g.fillStyle = a; g.fillRect(0, 0, 32, 16);
    g.fillStyle = b; g.fillRect(32, 0, 32, 16);
  });
}

export function bannerTexture(text: string, bg = '#ef6a4c', fg = '#ffffff'): THREE.CanvasTexture {
  return canvasTex(512, 96, g => {
    g.fillStyle = bg; g.fillRect(0, 0, 512, 96);
    for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? '#1d1f24' : '#ffffff'; g.fillRect(i * 32, 0, 32, 12); g.fillRect(i * 32 + 16 * ((i + 1) % 2) * 0, 84, 32, 12); }
    for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? '#ffffff' : '#1d1f24'; g.fillRect(i * 32, 84, 32, 12); }
    g.fillStyle = fg; g.font = '900 54px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, 256, 50);
  }, false);
}

/** soft round dot (snowflakes) */
export function dotTexture(): THREE.CanvasTexture {
  return canvasTex(32, 32, g => {
    const r = g.createRadialGradient(16, 16, 1, 16, 16, 15);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.5, 'rgba(255,255,255,0.75)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 32, 32);
  }, false);
}

export function nameTagTexture(text: string, color = '#ffffff'): THREE.CanvasTexture {
  return canvasTex(256, 64, g => {
    g.fillStyle = 'rgba(255,250,240,0.92)';
    const r = 20;
    g.beginPath(); g.roundRect(4, 8, 248, 48, r); g.fill();
    g.fillStyle = color === '#ffffff' ? '#2b2b33' : color;
    g.font = '700 26px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text.slice(0, 16), 128, 33);
  }, false);
}
