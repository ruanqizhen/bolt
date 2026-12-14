/**
 * SpritePainter — every ship, boss and background is drawn in code
 * with Canvas 2D paths and gradients, matching the original PNG
 * artwork's silhouette and colours. No image assets are loaded.
 *
 * Sprites are painted in a 100x100 design space (bosses 160x120,
 * backgrounds 512x512) onto supersampled canvases, so they stay
 * crisp at any display size.
 */

type Ctx = CanvasRenderingContext2D;
type Painter = (g: Ctx) => void;

// ---------- helpers ----------
function path(g: Ctx, pts: number[][], fill: string | CanvasGradient,
              stroke?: string, lw = 1.2): void {
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    if (p.length === 2) g.lineTo(p[0], p[1]);
    else if (p.length === 4) g.quadraticCurveTo(p[0], p[1], p[2], p[3]);
    else g.bezierCurveTo(p[0], p[1], p[2], p[3], p[4], p[5]);
  }
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
}

function grad(g: Ctx, x0: number, y0: number, x1: number, y1: number,
              stops: [number, string][]): CanvasGradient {
  const gr = g.createLinearGradient(x0, y0, x1, y1);
  stops.forEach(([o, c]) => gr.addColorStop(o, c));
  return gr;
}

function glow(g: Ctx, x: number, y: number, r: number, inner: string, outer: string): void {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, inner);
  gr.addColorStop(1, outer);
  g.fillStyle = gr;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}

function ellipse(g: Ctx, x: number, y: number, rx: number, ry: number,
                 fill: string | CanvasGradient, stroke?: string, lw = 1): void {
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  g.fillStyle = fill;
  g.fill();
  if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
}

function line(g: Ctx, pts: number[][], stroke: string, lw: number): void {
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    if (p.length === 2) g.lineTo(p[0], p[1]);
    else g.quadraticCurveTo(p[0], p[1], p[2], p[3]);
  }
  g.strokeStyle = stroke;
  g.lineWidth = lw;
  g.lineCap = 'round';
  g.stroke();
}

/** Draw the right half, then mirror it to the left. */
function mirrored(g: Ctx, cx: number, fn: () => void): void {
  fn();
  g.save();
  g.translate(cx * 2, 0);
  g.scale(-1, 1);
  fn();
  g.restore();
}

function makeCanvas(w: number, h: number, designW: number, designH: number,
                    painter: Painter): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.scale(w / designW, h / designH);
  painter(g);
  return c;
}

// ---------- generic fighter (nose up, 100x100) ----------
interface FighterStyle {
  hull: [string, string, string];   // light, mid, dark
  wing: [string, string];
  edge: string;
  canopy: string;
  accent: string;
  glowColor: string;                // rgba inner
  glowFade: string;
  wingShape: 'swept' | 'delta' | 'bat' | 'broad' | 'prong';
  pods?: boolean;                   // twin side pods
  fins?: boolean;                   // twin tail fins up
}

/** Alien fighter (nose up, 100x100): scythe wings with membrane
 *  veins, segmented chitin hull, a glowing core eye instead of a
 *  cockpit, and energy veins running to the wingtips. */
function drawFighter(g: Ctx, s: FighterStyle): void {
  const cx = 50;
  mirrored(g, cx, () => {
    // --- wing: curved scythe / claw shapes, never straight edges ---
    const wingGrad = grad(g, 54, 30, 96, 84, [[0, s.wing[0]], [0.6, s.wing[1]], [1, s.edge]]);
    if (s.wingShape === 'delta') {
      // crescent wing, tip swept forward like a claw
      path(g, [[55, 36], [78, 30, 94, 40, 96, 58], [90, 52, 84, 54, 80, 62],
               [84, 74, 80, 84, 70, 86], [62, 76, 56, 58, 55, 36]], wingGrad, s.edge, 1.4);
    } else if (s.wingShape === 'bat') {
      // bat wing: finger bones with scalloped membrane between
      path(g, [[55, 38], [76, 26, 92, 28, 96, 40], [88, 44, 84, 50, 86, 58],
               [80, 56, 76, 62, 78, 72], [70, 66, 64, 70, 64, 80],
               [58, 68, 55, 52, 55, 38]], wingGrad, s.edge, 1.4);
    } else if (s.wingShape === 'broad') {
      // broad manta wing, rounded and heavy
      path(g, [[55, 34], [82, 34, 96, 48, 94, 66], [92, 80, 78, 88, 66, 84],
               [58, 72, 55, 52, 55, 34]], wingGrad, s.edge, 1.4);
    } else if (s.wingShape === 'prong') {
      // twin forward horns over a swept wing (elite)
      path(g, [[58, 84], [61, 44, 64, 20, 71, 6], [73, 24, 73, 46, 74, 60],
               [84, 68, 89, 80, 87, 89], [74, 84, 64, 86, 58, 84]], wingGrad, s.edge, 1.4);
    } else { // swept
      // sickle wing
      path(g, [[55, 36], [80, 40, 94, 56, 95, 74], [86, 68, 76, 66, 68, 72],
               [72, 82, 68, 88, 62, 86], [57, 70, 55, 52, 55, 36]], wingGrad, s.edge, 1.4);
    }
    // membrane veins radiating from the wing root
    line(g, [[57, 48], [72, 50, 86, 58]], s.edge, 1.1);
    line(g, [[57, 56], [70, 62, 82, 74]], s.edge, 1.1);
    // glowing energy vein along the leading edge to the tip
    line(g, [[56, 40], [74, 38, 90, 52]], s.accent, 1.8);
    glow(g, 91, 55, 5, s.glowColor, s.glowFade);
    ellipse(g, 91, 55, 1.7, 1.7, '#ffffff');

    // dorsal spines
    if (s.fins) {
      path(g, [[57, 80], [64, 56, 68, 50, 72, 52], [70, 66, 68, 78, 64, 86]],
        grad(g, 57, 50, 72, 86, [[0, s.hull[0]], [1, s.hull[2]]]), s.edge, 1.2);
      line(g, [[63, 78], [67, 58]], s.accent, 1.4);
    }
    // bio-pod: swollen gland with a glowing core
    if (s.pods) {
      path(g, [[66, 28], [75, 36, 76, 58, 70, 72], [65, 78, 59, 74, 59, 60],
               [59, 42, 61, 31, 66, 28]],
        grad(g, 59, 28, 76, 78, [[0, s.hull[0]], [0.55, s.hull[1]], [1, s.hull[2]]]), s.edge, 1.3);
      line(g, [[60, 44], [74, 46]], s.edge, 1);
      line(g, [[60, 56], [74, 57]], s.edge, 1);
      glow(g, 67, 66, 8, s.glowColor, s.glowFade);
      ellipse(g, 67, 66, 2.8, 3.6, '#ffffff');
    }
    // bone spike cannon
    path(g, [[55, 34], [57.5, 12], [60, 34]], grad(g, 55, 12, 60, 34,
      [[0, s.hull[0]], [1, s.hull[2]]]), s.edge, 1);
  });

  // --- segmented chitin hull ---
  path(g, [[50, 3], [58, 18, 61, 44, 58, 70], [56, 85, 53, 93, 50, 95],
           [47, 93, 44, 85, 42, 70], [39, 44, 42, 18, 50, 3]],
    grad(g, 39, 3, 61, 95, [[0, s.hull[0]], [0.5, s.hull[1]], [1, s.hull[2]]]), s.edge, 1.5);
  // shell segment arcs
  [30, 44, 58, 72].forEach((y) => {
    line(g, [[43, y], [50, y + 4, 57, y]], 'rgba(0,0,0,0.4)', 1.4);
    line(g, [[43, y - 1.6], [50, y + 2.4, 57, y - 1.6]], 'rgba(255,255,255,0.28)', 1);
  });
  // centre ridge highlight
  line(g, [[50, 8], [50, 90]], 'rgba(255,255,255,0.3)', 1.6);

  // --- core eye: iris, slit pupil, hot centre ---
  glow(g, 50, 38, 15, s.glowColor, s.glowFade);
  ellipse(g, 50, 38, 7.5, 9.5, grad(g, 43, 29, 57, 47,
    [[0, '#ffffff'], [0.35, s.canopy], [1, s.edge]]), s.edge, 1.2);
  ellipse(g, 50, 38, 2.2, 6.4, '#0a0a12');
  ellipse(g, 47.6, 33.5, 1.7, 2.4, 'rgba(255,255,255,0.95)');
  // energy veins from the eye down the hull
  line(g, [[46, 46], [44, 60, 46, 76]], s.accent, 1.5);
  line(g, [[54, 46], [56, 60, 54, 76]], s.accent, 1.5);

  // --- tail gland ---
  glow(g, 50, 84, 11, s.glowColor, s.glowFade);
  ellipse(g, 50, 84, 3.6, 4.6, '#ffffff');
  path(g, [[44, 92], [50, 99], [56, 92], [52, 90], [48, 90]],
    grad(g, 44, 90, 56, 99, [[0, s.hull[1]], [1, s.hull[2]]]), s.edge, 1);
}

/** Player ship (nose up, 100x100): sleek red-and-silver interceptor
 *  with canards, swept wings, cyan glass canopy and twin engines. */
