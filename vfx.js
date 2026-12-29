/**
 * VFX engine: particle background (floating notes/stars), cursor glow, 3D card tilt,
 * button ripples, and event effects (correct / wrong / round splash / combo / victory).
 * Exposes window.VFX — app.js calls it safely via optional chaining.
 */
(() => {
  'use strict';

  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const NOTE_GLYPHS = ['♪', '♫', '♬', '★', '✦', '♩'];
  const PALETTE = ['#a78bfa', '#f472b6', '#22d3ee', '#fde68a', '#818cf8'];

  // ---------- Layers ----------
  const canvas = document.createElement('canvas');
  canvas.id = 'vfxCanvas';
  document.body.prepend(canvas);

  const glow = document.createElement('div');
  glow.id = 'cursorGlow';
  document.body.appendChild(glow);

  const layer = document.createElement('div');
  layer.id = 'vfxLayer';
  document.body.appendChild(layer);

  // SVG gradient used by timer ring
  const svgNS = 'http://www.w3.org/2000/svg';
  const defsSvg = document.createElementNS(svgNS, 'svg');
  defsSvg.setAttribute('width', '0');
  defsSvg.setAttribute('height', '0');
  defsSvg.style.position = 'absolute';
  defsSvg.innerHTML = `
    <defs>
      <linearGradient id="ringGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#22d3ee"/>
        <stop offset="50%" stop-color="#a78bfa"/>
        <stop offset="100%" stop-color="#f472b6"/>
      </linearGradient>
    </defs>`;
  document.body.appendChild(defsSvg);

  // ---------- Particle background ----------
  const ctx = canvas.getContext('2d');
  let W = 0;
  let H = 0;
  let particles = [];
  let mouse = { x: 0.5, y: 0.5 };
  let boost = 0; // temporary intensity burst (e.g. on correct)

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    canvas.style.width = `${W}px`;
    canvas.style.height = `${H}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const target = Math.min(70, Math.round((W * H) / 24000));
    while (particles.length < target) particles.push(makeParticle(true));
    particles.length = target;
  }

  function makeParticle(randomY = false) {
    const isGlyph = Math.random() < 0.45;
    return {
      x: Math.random() * W,
      y: randomY ? Math.random() * H : H + 30,
      r: 1.2 + Math.random() * 2.6,
      size: 12 + Math.random() * 20,
      vy: 0.25 + Math.random() * 0.7,
      vx: (Math.random() - 0.5) * 0.3,
      depth: 0.3 + Math.random() * 0.9,
      phase: Math.random() * Math.PI * 2,
      glyph: isGlyph ? NOTE_GLYPHS[Math.floor(Math.random() * NOTE_GLYPHS.length)] : null,
      color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
      alpha: 0.18 + Math.random() * 0.4,
    };
  }

  let last = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    if (document.hidden) return;
    const dt = Math.min(2, (t - last) / 16.6 || 1);
    last = t;
    ctx.clearRect(0, 0, W, H);

    const px = (mouse.x - 0.5) * 40;
    const py = (mouse.y - 0.5) * 24;
    boost *= 0.96;

    for (const p of particles) {
      p.y -= p.vy * dt * (1 + boost * 2.5);
      p.x += (p.vx + Math.sin(t / 1400 + p.phase) * 0.25) * dt;
      if (p.y < -40) Object.assign(p, makeParticle(false));

      const x = p.x + px * p.depth;
      const y = p.y + py * p.depth;
      ctx.globalAlpha = Math.min(1, p.alpha * (1 + boost));
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 12;

      if (p.glyph) {
        ctx.font = `${p.size}px sans-serif`;
        ctx.fillText(p.glyph, x, y);
      } else {
        ctx.beginPath();
        ctx.arc(x, y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }

  if (!reduceMotion) {
    resize();
    window.addEventListener('resize', resize);
    requestAnimationFrame(frame);
  } else {
    canvas.style.display = 'none';
  }

  // ---------- Cursor glow + parallax ----------
  let gx = 0;
  let gy = 0;
  window.addEventListener('pointermove', (e) => {
    mouse.x = e.clientX / window.innerWidth;
    mouse.y = e.clientY / window.innerHeight;
    gx = e.clientX;
    gy = e.clientY;
    glow.style.transform = `translate(${gx}px, ${gy}px)`;
  }, { passive: true });

  // ---------- 3D tilt on cards / mode buttons ----------
  function bindTilt() {
    if (reduceMotion || !window.matchMedia('(hover: hover)').matches) return;
    document.addEventListener('pointermove', (e) => {
      const el = e.target.closest?.('.card:not(.game-stage), .mode-btn');
      document.querySelectorAll('.tilting').forEach((n) => {
        if (n !== el) {
          n.classList.remove('tilting');
          n.style.transform = '';
        }
      });
      if (!el) return;
      const r = el.getBoundingClientRect();
      const nx = (e.clientX - r.left) / r.width - 0.5;
      const ny = (e.clientY - r.top) / r.height - 0.5;
      el.classList.add('tilting');
      el.style.transform = `perspective(900px) rotateX(${(-ny * 4).toFixed(2)}deg) rotateY(${(nx * 5).toFixed(2)}deg) translateY(-2px)`;
    }, { passive: true });
    document.addEventListener('pointerleave', () => {
      document.querySelectorAll('.tilting').forEach((n) => {
        n.classList.remove('tilting');
        n.style.transform = '';
      });
    });
  }
  bindTilt();

  // ---------- Button ripples ----------
  document.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest?.('.btn, .choice-btn, .cat-chip, .mode-btn, .preset-pill');
    if (!btn || btn.disabled) return;
    const r = btn.getBoundingClientRect();
    const size = Math.max(r.width, r.height);
    const rip = document.createElement('span');
    rip.className = 'ripple';
    rip.style.width = rip.style.height = `${size}px`;
    rip.style.left = `${e.clientX - r.left - size / 2}px`;
    rip.style.top = `${e.clientY - r.top - size / 2}px`;
    if (getComputedStyle(btn).position === 'static') btn.style.position = 'relative';
    btn.style.overflow = 'hidden';
    btn.appendChild(rip);
    setTimeout(() => rip.remove(), 650);
  });

  // ---------- Helpers ----------
  function el(cls, html = '') {
    const d = document.createElement('div');
    d.className = cls;
    if (html) d.innerHTML = html;
    layer.appendChild(d);
    return d;
  }

  function removeLater(node, ms) {
    setTimeout(() => node.remove(), ms);
  }

  function sparks(x, y, count = 22, colors = PALETTE) {
    if (reduceMotion) return;
    for (let i = 0; i < count; i++) {
      const s = document.createElement('div');
      s.className = 'vfx-spark';
      const ang = Math.random() * Math.PI * 2;
      const dist = 60 + Math.random() * 140;
      s.style.left = `${x}px`;
      s.style.top = `${y}px`;
      s.style.background = colors[i % colors.length];
      s.style.boxShadow = `0 0 12px ${colors[i % colors.length]}`;
      s.style.setProperty('--dx', `${Math.cos(ang) * dist}px`);
      s.style.setProperty('--dy', `${Math.sin(ang) * dist}px`);
      layer.appendChild(s);
      removeLater(s, 850);
    }
  }

  function confetti(opts) {
    if (reduceMotion || typeof window.confetti !== 'function') return;
    window.confetti({ zIndex: 80, disableForReducedMotion: true, ...opts });
  }

  function shakeStage() {
    const stage = document.querySelector('.game-stage');
    if (!stage) return;
    stage.classList.remove('vfx-shake');
    void stage.offsetWidth;
    stage.classList.add('vfx-shake');
    setTimeout(() => stage.classList.remove('vfx-shake'), 520);
  }

  // ---------- Public API ----------
  const VFX = {
    correct(points = 0, streak = 0) {
      boost = 1;
      removeLater(el('vfx-flash good'), 750);
      if (points) removeLater(el('vfx-points', `+${points}`), 1550);

      const stage = document.querySelector('.stage-screen');
      const rect = stage?.getBoundingClientRect();
      const cx = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
      const cy = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
      sparks(cx, cy, 28, ['#10b981', '#6ee7b7', '#fde68a', '#22d3ee']);

      confetti({
        particleCount: 70 + Math.min(streak, 5) * 20,
        spread: 80,
        startVelocity: 42,
        origin: { x: cx / window.innerWidth, y: cy / window.innerHeight },
        colors: ['#a78bfa', '#f472b6', '#22d3ee', '#fde68a', '#10b981'],
      });

      if (streak >= 2) {
        removeLater(el('vfx-combo', `🔥 COMBO x${streak}`), 1350);
        confetti({ particleCount: 40, angle: 60, spread: 55, origin: { x: 0, y: 0.7 } });
        confetti({ particleCount: 40, angle: 120, spread: 55, origin: { x: 1, y: 0.7 } });
      }
    },

    wrong() {
      removeLater(el('vfx-flash bad'), 750);
      shakeStage();
    },

    roundStart(label = '') {
      boost = 0.6;
      removeLater(el('vfx-flash round'), 950);
      if (label) {
        const splash = el('vfx-splash', `<span>${label}</span>`);
        removeLater(splash, 1050);
      }
    },

    victory() {
      boost = 1.5;
      if (reduceMotion || typeof window.confetti !== 'function') return;
      const end = Date.now() + 2600;
      (function loop() {
        confetti({ particleCount: 6, angle: 60, spread: 60, origin: { x: 0, y: 0.8 } });
        confetti({ particleCount: 6, angle: 120, spread: 60, origin: { x: 1, y: 0.8 } });
        if (Date.now() < end) requestAnimationFrame(loop);
      })();
      confetti({ particleCount: 160, spread: 120, startVelocity: 55, origin: { y: 0.55 } });
    },

    bumpScores() {
      document.querySelectorAll('.score-row.is-me .score-points').forEach((n) => {
        n.classList.remove('bump');
        void n.offsetWidth;
        n.classList.add('bump');
      });
    },
  };

  window.VFX = VFX;
})();