function drawPlayerShip(g: Ctx): void {
  const cx = 50;
  mirrored(g, cx, () => {
    // main swept wing, silver leading edge over red
    path(g, [[54, 42], [90, 70], [92, 78], [84, 80], [56, 66]],
      grad(g, 54, 42, 92, 80, [[0, '#e8483a'], [0.6, '#b81f12'], [1, '#6e0e08']]), '#420804', 1.4);
    line(g, [[56, 45], [88, 72]], '#f2f6fa', 2.2);
    line(g, [[60, 58], [82, 76]], '#ffb03a', 2);
    // wingtip fin with cyan light
    path(g, [[86, 72], [93, 62], [94, 78], [88, 80]],
      grad(g, 86, 62, 94, 80, [[0, '#f26a5e'], [1, '#8a140c']]), '#420804', 1.2);
    glow(g, 92, 66, 5, 'rgba(120,230,255,0.95)', 'rgba(0,190,255,0)');
    ellipse(g, 92, 66, 1.6, 1.6, '#ffffff');
    // canard (small forward wing)
    path(g, [[54, 30], [72, 40], [70, 45], [55, 40]],
      grad(g, 54, 30, 72, 45, [[0, '#f2f6fa'], [1, '#9fb2c4']]), '#420804', 1.1);
    // engine nacelle
    path(g, [[62, 52], [70, 58, 71, 76, 67, 86], [63, 88, 59, 84, 59, 72],
           [59, 60, 60, 54, 62, 52]],
      grad(g, 59, 52, 71, 88, [[0, '#f2f6fa'], [0.5, '#c22418'], [1, '#6e0e08']]), '#420804', 1.3);
    glow(g, 65, 88, 8, 'rgba(120,220,255,0.95)', 'rgba(0,150,255,0)');
    ellipse(g, 65, 86, 2.8, 3.8, '#ffffff');
    // wing cannon
    line(g, [[58, 36], [58, 18]], '#2c343c', 2.6);
    ellipse(g, 58, 17, 1.5, 2.2, '#f2f6fa');
  });
  // fuselage: long silver nose into red body
  path(g, [[50, 2], [56, 18, 58, 44, 57, 70], [56, 86, 53, 93, 50, 94],
           [47, 93, 44, 86, 43, 70], [42, 44, 44, 18, 50, 2]],
    grad(g, 42, 2, 58, 94, [[0, '#f7fafc'], [0.3, '#f26a5e'], [0.65, '#c22418'], [1, '#6e0e08']]),
    '#420804', 1.5);
  // white racing stripes
  line(g, [[46.5, 26], [45.5, 84]], 'rgba(255,255,255,0.85)', 2);
  line(g, [[53.5, 26], [54.5, 84]], 'rgba(255,255,255,0.85)', 2);
  // panel lines
  line(g, [[44, 60], [56, 60]], 'rgba(0,0,0,0.35)', 1.2);
  line(g, [[45, 76], [55, 76]], 'rgba(0,0,0,0.35)', 1.2);
  // cyan glass canopy with highlight
  path(g, [[50, 18], [55, 28, 55, 42, 50, 50], [45, 42, 45, 28, 50, 18]],
    grad(g, 45, 18, 55, 50, [[0, '#eafcff'], [0.35, '#2ec8e8'], [1, '#0a4a70']]), '#06304a', 1.1);
  ellipse(g, 47.8, 27, 1.6, 3.4, 'rgba(255,255,255,0.9)');
  // core light + main engine
  glow(g, 50, 68, 9, 'rgba(255,190,90,0.95)', 'rgba(255,120,0,0)');
  ellipse(g, 50, 68, 3, 3, '#ffffff');
  glow(g, 50, 94, 11, 'rgba(120,220,255,0.95)', 'rgba(0,150,255,0)');
  ellipse(g, 50, 92, 3.6, 4.6, '#ffffff');
}

/** Fighter pointing down (most enemies fly toward the player). */
function fighterDown(s: FighterStyle): Painter {
  return (g) => {
    g.save();
    g.translate(50, 50);
    g.rotate(Math.PI);
    g.translate(-50, -50);
    drawFighter(g, s);
    g.restore();
  };
}

// ---------- bespoke sprites (100x100) ----------
function drawAaTurret(g: Ctx): void {
  // red four-armed turret, top-down
  for (let i = 0; i < 4; i++) {
    g.save();
    g.translate(50, 50);
    g.rotate(i * Math.PI / 2);
    path(g, [[-7, -14], [0, -46], [7, -14], [4, -6], [-4, -6]],
      grad(g, 0, -46, 0, -6, [[0, '#e8384e'], [1, '#7a1020']]), '#42060f', 1.3);
    glow(g, 0, -38, 8, 'rgba(255,90,110,0.95)', 'rgba(255,0,60,0)');
    ellipse(g, 0, -38, 3, 3, '#ffd9de');
    g.restore();
  }
  ellipse(g, 50, 50, 21, 21, grad(g, 30, 30, 70, 70, [[0, '#c22438'], [1, '#5e0c18']]), '#42060f', 1.6);
  ellipse(g, 50, 50, 13, 13, grad(g, 38, 38, 62, 62, [[0, '#e8384e'], [1, '#8a1426']]), '#42060f', 1.2);
  glow(g, 50, 50, 11, 'rgba(255,120,140,0.95)', 'rgba(255,0,60,0)');
  ellipse(g, 50, 50, 4.5, 4.5, '#ffe2e6');
}

function drawAlienCore(g: Ctx): void {
  // purple insectoid with butterfly wings, head up
  mirrored(g, 50, () => {
    path(g, [[54, 34], [76, 10, 94, 8, 95, 20], [94, 34, 78, 42, 60, 44]],
      grad(g, 54, 10, 95, 44, [[0, '#d94fd9'], [1, '#6a1478']]), '#38084a', 1.4);
    path(g, [[56, 48], [82, 46, 92, 58, 86, 70], [78, 80, 62, 74, 56, 62]],
      grad(g, 56, 46, 92, 80, [[0, '#b832c8'], [1, '#52106a']]), '#38084a', 1.4);
    line(g, [[58, 38], [88, 20]], 'rgba(56,8,74,0.7)', 1.3);
    line(g, [[58, 56], [84, 64]], 'rgba(56,8,74,0.7)', 1.3);
    ellipse(g, 82, 26, 4, 3, 'rgba(255,180,255,0.8)');
    // legs
    line(g, [[56, 62], [70, 78, 66, 92]], '#7a1e96', 3);
    line(g, [[54, 72], [62, 86, 56, 96]], '#7a1e96', 3);
    // antenna
    line(g, [[54, 18], [64, 6, 74, 4]], '#a832c8', 2.2);
    glow(g, 74, 4, 5, 'rgba(255,120,255,0.9)', 'rgba(200,0,255,0)');
  });
  // segmented body
  path(g, [[50, 12], [58, 26, 59, 52, 55, 78], [53, 90, 47, 90, 45, 78],
           [41, 52, 42, 26, 50, 12]],
    grad(g, 41, 12, 59, 90, [[0, '#8a2aa8'], [0.6, '#4e1466'], [1, '#2a0a3d']]), '#38084a', 1.5);
  [34, 46, 58, 70].forEach(y => line(g, [[44, y], [50, y + 4, 56, y]], 'rgba(255,170,255,0.45)', 1.4));
  glow(g, 50, 30, 12, 'rgba(255,90,255,0.95)', 'rgba(200,0,255,0)');
  ellipse(g, 50, 30, 4.6, 4.6, '#ffe0ff');
  ellipse(g, 45, 20, 2.4, 2.4, '#ff5e7a');
  ellipse(g, 55, 20, 2.4, 2.4, '#ff5e7a');
}

function drawArtilleryCarrier(g: Ctx): void {
  // grey gunship, twin cannons up, pink lights, nose down
  mirrored(g, 50, () => {
    path(g, [[58, 30], [84, 22], [90, 44], [82, 66], [60, 60]],
      grad(g, 58, 22, 90, 66, [[0, '#c8ccd2'], [1, '#6e747c']]), '#34383e', 1.4);
    // cannon barrel
    path(g, [[70, 30], [70, 6], [76, 6], [76, 30]], '#9aa0a8', '#34383e', 1.2);
    ellipse(g, 73, 7, 3.4, 2.4, '#2c2f34');
    glow(g, 78, 52, 7, 'rgba(255,110,180,0.9)', 'rgba(255,0,140,0)');
    ellipse(g, 78, 52, 2.6, 2.6, '#ffd9ec');
  });
  path(g, [[50, 16], [60, 30, 62, 58, 56, 82], [53, 92, 47, 92, 44, 82],
           [38, 58, 40, 30, 50, 16]],
    grad(g, 38, 16, 62, 92, [[0, '#d6dade'], [0.55, '#8f959e'], [1, '#4c5158']]), '#34383e', 1.5);
  line(g, [[50, 24], [50, 86]], 'rgba(255,255,255,0.4)', 1.6);
  [42, 56, 70].forEach(y => line(g, [[43, y], [57, y]], 'rgba(0,0,0,0.35)', 1.3));
  glow(g, 50, 34, 10, 'rgba(255,110,180,0.95)', 'rgba(255,0,140,0)');
  ellipse(g, 50, 34, 3.6, 3.6, '#ffe0f0');
  glow(g, 50, 90, 9, 'rgba(255,110,180,0.8)', 'rgba(255,0,140,0)');
}

function drawBulletTower(g: Ctx): void {
  // round metal tower, blue core, four barrels
  for (let i = 0; i < 4; i++) {
    g.save();
    g.translate(50, 50);
    g.rotate(i * Math.PI / 2 + Math.PI / 4);
    path(g, [[-5, -30], [-5, -47], [5, -47], [5, -30]], '#7e868f', '#2e3339', 1.3);
    ellipse(g, 0, -47, 5, 3, '#22262b');
    g.restore();
  }
  ellipse(g, 50, 50, 40, 40, grad(g, 12, 12, 88, 88, [[0, '#aeb6bf'], [0.6, '#6e767f'], [1, '#3a4047']]), '#22262b', 1.8);
  ellipse(g, 50, 50, 30, 30, grad(g, 22, 22, 78, 78, [[0, '#98a1ab'], [1, '#4c535b']]), '#2e3339', 1.4);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    ellipse(g, 50 + Math.cos(a) * 35, 50 + Math.sin(a) * 35, 2.6, 2.6, '#d6dce2', '#2e3339', 0.8);
  }
  ellipse(g, 50, 50, 19, 19, grad(g, 34, 34, 66, 66, [[0, '#5e6a75'], [1, '#2c343c']]), '#1c2126', 1.4);
  glow(g, 50, 50, 17, 'rgba(90,200,255,0.95)', 'rgba(0,120,255,0)');
  ellipse(g, 50, 50, 8, 8, grad(g, 43, 43, 57, 57, [[0, '#eaf8ff'], [1, '#1a7ad8']]), '#0e4a80', 1.2);
}

function drawFairy(g: Ctx): void {
  // pink cat-eared fairy with pale wings and green dress
  mirrored(g, 50, () => {
    path(g, [[46, 44], [24, 30, 10, 40, 14, 56], [18, 72, 38, 70, 46, 60]],
      'rgba(240,248,190,0.92)', 'rgba(170,190,110,0.9)', 1.4);
    path(g, [[47, 62], [30, 62, 22, 74, 30, 84], [38, 90, 46, 80, 47, 70]],
      'rgba(230,242,175,0.9)', 'rgba(170,190,110,0.9)', 1.3);
    // cat ear
    path(g, [[36, 22], [34, 6], [46, 14]], '#f7c9d9', '#d98aa8', 1.3);
    path(g, [[37, 18], [36, 10], [43, 15]], '#f28bb4');
  });
  // dress
  path(g, [[50, 52], [62, 78, 64, 90, 58, 94], [42, 94, 36, 90, 38, 78], [40, 62, 44, 54, 50, 52]],
    grad(g, 38, 52, 62, 94, [[0, '#cde89a'], [1, '#7ab84e']]), '#4e7a2e', 1.4);
  ellipse(g, 50, 70, 5, 6, '#fff6c9');
  // arms
  line(g, [[42, 60], [32, 70]], '#f7c9d9', 5);
  line(g, [[58, 60], [68, 70]], '#f7c9d9', 5);
  // head + hair
  ellipse(g, 50, 36, 21, 19, grad(g, 30, 18, 70, 55, [[0, '#ffe3ee'], [1, '#f2a9c4']]), '#d98aa8', 1.4);
  path(g, [[30, 34], [32, 16, 68, 16, 70, 34], [64, 26, 58, 32, 50, 27], [42, 32, 36, 26, 30, 34]],
    grad(g, 30, 14, 70, 36, [[0, '#f2f7c9'], [1, '#c4d97e']]), '#9ab85e', 1.3);
  // face
  ellipse(g, 42, 40, 2.6, 3.6, '#4a2c38');
  ellipse(g, 58, 40, 2.6, 3.6, '#4a2c38');
  ellipse(g, 43, 38.5, 1, 1.4, '#ffffff');
  ellipse(g, 59, 38.5, 1, 1.4, '#ffffff');
  ellipse(g, 36, 46, 3.6, 2.4, 'rgba(255,130,170,0.65)');
  ellipse(g, 64, 46, 3.6, 2.4, 'rgba(255,130,170,0.65)');
  line(g, [[47, 47], [50, 49, 53, 47]], '#c25e84', 1.6);
}

function drawLaserTower(g: Ctx): void {
  // blue crystal spire tower
  path(g, [[50, 4], [60, 34, 64, 66, 72, 92], [28, 92], [36, 66, 40, 34, 50, 4]],
    grad(g, 28, 4, 72, 92, [[0, '#7ac2ff'], [0.5, '#2456c8'], [1, '#0e2460']]), '#081640', 1.6);
  path(g, [[50, 4], [56, 40, 58, 70, 62, 92], [38, 92], [42, 70, 44, 40, 50, 4]],
    grad(g, 38, 4, 62, 92, [[0, '#c9e8ff'], [0.5, '#4a8ae8'], [1, '#16307a']]), '#081640', 1.2);
  line(g, [[50, 10], [50, 88]], 'rgba(255,255,255,0.55)', 2);
  mirrored(g, 50, () => {
    path(g, [[64, 62], [84, 78], [88, 92], [68, 92]],
      grad(g, 64, 62, 88, 92, [[0, '#3a6ad8'], [1, '#12265e']]), '#081640', 1.3);
  });
  glow(g, 50, 52, 16, 'rgba(140,220,255,0.95)', 'rgba(0,120,255,0)');
  ellipse(g, 50, 52, 5.5, 7, '#eaf8ff');
  glow(g, 50, 8, 10, 'rgba(160,230,255,0.9)', 'rgba(0,140,255,0)');
}

function drawMissileSilo(g: Ctx): void {
  // red circular silo, concentric rings, glowing core
  ellipse(g, 50, 50, 46, 46, grad(g, 6, 6, 94, 94, [[0, '#8a1420'], [1, '#42060e']]), '#2c040a', 1.8);
  ellipse(g, 50, 50, 38, 38, grad(g, 14, 14, 86, 86, [[0, '#c22434'], [1, '#6e0e1a']]), '#42060f', 1.5);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    ellipse(g, 50 + Math.cos(a) * 33, 50 + Math.sin(a) * 33, 3.2, 3.2, '#e8384e', '#42060f', 0.9);
  }
  ellipse(g, 50, 50, 27, 27, grad(g, 25, 25, 75, 75, [[0, '#a81a2a'], [1, '#52101a']]), '#38060e', 1.4);
  ellipse(g, 50, 50, 18, 18, grad(g, 34, 34, 66, 66, [[0, '#6e2a30'], [1, '#2c1216']]), '#1c080c', 1.3);
  glow(g, 50, 50, 17, 'rgba(255,170,60,0.95)', 'rgba(255,80,0,0)');
  ellipse(g, 50, 50, 8.5, 8.5, grad(g, 42, 42, 58, 58, [[0, '#fff2c9'], [1, '#e86a00']]), '#8a3d00', 1.2);
}

function drawMissileTruck(g: Ctx): void {
  // green missile truck, top-down, launch tubes up
  mirrored(g, 50, () => {
    // wheels
    [[30, 34], [30, 62], [30, 84]].forEach(p => {
      path(g, [[p[0] - 5, p[1] - 8], [p[0] + 3, p[1] - 8], [p[0] + 3, p[1] + 8], [p[0] - 5, p[1] + 8]],
        '#1e2420', '#0c100e', 1);
    });
    // launch tubes
    [38, 46].forEach(x => {
      path(g, [[x, 44], [x, 8], [x + 6, 8], [x + 6, 44]],
        grad(g, x, 8, x + 6, 44, [[0, '#7ab86a'], [1, '#3d6e34']]), '#1e3a1a', 1.1);
      ellipse(g, x + 3, 9, 3, 2.2, '#14260f');
    });
  });
  // hull
  path(g, [[32, 40], [68, 40], [70, 88], [64, 94], [36, 94], [30, 88]],
    grad(g, 30, 40, 70, 94, [[0, '#5e9a4e'], [0.6, '#3d6e34'], [1, '#24401e']]), '#16280f', 1.6);
  // cab
  path(g, [[36, 66], [64, 66], [66, 90], [34, 90]],
    grad(g, 34, 66, 66, 90, [[0, '#6eaa5a'], [1, '#2e5426']]), '#16280f', 1.3);
  path(g, [[40, 70], [60, 70], [61, 80], [39, 80]], '#bfe8d9', '#16280f', 1);
  line(g, [[50, 42], [50, 64]], 'rgba(255,255,255,0.35)', 1.6);
  glow(g, 38, 92, 6, 'rgba(255,240,170,0.9)', 'rgba(255,220,80,0)');
  glow(g, 62, 92, 6, 'rgba(255,240,170,0.9)', 'rgba(255,220,80,0)');
}

function drawParasiteTank(g: Ctx): void {
  // gold biomechanical tank, glowing core
  mirrored(g, 50, () => {
    path(g, [[56, 26], [80, 16, 92, 34, 88, 58], [84, 80, 68, 92, 56, 86]],
      grad(g, 56, 16, 92, 92, [[0, '#c89a3a'], [0.6, '#7a5a1c'], [1, '#3d2c0c']]), '#241a06', 1.5);
    line(g, [[62, 34], [84, 44]], 'rgba(36,26,6,0.7)', 2);
    line(g, [[62, 56], [84, 64]], 'rgba(36,26,6,0.7)', 2);
    // claw legs
    line(g, [[66, 80], [80, 92, 76, 98]], '#8a6a24', 4);
    line(g, [[58, 86], [66, 96, 60, 99]], '#8a6a24', 4);
    glow(g, 76, 40, 7, 'rgba(255,190,80,0.9)', 'rgba(255,140,0,0)');
  });
  path(g, [[50, 10], [60, 26, 62, 58, 56, 84], [53, 94, 47, 94, 44, 84],
           [38, 58, 40, 26, 50, 10]],
    grad(g, 38, 10, 62, 94, [[0, '#d8aa44'], [0.55, '#8a6a24'], [1, '#453208']]), '#241a06', 1.6);
  [30, 44, 58, 72].forEach(y => line(g, [[43, y], [50, y + 4, 57, y]], 'rgba(255,230,170,0.5)', 1.5));
  // shell spikes
  mirrored(g, 50, () => {
    [[62, 30], [70, 46], [68, 64], [60, 80]].forEach(p => {
      path(g, [[p[0], p[1]], [p[0] + 13, p[1] - 5], [p[0] + 3, p[1] + 8]],
        '#8a6a24', '#241a06', 1.2);
    });
  });
  glow(g, 50, 48, 16, 'rgba(255,190,70,0.95)', 'rgba(255,130,0,0)');
  ellipse(g, 50, 48, 6.5, 6.5, '#fff0c9');
  ellipse(g, 44, 24, 2.6, 2.6, '#ff8a3d');
  ellipse(g, 56, 24, 2.6, 2.6, '#ff8a3d');
}

function drawScoutDrone(g: Ctx): void {
  // green jellyfish drone with tentacles
  mirrored(g, 50, () => {
    path(g, [[48, 40], [30, 26, 12, 34, 12, 50], [12, 64, 32, 66, 44, 56]],
      grad(g, 12, 26, 48, 66, [[0, '#a8f2d9'], [1, '#2e9a7a']]), '#14503c', 1.4);
    // tentacles
    line(g, [[24, 62], [20, 80, 26, 94]], 'rgba(140,230,200,0.85)', 3);
    line(g, [[36, 64], [34, 82, 40, 96]], 'rgba(140,230,200,0.85)', 3);
    glow(g, 26, 48, 8, 'rgba(160,255,220,0.9)', 'rgba(0,220,160,0)');
  });
  path(g, [[50, 14], [64, 24, 68, 44, 60, 58], [54, 66, 46, 66, 40, 58],
           [32, 44, 36, 24, 50, 14]],
    grad(g, 32, 14, 68, 66, [[0, '#c9f7e2'], [0.55, '#4ec49a'], [1, '#1c6e52']]), '#14503c', 1.5);
  line(g, [[50, 20], [50, 60]], 'rgba(255,255,255,0.5)', 2);
  glow(g, 50, 42, 15, 'rgba(190,255,170,0.95)', 'rgba(80,230,80,0)');
  ellipse(g, 50, 42, 6, 7.5, '#f4ffc9');
  line(g, [[46, 62], [44, 82, 48, 96]], 'rgba(160,240,210,0.9)', 3.4);
  line(g, [[54, 62], [56, 82, 52, 96]], 'rgba(160,240,210,0.9)', 3.4);
}

function drawSerpentDrone(g: Ctx): void {
  // green manta-ray drone, wide crescent wings
  mirrored(g, 50, () => {
    path(g, [[50, 34], [74, 22, 94, 30, 96, 44], [96, 56, 80, 60, 64, 54], [54, 48, 50, 42, 50, 34]],
      grad(g, 50, 22, 96, 60, [[0, '#4ed9a8'], [1, '#14785a']]), '#0a4232', 1.5);
    line(g, [[56, 40], [86, 42]], 'rgba(255,255,255,0.45)', 1.8);
    glow(g, 88, 44, 6, 'rgba(160,255,220,0.9)', 'rgba(0,220,160,0)');
  });
  path(g, [[50, 22], [57, 38, 57, 62, 50, 88], [43, 62, 43, 38, 50, 22]],
    grad(g, 43, 22, 57, 88, [[0, '#7ae8c2'], [0.6, '#22a87e'], [1, '#0e5c44']]), '#0a4232', 1.5);
  glow(g, 50, 46, 12, 'rgba(190,255,220,0.95)', 'rgba(0,230,170,0)');
  ellipse(g, 50, 46, 4.4, 5.4, '#eafff4');
}

function drawUfo(g: Ctx): void {
  // gold flying saucer with dome and rim lights
  glow(g, 50, 62, 34, 'rgba(255,220,110,0.55)', 'rgba(255,190,0,0)');
  ellipse(g, 50, 58, 46, 17, grad(g, 6, 42, 94, 74, [[0, '#e8c85e'], [0.55, '#a87e24'], [1, '#5e440e']]), '#3d2c06', 1.7);
  ellipse(g, 50, 52, 38, 13, grad(g, 14, 40, 86, 64, [[0, '#f7e29a'], [1, '#b8902e']]), '#6e5412', 1.3);
  for (let i = 0; i < 9; i++) {
    const x = 16 + i * 8.5;
    const y = 58 + Math.sin((i / 8) * Math.PI) * 7;
    glow(g, x, y, 5.5, 'rgba(255,240,170,0.95)', 'rgba(255,200,0,0)');
    ellipse(g, x, y, 2.2, 2.2, '#fff8d9');
  }
  path(g, [[32, 50], [36, 32, 64, 32, 68, 50]],
    grad(g, 32, 30, 68, 52, [[0, '#fff2c9'], [0.6, '#e8b84e'], [1, '#9a741e']]), '#6e5412', 1.4);
  glow(g, 50, 42, 13, 'rgba(255,240,190,0.95)', 'rgba(255,200,60,0)');
  ellipse(g, 50, 42, 5, 5, '#fffbe8');
  ellipse(g, 50, 70, 12, 5, 'rgba(255,230,150,0.9)');
}

function drawWalkerMech(g: Ctx): void {
  // orange bipedal mech, top-down
  mirrored(g, 50, () => {
    // leg
    path(g, [[58, 52], [78, 58], [84, 82], [74, 94], [62, 84], [56, 66]],
      grad(g, 56, 52, 84, 94, [[0, '#d87e2e'], [1, '#7a3d0e']]), '#42200a', 1.5);
    path(g, [[70, 88], [86, 88], [88, 97], [68, 97]], '#a85e1e', '#42200a', 1.3);
    // arm cannon
    path(g, [[60, 30], [80, 22], [88, 34], [72, 46], [60, 42]],
      grad(g, 60, 22, 88, 46, [[0, '#e89a44'], [1, '#8a4a12']]), '#42200a', 1.5);
    line(g, [[84, 28], [94, 22]], '#5e340c', 4);
    glow(g, 76, 34, 7, 'rgba(255,190,90,0.9)', 'rgba(255,140,0,0)');
    // shoulder
    ellipse(g, 62, 32, 11, 11, grad(g, 52, 22, 72, 42, [[0, '#f2aa52'], [1, '#9a5416']]), '#42200a', 1.4);
  });
  // torso
  path(g, [[50, 14], [62, 24, 64, 50, 58, 70], [54, 80, 46, 80, 42, 70],
           [36, 50, 38, 24, 50, 14]],
    grad(g, 36, 14, 64, 80, [[0, '#e89a44'], [0.55, '#b06a20'], [1, '#5e340c']]), '#42200a', 1.6);
  line(g, [[42, 44], [58, 44]], 'rgba(66,32,10,0.7)', 1.6);
  line(g, [[43, 60], [57, 60]], 'rgba(66,32,10,0.7)', 1.6);
  glow(g, 50, 34, 13, 'rgba(255,200,90,0.95)', 'rgba(255,150,0,0)');
  ellipse(g, 50, 34, 5.4, 5.4, '#fff0c9');
  [52, 57, 62].forEach(y => line(g, [[44, y], [56, y]], 'rgba(66,32,10,0.75)', 1.8));
  mirrored(g, 50, () => {
    ellipse(g, 72, 72, 7, 8, grad(g, 66, 65, 78, 80, [[0, '#f2aa52'], [1, '#9a5416']]), '#42200a', 1.3);
  });
  ellipse(g, 50, 18, 6, 5, '#7a4a1a', '#42200a', 1.2);
  ellipse(g, 47, 18, 1.8, 1.8, '#ffd98a');
  ellipse(g, 53, 18, 1.8, 1.8, '#ffd98a');
}

// ---------- bosses (160x120) ----------
function drawBomberBoss(g: Ctx): void {
  // Alien leviathan: vast bat wings with finger bones and membrane,
  // a huge core eye, glowing egg-sacs slung under the wings.
  mirrored(g, 80, () => {
    // wing membrane
    path(g, [[84, 40], [116, 14, 148, 12, 158, 30], [146, 36, 140, 46, 142, 58],
             [132, 52, 124, 58, 126, 70], [114, 62, 104, 66, 102, 78],
             [94, 66, 86, 54, 84, 40]],
      grad(g, 84, 12, 158, 78, [[0, '#e88a34'], [0.55, '#a85410'], [1, '#5e2c06']]), '#3d1e04', 1.8);
    // finger bones
    line(g, [[88, 44], [120, 28, 152, 30]], '#3d1e04', 2.4);
    line(g, [[88, 50], [116, 48, 140, 56]], '#3d1e04', 2);
    line(g, [[88, 56], [108, 62, 124, 68]], '#3d1e04', 1.8);
    // energy vein to the wingtip claw
    line(g, [[86, 42], [118, 22, 150, 28]], '#ffb03a', 2.2);
    path(g, [[150, 22], [160, 34], [148, 36]], '#f2c98a', '#3d1e04', 1.3);
    glow(g, 154, 30, 7, 'rgba(255,200,90,0.95)', 'rgba(255,140,0,0)');
    ellipse(g, 154, 30, 2.2, 2.2, '#ffffff');
    // egg-sacs under the wing
    [[104, 74], [124, 80], [142, 70]].forEach(p => {
      ellipse(g, p[0], p[1], 7, 9, grad(g, p[0] - 7, p[1] - 9, p[0] + 7, p[1] + 9,
        [[0, '#f7c46a'], [0.6, '#c87818'], [1, '#6e380a']]), '#3d1e04', 1.3);
      glow(g, p[0], p[1] + 2, 8, 'rgba(255,190,90,0.9)', 'rgba(255,120,0,0)');
      ellipse(g, p[0], p[1] + 2, 2.6, 3.4, '#fff6d9');
    });
    // shoulder gland
    glow(g, 96, 40, 10, 'rgba(255,190,90,0.9)', 'rgba(255,140,0,0)');
    ellipse(g, 96, 40, 3.6, 3.6, '#ffffff');
  });
  // segmented body
  path(g, [[80, 18], [96, 36, 100, 72, 90, 100], [86, 112, 74, 112, 70, 100],
           [60, 72, 64, 36, 80, 18]],
    grad(g, 60, 18, 100, 112, [[0, '#f2a44e'], [0.5, '#c06e1c'], [1, '#5e2c06']]), '#3d1e04', 1.9);
  [44, 88].forEach(y => {
    line(g, [[66, y], [80, y + 6, 94, y]], 'rgba(0,0,0,0.4)', 2);
  });
  line(g, [[80, 24], [80, 104]], 'rgba(255,235,200,0.35)', 2);
  // huge core eye
  glow(g, 80, 64, 30, 'rgba(255,200,90,0.95)', 'rgba(255,150,0,0)');
  ellipse(g, 80, 64, 14, 17, grad(g, 66, 47, 94, 81,
    [[0, '#ffffff'], [0.35, '#ffb03a'], [1, '#8a3c00']]), '#5e2c06', 1.8);
  ellipse(g, 80, 64, 4.2, 11, '#140a02');
  ellipse(g, 75, 55, 3.2, 4.6, 'rgba(255,255,255,0.95)');
  // veins from eye to wings
  line(g, [[68, 58], [58, 50, 48, 44]], '#ffb03a', 2);
  line(g, [[92, 58], [102, 50, 112, 44]], '#ffb03a', 2);
  // tail stinger
  path(g, [[80, 100], [88, 114], [80, 119], [72, 114]],
    grad(g, 72, 100, 88, 119, [[0, '#f7c46a'], [1, '#8a4a10']]), '#3d1e04', 1.3);
}

function drawCarrierBoss(g: Ctx): void {
  // Alien mothership, side view: whale-like bio-hull with a chitin
  // spine, hanging tendrils, a row of glowing windows and a core
  // eye at the bow. Engine glow at the stern (right).
  glow(g, 150, 60, 28, 'rgba(110,220,255,0.85)', 'rgba(0,140,255,0)');
  // tendrils under the hull (behind body)
  [[36, 82, 30, 104], [58, 86, 54, 110], [82, 88, 82, 112], [106, 86, 110, 108],
   [126, 82, 134, 100]].forEach(t => {
    line(g, [[t[0], t[1]], [t[0] - 4, (t[1] + t[3]) / 2, t[2], t[3]]], '#2c3e4a', 4.5);
    glow(g, t[2], t[3], 6, 'rgba(120,230,255,0.9)', 'rgba(0,170,255,0)');
    ellipse(g, t[2], t[3], 2, 2, '#eafcff');
  });
  // bio-hull: blunt bow left, tapering stern right
  path(g, [[10, 62], [22, 44, 52, 34, 88, 36], [122, 38, 144, 48, 150, 60],
           [144, 74, 118, 84, 84, 86], [48, 88, 18, 80, 10, 62]],
    grad(g, 10, 34, 150, 88, [[0, '#9fb6c4'], [0.45, '#5e7e92'], [1, '#24384a']]), '#16242f', 1.9);
  // chitin spine plates along the back
  [34, 54, 74, 94, 114].forEach((x, i) => {
    const h = 14 - Math.abs(i - 2) * 2.5;
    path(g, [[x, 40], [x + 7, 40 - h], [x + 15, 40]],
      grad(g, x, 40 - h, x + 15, 40, [[0, '#c4d6e2'], [1, '#4a6478']]), '#16242f', 1.3);
  });
  // gill slits
  [44, 54, 64].forEach(x => line(g, [[x, 50], [x - 3, 72]], 'rgba(10,24,34,0.55)', 2.2));
  // belly keel line + segment arcs
  line(g, [[18, 70], [80, 80, 142, 66]], 'rgba(190,230,250,0.4)', 1.8);
  [70, 92, 114].forEach(x => line(g, [[x, 42], [x - 4, 62, x, 82]], 'rgba(10,24,34,0.4)', 1.6));
  // glowing window row
  [52, 72, 92, 112, 130].forEach(x => {
    glow(g, x, 62, 7, 'rgba(120,230,255,0.9)', 'rgba(0,170,255,0)');
    ellipse(g, x, 62, 2.8, 2.8, '#eafcff');
  });
  // core eye at the bow
  glow(g, 26, 58, 16, 'rgba(120,230,255,0.95)', 'rgba(0,170,255,0)');
  ellipse(g, 26, 58, 7.5, 9.5, grad(g, 19, 49, 33, 67,
    [[0, '#ffffff'], [0.35, '#2ec8e8'], [1, '#0a3a5e']]), '#16242f', 1.5);
  ellipse(g, 26, 58, 2.2, 6.2, '#04121e');
  ellipse(g, 23.6, 53.5, 1.7, 2.4, 'rgba(255,255,255,0.95)');
  // tail fin at the stern
  path(g, [[138, 48], [156, 34], [152, 56], [158, 76], [140, 70]],
    grad(g, 138, 34, 158, 76, [[0, '#7e9cb2'], [1, '#2c4658']]), '#16242f', 1.5);
  line(g, [[142, 52], [154, 44]], '#7ae8ff', 1.8);
  glow(g, 152, 60, 12, 'rgba(150,230,255,0.95)', 'rgba(0,150,255,0)');
  ellipse(g, 150, 60, 3.6, 4.6, '#ffffff');
}

function drawTankBoss(g: Ctx): void {
  // Alien siege beast, top-down: segmented shell, jointed legs,
  // bone cannons and a core eye. Cannons point down.
  mirrored(g, 80, () => {
    // jointed legs
    [[108, 34, 132, 20], [112, 58, 138, 54], [108, 84, 132, 98]].forEach(l => {
      line(g, [[l[0], l[1]], [(l[0] + l[2]) / 2 + 6, (l[1] + l[3]) / 2, l[2], l[3]]], '#3a1c14', 7);
      line(g, [[l[0], l[1]], [(l[0] + l[2]) / 2 + 6, (l[1] + l[3]) / 2, l[2], l[3]]], '#8a4a34', 3.6);
      path(g, [[l[2] - 3, l[3] - 4], [l[2] + 9, l[3]], [l[2] - 3, l[3] + 5]],
        '#e8dcc8', '#3a1c14', 1.2);
    });
    // side shell plate
    path(g, [[90, 26], [112, 22, 118, 52, 114, 84], [108, 98, 94, 98, 90, 84],
             [86, 56, 86, 36, 90, 26]],
      grad(g, 86, 22, 118, 98, [[0, '#d84a3a'], [1, '#6e180c']]), '#420c06', 1.6);
    line(g, [[92, 48], [114, 50]], 'rgba(0,0,0,0.4)', 1.8);
    line(g, [[92, 72], [112, 72]], 'rgba(0,0,0,0.4)', 1.8);
    glow(g, 102, 36, 9, 'rgba(255,190,90,0.9)', 'rgba(255,140,0,0)');
    ellipse(g, 102, 36, 3.4, 3.4, '#fff0c9');
  });
  // main shell: overlapping plates
  path(g, [[80, 14], [104, 22, 112, 52, 106, 86], [100, 102, 60, 102, 54, 86],
           [48, 52, 56, 22, 80, 14]],
    grad(g, 48, 14, 112, 102, [[0, '#e85a44'], [0.5, '#b03020'], [1, '#541208']]), '#420c06', 2);
  [36, 54, 74].forEach(y => {
    line(g, [[56, y], [80, y + 7, 104, y]], 'rgba(0,0,0,0.45)', 2.2);
    line(g, [[56, y - 2.4], [80, y + 4.6, 104, y - 2.4]], 'rgba(255,220,200,0.35)', 1.4);
  });
  // back spines
  [30, 46, 62].forEach(y => {
    path(g, [[74, y], [80, y - 12], [86, y]],
      grad(g, 74, y - 12, 86, y, [[0, '#f2e2cc'], [1, '#a8764e']]), '#420c06', 1.2);
  });
  // core eye
  glow(g, 80, 62, 24, 'rgba(255,200,90,0.95)', 'rgba(255,150,0,0)');
  ellipse(g, 80, 62, 11, 13, grad(g, 69, 49, 91, 75,
    [[0, '#ffffff'], [0.35, '#ffb03a'], [1, '#7e2c00']]), '#420c06', 1.7);
  ellipse(g, 80, 62, 3.4, 8.6, '#140a02');
  ellipse(g, 76.4, 55, 2.6, 3.8, 'rgba(255,255,255,0.95)');
  // energy veins to the cannons
  line(g, [[70, 70], [62, 84, 60, 98]], '#ffb03a', 2);
  line(g, [[90, 70], [98, 84, 100, 98]], '#ffb03a', 2);
  // bone cannons over the shell, barrels down
  mirrored(g, 80, () => {
    path(g, [[94, 70], [93, 108, 95, 116, 100, 118], [105, 116, 107, 108, 106, 70]],
      grad(g, 93, 70, 107, 118, [[0, '#f2e8d8'], [0.55, '#c4a888'], [1, '#7e5e3c']]), '#3a2412', 1.6);
    [82, 94, 106].forEach(y => line(g, [[94, y], [106, y]], 'rgba(58,36,18,0.6)', 1.8));
    ellipse(g, 100, 116, 5.6, 3.4, '#140c04');
    glow(g, 100, 116, 8, 'rgba(255,180,80,0.9)', 'rgba(255,120,0,0)');
    ellipse(g, 100, 115, 2.6, 1.8, '#fff0c9');
  });
}

// ---------- backgrounds (512x512, tileable) ----------
function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * Draw a scatter element plus its ±512 wrap copies, so the 512x512
 * background tiles seamlessly (repeat 4x4). Only copies whose centre
 * is within `r` of the tile are drawn, so interior elements cost one
 * draw. `fn(dx, dy)` must draw the element offset by (dx, dy) using
 * values captured before the call — never call rand() inside fn, or
 * each copy would differ and the seam would remain.
 */
function wrapped(x: number, y: number, r: number, fn: (dx: number, dy: number) => void): void {
  for (const dx of [-512, 0, 512]) {
    if (x + dx < -r || x + dx > 512 + r) continue;
    for (const dy of [-512, 0, 512]) {
      if (y + dy < -r || y + dy > 512 + r) continue;
      fn(dx, dy);
    }
  }
}


/** Top-down farmhouse: shadow, roof with ridge line and two slopes. */
function drawHouse(g: Ctx, x: number, y: number, w: number, h: number,
                   roof: string, roofDark: string, rot: number): void {
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  // ground shadow
  g.fillStyle = 'rgba(8,20,8,0.4)';
  g.fillRect(-w / 2 + 3, -h / 2 + 4, w, h);
  // walls peeking out under the eaves
  g.fillStyle = '#d8cbb2';
  g.fillRect(-w / 2 - 1.5, -h / 2 - 1.5, w + 3, h + 3);
  // two roof slopes, ridge along the long axis
  const horiz = w >= h;
  g.fillStyle = roof;
  g.fillRect(-w / 2, -h / 2, w, h);
  g.fillStyle = roofDark;
  if (horiz) g.fillRect(-w / 2, 0, w, h / 2);
  else g.fillRect(0, -h / 2, w / 2, h);
  // ridge + roof panel lines
  g.strokeStyle = 'rgba(0,0,0,0.45)';
  g.lineWidth = 1.4;
  g.beginPath();
  if (horiz) { g.moveTo(-w / 2, 0); g.lineTo(w / 2, 0); }
  else { g.moveTo(0, -h / 2); g.lineTo(0, h / 2); }
  g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.18)';
  g.lineWidth = 1;
  g.strokeRect(-w / 2 + 1, -h / 2 + 1, w - 2, h - 2);
  g.restore();
}

/** Ruined building, top-down: broken walls, collapsed roof, rubble. */
function drawRuin(g: Ctx, rand: () => number, x: number, y: number,
                  w: number, h: number, rot: number): void {
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  // scorch / dirt apron
  g.fillStyle = 'rgba(40,24,12,0.35)';
  g.beginPath();
  g.ellipse(2, 3, w * 0.72, h * 0.72, 0, 0, Math.PI * 2);
  g.fill();
  // floor slab
  g.fillStyle = '#6e5a44';
  g.fillRect(-w / 2, -h / 2, w, h);
  // collapsed roof: tilted dark slab covering part of the floor
  g.save();
  g.rotate(0.16);
  g.fillStyle = '#4a3a2c';
  g.fillRect(-w / 2 + 2, -h / 2 + 2, w * 0.62, h * 0.7);
  g.strokeStyle = 'rgba(0,0,0,0.5)';
  g.lineWidth = 1.2;
  for (let i = 1; i < 4; i++) {
    g.beginPath();
    g.moveTo(-w / 2 + 2 + (w * 0.62 * i) / 4, -h / 2 + 2);
    g.lineTo(-w / 2 + 2 + (w * 0.62 * i) / 4, -h / 2 + 2 + h * 0.7);
    g.stroke();
  }
  g.restore();
  // standing wall stubs (thick light edges, gaps where they fell)
  g.strokeStyle = '#c9b294';
  g.lineWidth = 3.4;
  g.lineCap = 'butt';
  const wall = (x0: number, y0: number, x1: number, y1: number) => {
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  };
  wall(-w / 2, -h / 2, w / 2 - w * 0.25, -h / 2);       // top, broken end
  wall(w / 2, -h / 2 + h * 0.3, w / 2, h / 2);          // right, partial
  wall(-w / 2, h / 2, w / 2 - w * 0.45, h / 2);         // bottom, half gone
  wall(-w / 2, -h / 2, -w / 2, h / 2 - h * 0.2);        // left
  // rubble speckle inside and spilling out
  for (let i = 0; i < 26; i++) {
    const rx = (rand() - 0.5) * w * 1.25;
    const ry = (rand() - 0.5) * h * 1.25;
    g.fillStyle = rand() < 0.5 ? 'rgba(201,178,148,0.8)' : 'rgba(70,52,36,0.8)';
    g.fillRect(rx, ry, 2 + rand() * 3, 1.6 + rand() * 2.4);
  }
  g.restore();
}

/** Oil storage tank, top-down: rusty disc with rim and hatch. */
function drawOilTank(g: Ctx, x: number, y: number, r: number, burnt: boolean): void {
  g.fillStyle = 'rgba(20,12,6,0.45)';
  g.beginPath(); g.arc(x + 3, y + 4, r, 0, Math.PI * 2); g.fill();
  const gr = g.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
  if (burnt) { gr.addColorStop(0, '#4a3a30'); gr.addColorStop(1, '#1c1410'); }
  else { gr.addColorStop(0, '#9a8874'); gr.addColorStop(0.7, '#77644e'); gr.addColorStop(1, '#4e3c2a'); }
  g.fillStyle = gr;
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  g.strokeStyle = burnt ? '#0e0a08' : '#4a3828';
  g.lineWidth = 1.8;
  g.beginPath(); g.arc(x, y, r - 1, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.lineWidth = 1.1;
  g.beginPath(); g.arc(x, y, r * 0.62, 0, Math.PI * 2); g.stroke();
  // rust streaks / soot
  g.fillStyle = burnt ? 'rgba(0,0,0,0.55)' : 'rgba(150,80,40,0.5)';
  g.beginPath(); g.arc(x + r * 0.3, y + r * 0.25, r * 0.34, 0, Math.PI * 2); g.fill();
  // hatch
  g.fillStyle = burnt ? '#2c2018' : '#6e5a44';
  g.beginPath(); g.arc(x, y, r * 0.2, 0, Math.PI * 2); g.fill();
}


/** Lake painted into the farmland texture (under the houses, so
 *  water never covers a roof): sand rim, shallows, deep centre,
 *  sun glints. Smooth blob shoreline via quadratic midpoints. */
function drawLake(g: Ctx, rand: () => number, cx: number, cy: number, r: number): void {
  const squashY = 0.6 + rand() * 0.2;
  const points = 9 + Math.floor(rand() * 4);
  const radii = Array.from({ length: points }, () => r * (0.72 + rand() * 0.45));
  const glints = Array.from({ length: 12 }, () => ({
    dx: (rand() - 0.5) * r * 1.5,
    dy: (rand() - 0.5) * r * 1.5 * squashY,
    len: 4 + rand() * 9,
    a: 0.25 + rand() * 0.5,
  }));
  const blob = (ox: number, oy: number, k: number) => {
    const pts = radii.map((rr, i) => {
      const a = (i / points) * Math.PI * 2;
      return [cx + ox + Math.cos(a) * rr * k, cy + oy + Math.sin(a) * rr * k * squashY] as const;
    });
    g.beginPath();
    for (let i = 0; i < points; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % points];
      const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
      if (i === 0) g.moveTo(mx, my);
      else g.quadraticCurveTo(p[0], p[1], mx, my);
    }
    g.closePath();
  };
  wrapped(cx, cy, r * 1.7, (ox, oy) => {
    g.fillStyle = 'rgba(196,178,128,0.9)';
    blob(ox, oy, 1.06); g.fill();
    g.fillStyle = 'rgba(94,178,196,0.95)';
    blob(ox, oy, 1.0); g.fill();
    const grad = g.createRadialGradient(
      cx + ox - r * 0.25, cy + oy - r * 0.2, r * 0.1, cx + ox, cy + oy, r * 1.05);
    grad.addColorStop(0, 'rgba(64,150,190,0.98)');
    grad.addColorStop(0.55, 'rgba(38,112,160,0.98)');
    grad.addColorStop(1, 'rgba(24,78,128,0.98)');
    g.fillStyle = grad;
    blob(ox, oy, 0.88); g.fill();
    const deep = g.createRadialGradient(cx + ox, cy + oy, 0, cx + ox, cy + oy, r * 0.55);
    deep.addColorStop(0, 'rgba(18,64,110,0.55)');
    deep.addColorStop(1, 'rgba(18,64,110,0)');
    g.fillStyle = deep;
    blob(ox, oy, 0.6); g.fill();
    g.lineCap = 'round';
    for (const gl of glints) {
      g.strokeStyle = `rgba(230,248,255,${gl.a})`;
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(cx + ox + gl.dx - gl.len / 2, cy + oy + gl.dy);
      g.lineTo(cx + ox + gl.dx + gl.len / 2, cy + oy + gl.dy);
      g.stroke();
    }
  });
}


/** Forest stands painted into the ground texture: scalloped
 *  canopies, sunlit top-left, ground shadow, painted back-to-front.
 *  Painted after lakes and before houses, so trees can fringe a
 *  lake but never grow on a roof. Desert gets sparse dry scrub. */
function drawForest(g: Ctx, rand: () => number, clusters: number, dry: boolean): void {
  for (let i = 0; i < clusters; i++) {
    const cx = rand() * 512, cy = rand() * 512;
    const clusterR = 38 + rand() * 52;
    const treeCount = 8 + Math.floor(rand() * 9);
    const trees = Array.from({ length: treeCount }, () => {
      const a = rand() * Math.PI * 2;
      const d = Math.sqrt(rand()) * clusterR;
      return {
        x: cx + Math.cos(a) * d,
        y: cy + Math.sin(a) * d * 0.8,
        r: (dry ? 7 : 10) + rand() * (dry ? 7 : 11),
        hue: dry ? 42 + rand() * 28 : 95 + rand() * 45,
      };
    }).sort((a, b) => a.y - b.y);
    for (const t of trees) {
      const lobes = 7 + Math.floor(rand() * 4);
      const radii = Array.from({ length: lobes }, () => t.r * (0.78 + rand() * 0.34));
      const tufts = Array.from({ length: 4 }, () => ({
        dx: (rand() - 0.5) * t.r * 0.9,
        dy: (rand() - 0.5) * t.r * 0.9 - t.r * 0.15,
        r: t.r * (0.22 + rand() * 0.2),
      }));
      const blob = (x: number, y: number) => {
        const pts = radii.map((rr, j) => {
          const a = (j / lobes) * Math.PI * 2;
          return [x + Math.cos(a) * rr, y + Math.sin(a) * rr * 0.88] as const;
        });
        g.beginPath();
        for (let j = 0; j < lobes; j++) {
          const p0 = pts[(j + lobes - 1) % lobes];
          const p1 = pts[j];
          const p2 = pts[(j + 1) % lobes];
          const p3 = pts[(j + 2) % lobes];
          if (j === 0) g.moveTo(p1[0], p1[1]);
          g.bezierCurveTo(
            p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6,
            p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6,
            p2[0], p2[1]);
        }
        g.closePath();
      };
      wrapped(t.x, t.y, t.r * 1.5, (ox, oy) => {
        const x = t.x + ox, y = t.y + oy;
        g.fillStyle = dry ? 'rgba(40,26,12,0.4)' : 'rgba(8,28,10,0.42)';
        blob(x + t.r * 0.22, y + t.r * 0.3);
        g.fill();
        const grad = g.createRadialGradient(
          x - t.r * 0.35, y - t.r * 0.4, t.r * 0.1, x, y, t.r * 1.15);
        const sat = dry ? 38 : 48;
        grad.addColorStop(0, `hsl(${t.hue}, ${sat}%, ${dry ? 27 : 32}%)`);
        grad.addColorStop(0.45, `hsl(${t.hue}, ${sat - 2}%, ${dry ? 20 : 23}%)`);
        grad.addColorStop(0.8, `hsl(${t.hue}, ${sat - 4}%, ${dry ? 16 : 18}%)`);
        grad.addColorStop(1, `hsl(${t.hue}, ${sat - 6}%, ${dry ? 12 : 13}%)`);
        g.fillStyle = grad;
        blob(x, y);
        g.fill();
        for (const tuft of tufts) {
          const tg = g.createRadialGradient(x + tuft.dx, y + tuft.dy, 0, x + tuft.dx, y + tuft.dy, tuft.r);
          tg.addColorStop(0, `hsla(${t.hue + 12}, ${sat + 4}%, ${dry ? 34 : 40}%, 0.4)`);
          tg.addColorStop(1, `hsla(${t.hue + 12}, ${sat + 4}%, ${dry ? 34 : 40}%, 0)`);
          g.fillStyle = tg;
          g.beginPath();
          g.arc(x + tuft.dx, y + tuft.dy, tuft.r, 0, Math.PI * 2);
          g.fill();
        }
      });
    }
  }
}

function drawFarmland(g: Ctx): void {
  // aerial farmland: green field grid with roads and tree lines
  const rand = rng(12345);
  g.fillStyle = '#1e3618';
  g.fillRect(0, 0, 512, 512);
  const cell = 64;
  const greens = ['#26471f', '#1f3d1b', '#2e5226', '#1c3817', '#355c2b', '#24431f', '#2b4c22'];
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      g.fillStyle = greens[Math.floor(rand() * greens.length)];
      g.fillRect(x * cell + 1, y * cell + 1, cell - 2, cell - 2);
      // crop rows
      g.fillStyle = 'rgba(0,0,0,0.13)';
      const horizontal = rand() < 0.5;
      for (let i = 6; i < cell - 4; i += 7) {
        if (horizontal) g.fillRect(x * cell + 2, y * cell + i, cell - 4, 2);
        else g.fillRect(x * cell + i, y * cell + 2, 2, cell - 4);
      }
      // speckle (wrapped: edge cells can spill past the tile border)
      for (let i = 0; i < 26; i++) {
        const sx = x * cell + rand() * cell, sy = y * cell + rand() * cell;
        g.fillStyle = rand() < 0.5 ? 'rgba(255,255,220,0.05)' : 'rgba(0,0,0,0.16)';
        wrapped(sx, sy, 3, (dx, dy) => g.fillRect(sx + dx, sy + dy, 2.4, 2.4));
      }
    }
  }
  // roads (diagonal, wraps for tiling)
  g.strokeStyle = 'rgba(170,160,130,0.34)';
  g.lineWidth = 5;
  // Wrap in both axes: the diagonals cross the top/bottom edges too.
  [-512, 0, 512].forEach(dx => [-512, 0, 512].forEach(dy => {
    g.beginPath();
    g.moveTo(dx - 40, dy + 552);
    g.lineTo(dx + 300, dy - 40);
    g.stroke();
    g.beginPath();
    g.moveTo(dx + 140, dy + 552);
    g.lineTo(dx + 470, dy - 40);
    g.stroke();
  }));
  // two lakes, painted before the houses so roofs stay on top
  drawLake(g, rand, 90 + rand() * 140, 90 + rand() * 140, 52 + rand() * 22);
  drawLake(g, rand, 300 + rand() * 140, 300 + rand() * 140, 44 + rand() * 20);
  drawForest(g, rand, 8, false);
  // scattered farmhouses and barns, spread over the whole tile
  const roofs: [string, string][] = [
    ['#a83c2a', '#7e2a1c'], ['#8a8f96', '#5e646c'], ['#7a5a3a', '#573e26'],
    ['#b85a34', '#8a3e20'], ['#5e6e7e', '#3e4c5a'],
  ];
  for (let i = 0; i < 15; i++) {
    const x = rand() * 512, y = rand() * 512;
    const barn = i < 3;
    const w = barn ? 42 : 24 + rand() * 16;
    const h = barn ? 26 : 17 + rand() * 12;
    const roof = barn ? ['#b03024', '#7e1c12'] as [string, string]
                      : roofs[Math.floor(rand() * roofs.length)];
    const rot = (rand() - 0.5) * 1.4;
    // small dirt patch under each house
    const patchR = 26 + rand() * 18;
    wrapped(x, y, 60, (dx, dy) => {
      g.fillStyle = 'rgba(168,148,110,0.28)';
      g.beginPath();
      g.ellipse(x + dx, y + dy, patchR, patchR * 0.78, rot, 0, Math.PI * 2);
      g.fill();
      drawHouse(g, x + dx, y + dy, w, h, roof[0], roof[1], rot);
    });
  }
}

function drawDesert(g: Ctx): void {
  // brown rocky desert terrain with ridges and dry washes
  const rand = rng(67890);
  // Vertical gradient with matching ends, so it tiles (the old
  // diagonal gradient mismatched at every seam).
  const base = g.createLinearGradient(0, 0, 0, 512);
  base.addColorStop(0, '#8a5a34');
  base.addColorStop(0.5, '#7a4c28');
  base.addColorStop(1, '#8a5a34');
  g.fillStyle = base;
  g.fillRect(0, 0, 512, 512);
  // large soft tonal patches (drawn wrapped for tiling)
  for (let i = 0; i < 46; i++) {
    const x = rand() * 512, y = rand() * 512, r = 40 + rand() * 110;
    const dark = rand() < 0.55;
    [-512, 0, 512].forEach(dx => [-512, 0, 512].forEach(dy => {
      const gr = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      gr.addColorStop(0, dark ? 'rgba(70,40,18,0.34)' : 'rgba(196,140,84,0.30)');
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
    }));
  }
  // rocky speckle (wrapped at the edges)
  for (let i = 0; i < 5200; i++) {
    const x = rand() * 512, y = rand() * 512;
    const w = 1.8 + rand() * 2.6, h = 1.4 + rand() * 2;
    g.fillStyle = rand() < 0.5 ? 'rgba(52,30,14,0.5)' : 'rgba(214,164,104,0.45)';
    wrapped(x, y, 5, (dx, dy) => g.fillRect(x + dx, y + dy, w, h));
  }
  // ridge lines (points fixed first, then drawn wrapped)
  for (let i = 0; i < 26; i++) {
    let x = rand() * 512, y = rand() * 512;
    const pts: [number, number][] = [[x, y]];
    for (let s = 0; s < 7; s++) {
      x += (rand() - 0.3) * 56;
      y += (rand() - 0.5) * 44;
      pts.push([x, y]);
    }
    // Bounding-box centre/radius decides which wrap copies are needed.
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const r = Math.max(Math.max(...xs) - Math.min(...xs),
                       Math.max(...ys) - Math.min(...ys)) / 2 + 3;
    wrapped(cx, cy, r, (dx, dy) => {
      const trace = () => {
        g.beginPath();
        g.moveTo(pts[0][0] + dx, pts[0][1] + dy);
        for (let s = 1; s < pts.length; s++) g.lineTo(pts[s][0] + dx, pts[s][1] + dy);
      };
      trace();
      g.strokeStyle = 'rgba(58,34,16,0.55)';
      g.lineWidth = 2.2;
      g.stroke();
      trace();
      g.strokeStyle = 'rgba(226,178,118,0.4)';
      g.lineWidth = 1.2;
      g.stroke();
    });
  }
  drawForest(g, rand, 3, true);
  // --- post-apocalyptic ruins and oilfields, scattered loose ---
  // ruined buildings spread over the whole tile
  for (let i = 0; i < 9; i++) {
    const x = rand() * 512, y = rand() * 512;
    const w = 32 + rand() * 30, h = 24 + rand() * 22;
    const rot = (rand() - 0.5) * 1.6;
    const seed = Math.floor(rand() * 1e9);
    wrapped(x, y, 70, (dx, dy) => {
      drawRuin(g, rng(seed), x + dx, y + dy, w, h, rot);
    });
  }
  // oil stains
  for (let i = 0; i < 10; i++) {
    const x = rand() * 512, y = rand() * 512;
    const rx = 22 + rand() * 38, ry = rx * (0.5 + rand() * 0.4);
    const rot = rand() * Math.PI;
    wrapped(x, y, 70, (dx, dy) => {
      g.fillStyle = 'rgba(18,12,8,0.30)';
      g.beginPath();
      g.ellipse(x + dx, y + dy, rx, ry, rot, 0, Math.PI * 2);
      g.fill();
    });
  }
  // storage tanks, one burnt
  for (let i = 0; i < 7; i++) {
    const x = rand() * 512, y = rand() * 512;
    const r = 17 + rand() * 9;
    const burnt = i === 0;
    wrapped(x, y, 40, (dx, dy) => drawOilTank(g, x + dx, y + dy, r, burnt));
  }
  // pipelines: a few long rusty runs crossing the tile
  for (let i = 0; i < 3; i++) {
    let x = rand() * 512, y = rand() * 512;
    const pts: [number, number][] = [[x, y]];
    const ang = rand() * Math.PI * 2;
    for (let s = 0; s < 4; s++) {
      x += Math.cos(ang + (rand() - 0.5) * 0.7) * 90;
      y += Math.sin(ang + (rand() - 0.5) * 0.7) * 90;
      pts.push([x, y]);
    }
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const r = Math.max(Math.max(...xs) - Math.min(...xs),
                       Math.max(...ys) - Math.min(...ys)) / 2 + 4;
    wrapped(cx, cy, r, (dx, dy) => {
      g.strokeStyle = '#3a2c20';
      g.lineWidth = 3.4;
      g.beginPath();
      g.moveTo(pts[0][0] + dx, pts[0][1] + dy);
      for (let s = 1; s < pts.length; s++) g.lineTo(pts[s][0] + dx, pts[s][1] + dy);
      g.stroke();
      g.strokeStyle = 'rgba(214,164,104,0.35)';
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(pts[0][0] + dx, pts[0][1] + dy - 1);
      for (let s = 1; s < pts.length; s++) g.lineTo(pts[s][0] + dx, pts[s][1] + dy - 1);
      g.stroke();
    });
  }
  // derricks
  for (let i = 0; i < 3; i++) {
    const x = rand() * 512, y = rand() * 512;
    const rot = rand() * Math.PI;
    const s = 13 + rand() * 5;
    wrapped(x, y, 34, (dx, dy) => {
      g.save();
      g.translate(x + dx, y + dy);
      g.rotate(rot);
      g.fillStyle = 'rgba(20,12,6,0.4)';
      g.fillRect(-s + 3, -s + 4, s * 2, s * 2);
      g.strokeStyle = '#2c2016';
      g.lineWidth = 2.8;
      g.strokeRect(-s, -s, s * 2, s * 2);
      g.lineWidth = 1.7;
      g.beginPath();
      g.moveTo(-s, -s); g.lineTo(s, s);
      g.moveTo(s, -s); g.lineTo(-s, s);
      g.stroke();
      g.fillStyle = '#57432e';
      g.fillRect(-5, -5, 10, 10);
      g.restore();
    });
  }
  // pumpjacks
  for (let i = 0; i < 4; i++) {
    const x = rand() * 512, y = rand() * 512;
    const rot = rand() * Math.PI * 2;
    wrapped(x, y, 34, (dx, dy) => {
      g.save();
      g.translate(x + dx, y + dy);
      g.rotate(rot);
      g.fillStyle = 'rgba(20,12,6,0.45)';
      g.fillRect(-18, -3, 38, 11);
      g.fillStyle = '#7a4a28';
      g.fillRect(-20, -3.4, 40, 6.8);
      g.fillStyle = '#5e3820';
      g.fillRect(-4.5, -7, 9, 14);
      g.beginPath();
      g.moveTo(20, -3.4); g.lineTo(27, 2.2); g.lineTo(20, 5.6);
      g.closePath(); g.fill();
      g.restore();
    });
  }
  // dry washes
  g.strokeStyle = 'rgba(216,172,112,0.30)';
  g.lineWidth = 3;
  [-512, 0, 512].forEach(dx => [-512, 0, 512].forEach(dy => {
    g.beginPath();
    g.moveTo(dx + 60, dy + 532);
    g.bezierCurveTo(dx + 180, dy + 380, dx + 120, dy + 220, dx + 280, dy - 20);
    g.stroke();
  }));
}

function drawOcean(g: Ctx): void {
  // deep blue ocean with wave speckles
  const rand = rng(24680);
  const base = g.createLinearGradient(0, 0, 0, 512);
  // Matching ends so the gradient tiles vertically.
  base.addColorStop(0, '#16265c');
  base.addColorStop(0.5, '#0c183e');
  base.addColorStop(1, '#16265c');
  g.fillStyle = base;
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 34; i++) {
    const x = rand() * 512, y = rand() * 512, r = 50 + rand() * 130;
    // Colour chosen once, outside the wrap loop — picking it inside
    // gave each of the 9 copies a different colour (visible seams).
    const colour = rand() < 0.5 ? 'rgba(40,70,150,0.28)' : 'rgba(6,12,36,0.3)';
    [-512, 0, 512].forEach(dx => [-512, 0, 512].forEach(dy => {
      const gr = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      gr.addColorStop(0, colour);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
    }));
  }
  // wave glints: short diagonal strokes
  for (let i = 0; i < 1500; i++) {
    const x = rand() * 512, y = rand() * 512;
    const len = 3 + rand() * 7;
    g.strokeStyle = `rgba(170,205,255,${0.10 + rand() * 0.30})`;
    g.lineWidth = 1.1;
    wrapped(x, y, len + 2, (dx, dy) => {
      g.beginPath();
      g.moveTo(x + dx, y + dy);
      g.lineTo(x + dx + len * 0.55, y + dy + len);
      g.stroke();
    });
  }
}

// ---------- registry ----------
const F = (hull: [string, string, string], wing: [string, string], edge: string,
           canopy: string, accent: string, glowColor: string, glowFade: string,
           wingShape: FighterStyle['wingShape'], extra?: Partial<FighterStyle>): FighterStyle =>
  ({ hull, wing, edge, canopy, accent, glowColor, glowFade, wingShape, ...extra });

const PAINTERS: Record<string, { w: number; h: number; dw: number; dh: number; paint: Painter }> = {
  // player: red fighter, nose up
  'player/ship.png': { w: 256, h: 256, dw: 100, dh: 100, paint: drawPlayerShip },

  'enemies/dive_scout.png': { w: 256, h: 256, dw: 100, dh: 100, paint: fighterDown(
    F(['#f2f6fa', '#aebccb', '#5e6e80'], ['#dfe9f2', '#7e94a9'], '#2e3d4c', '#3aa8e8',
      '#2e9ae8', 'rgba(120,215,255,0.95)', 'rgba(0,150,255,0)', 'swept', { pods: true })) },
  'enemies/interceptor.png': { w: 256, h: 256, dw: 100, dh: 100, paint: fighterDown(
    F(['#f2a45e', '#c86a24', '#6e380c'], ['#e88a3a', '#8a4a12'], '#422206', '#ffe0b8',
      '#ffd98a', 'rgba(255,190,90,0.95)', 'rgba(255,140,0,0)', 'delta')) },
  'enemies/heavy_fighter.png': { w: 256, h: 256, dw: 100, dh: 100, paint: fighterDown(
    F(['#f26ae0', '#c224b0', '#6e0e62'], ['#d83ac4', '#7e1470'], '#420838', '#ffe0fa',
      '#ff9af2', 'rgba(255,140,245,0.95)', 'rgba(255,0,220,0)', 'broad', { pods: true })) },
  'enemies/elite_interceptor.png': { w: 256, h: 256, dw: 100, dh: 100, paint: fighterDown(
    F(['#ffe98a', '#e8b81e', '#8a6206'], ['#f7d94e', '#a87e0e'], '#544006', '#fff6c9',
      '#fff0a8', 'rgba(255,230,130,0.95)', 'rgba(255,200,0,0)', 'prong')) },
  'enemies/laser_destroyer.png': { w: 256, h: 256, dw: 100, dh: 100, paint: fighterDown(
    F(['#f7f2e8', '#c9bda6', '#6e6250'], ['#e8dcc4', '#8a7a5c'], '#3d3628', '#e8384e',
      '#e8a81e', 'rgba(255,170,90,0.95)', 'rgba(255,120,0,0)', 'broad', { pods: true, fins: true })) },
  'enemies/laser_fighter.png': { w: 256, h: 256, dw: 100, dh: 100, paint: fighterDown(
    F(['#eef0f7', '#a9aec9', '#565e80'], ['#d9dcf2', '#767ea9'], '#2c3050', '#b45ef2',
      '#c98aff', 'rgba(210,150,255,0.95)', 'rgba(160,60,255,0)', 'swept', { fins: true })) },
  'enemies/missile_fighter.png': { w: 256, h: 256, dw: 100, dh: 100, paint: fighterDown(
    F(['#f2c45e', '#c88a1e', '#6e4a06'], ['#e8aa34', '#8a620e'], '#423006', '#fff0c9',
      '#ffe98a', 'rgba(255,210,110,0.95)', 'rgba(255,170,0,0)', 'bat', { fins: true })) },
  'enemies/drone_carrier.png': { w: 256, h: 256, dw: 100, dh: 100, paint: fighterDown(
    F(['#7ae8ff', '#1e9ad8', '#0a4a70'], ['#4ecdf2', '#126e9a'], '#06304a', '#eafcff',
      '#a8f2ff', 'rgba(140,235,255,0.95)', 'rgba(0,190,255,0)', 'broad', { pods: true })) },
  'enemies/missile_cruiser.png': { w: 256, h: 256, dw: 100, dh: 100, paint: fighterDown(
    F(['#f2b45e', '#c87e24', '#6e420c'], ['#e89a3a', '#8a5412'], '#422806', '#2e9ae8',
      '#3aa8e8', 'rgba(120,215,255,0.95)', 'rgba(0,150,255,0)', 'bat', { pods: true })) },

  'enemies/aa_turret.png': { w: 256, h: 256, dw: 100, dh: 100, paint: drawAaTurret },
  'enemies/alien_core.png': { w: 256, h: 256, dw: 100, dh: 100, paint: drawAlienCore },
  'enemies/artillery_carrier.png': { w: 256, h: 256, dw: 100, dh: 100, paint: drawArtilleryCarrier },
  'enemies/bullet_tower.png': { w: 256, h: 256, dw: 100, dh: 100, paint: drawBulletTower },
  'enemies/fairy.png': { w: 256, h: 256, dw: 100, dh: 100, paint: drawFairy },
  'enemies/laser_tower.png': { w: 256, h: 256, dw: 100, dh: 100, paint: drawLaserTower },
  'enemies/missile_silo.png': { w: 256, h: 256, dw: 100, dh: 100, paint: drawMissileSilo },
  'enemies/missile_truck.png': { w: 256, h: 256, dw: 100, dh: 100, paint: drawMissileTruck },
  'enemies/parasite_tank.png': { w: 256, h: 256, dw: 100, dh: 100, paint: drawParasiteTank },
  'enemies/scout_drone.png': { w: 256, h: 256, dw: 100, dh: 100, paint: drawScoutDrone },
  'enemies/serpent_drone.png': { w: 256, h: 256, dw: 100, dh: 100, paint: drawSerpentDrone },
  'enemies/ufo.png': { w: 256, h: 256, dw: 100, dh: 100, paint: drawUfo },
  'enemies/walker_mech.png': { w: 256, h: 256, dw: 100, dh: 100, paint: drawWalkerMech },

  'bosses/bomber_boss.png': { w: 512, h: 384, dw: 160, dh: 120, paint: drawBomberBoss },
  'bosses/carrier_boss.png': { w: 512, h: 384, dw: 160, dh: 120, paint: drawCarrierBoss },
  'bosses/tank_boss.png': { w: 512, h: 384, dw: 160, dh: 120, paint: drawTankBoss },

  'bg/bg1.png': { w: 512, h: 512, dw: 512, dh: 512, paint: drawFarmland },
  'bg/bg2.png': { w: 512, h: 512, dw: 512, dh: 512, paint: drawDesert },
  'bg/bg3.png': { w: 512, h: 512, dw: 512, dh: 512, paint: drawOcean },
};

/** All sprite keys, same paths the PNG files used to have. */
export const SPRITE_KEYS = Object.keys(PAINTERS);

/** Paint one sprite to a fresh canvas, or null if the key is unknown. */
export function paintSprite(key: string): HTMLCanvasElement | null {
  const entry = PAINTERS[key];
  if (!entry) return null;
  return makeCanvas(entry.w, entry.h, entry.dw, entry.dh, entry.paint);
}
