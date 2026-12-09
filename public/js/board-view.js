import { BLACK, WHITE, EMPTY, COLS, formatCoord, parseCoord, isLegal } from './engine.js';

const STAR_POINTS = [3, 9, 15];
const WOOD = '#dcb35c';
const LINE = '#3b2a12';

export function createBoardView(canvas, handlers = {}) {
  const ctx = canvas.getContext('2d');
  let view = { game: null, dead: new Set(), hover: null, scoring: false, koPoints: [] };
  let m = { pad: 40, cell: 40, css: 800 };

  const px = (v) => m.pad + v * m.cell;

  function resize() {
    const wrap = canvas.parentElement.getBoundingClientRect();
    const css = Math.max(320, Math.floor(Math.min(wrap.width || 800, window.innerHeight - 140)));
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = `${css}px`;
    canvas.style.height = `${css}px`;
    canvas.width = Math.round(css * dpr);
    canvas.height = Math.round(css * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const pad = Math.round(css * 0.055);
    m = { pad, cell: (css - 2 * pad) / 18, css };
    draw();
  }

  function cellFromEvent(ev) {
    const rect = canvas.getBoundingClientRect();
    const gx = (ev.clientX - rect.left - m.pad) / m.cell;
    const gy = (ev.clientY - rect.top - m.pad) / m.cell;
    const cx = Math.round(gx);
    const cy = Math.round(gy);
    if (cx < 0 || cy < 0 || cx > 18 || cy > 18) return null;
    if (Math.abs(gx - cx) > 0.45 || Math.abs(gy - cy) > 0.45) return null;
    return { x: cx, y: cy };
  }

  function drawStone(x, y, color, alpha) {
    const r = m.cell * 0.46;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(px(x), px(y), r, 0, Math.PI * 2);
    ctx.fillStyle = color === BLACK ? '#111' : '#f7f7f2';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = color === BLACK ? '#000' : '#888';
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function draw() {
    const { css } = m;
    ctx.clearRect(0, 0, css, css);
    ctx.fillStyle = WOOD;
    ctx.fillRect(0, 0, css, css);

    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    for (let i = 0; i < 19; i++) {
      ctx.beginPath();
      ctx.moveTo(px(0), px(i));
      ctx.lineTo(px(18), px(i));
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(px(i), px(0));
      ctx.lineTo(px(i), px(18));
      ctx.stroke();
    }

    ctx.fillStyle = LINE;
    for (const sx of STAR_POINTS) {
      for (const sy of STAR_POINTS) {
        ctx.beginPath();
        ctx.arc(px(sx), px(sy), Math.max(2.5, m.cell * 0.09), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.font = `${Math.max(10, Math.round(m.cell * 0.36))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < 19; i++) {
      ctx.fillText(COLS[i], px(i), m.pad / 2);
      ctx.fillText(String(19 - i), m.pad / 2, px(i));
    }

    const game = view.game;
    if (!game) return;

    for (let y = 0; y < 19; y++) {
      for (let x = 0; x < 19; x++) {
        const v = game.board[y * 19 + x];
        if (v === EMPTY) continue;
        const coord = formatCoord(x, y);
        const isDead = view.dead.has(coord);
        drawStone(x, y, v, isDead ? 0.35 : 1);
        if (isDead) {
          const r = m.cell * 0.28;
          ctx.strokeStyle = '#c0392b';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(px(x) - r, px(y) - r);
          ctx.lineTo(px(x) + r, px(y) + r);
          ctx.moveTo(px(x) + r, px(y) - r);
          ctx.lineTo(px(x) - r, px(y) + r);
          ctx.stroke();
        }
      }
    }

    const last = game.moves.at(-1);
    if (last && last.type === 'place') {
      ctx.strokeStyle = '#e74c3c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px(last.x), px(last.y), m.cell * 0.2, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (!view.scoring) {
      for (const coord of view.koPoints) {
        const p = parseCoord(coord);
        if (!p) continue;
        ctx.strokeStyle = '#c0392b';
        ctx.lineWidth = 2;
        ctx.strokeRect(px(p.x) - m.cell * 0.3, px(p.y) - m.cell * 0.3, m.cell * 0.6, m.cell * 0.6);
      }
    }

    const h = view.hover;
    if (h && !view.scoring && !game.over && game.board[h.y * 19 + h.x] === EMPTY) {
      if (isLegal(game, h.x, h.y).ok) {
        const color = game.turn === 'b' ? BLACK : WHITE;
        drawStone(h.x, h.y, color, 0.45);
      } else {
        ctx.strokeStyle = '#c0392b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(px(h.x) - m.cell * 0.3, px(h.y) - m.cell * 0.3);
        ctx.lineTo(px(h.x) + m.cell * 0.3, px(h.y) + m.cell * 0.3);
        ctx.moveTo(px(h.x) + m.cell * 0.3, px(h.y) - m.cell * 0.3);
        ctx.lineTo(px(h.x) - m.cell * 0.3, px(h.y) + m.cell * 0.3);
        ctx.stroke();
      }
    }
  }

  canvas.addEventListener('click', (ev) => {
    const cell = cellFromEvent(ev);
    if (!cell) return;
    if (view.scoring) handlers.onToggleDead?.(formatCoord(cell.x, cell.y));
    else handlers.onPlay?.(cell);
  });

  canvas.addEventListener('mousemove', (ev) => {
    const cell = cellFromEvent(ev);
    const next = cell ? { x: cell.x, y: cell.y } : null;
    if (next?.x === view.hover?.x && next?.y === view.hover?.y) return;
    view.hover = next;
    handlers.onHover?.(next ? formatCoord(next.x, next.y) : null);
    draw();
  });

  canvas.addEventListener('mouseleave', () => {
    if (!view.hover) return;
    view.hover = null;
    handlers.onHover?.(null);
    draw();
  });

  window.addEventListener('resize', resize);
  resize();

  return {
    set(next) {
      view = { ...view, ...next };
      draw();
    },
    resize,
    cellCenter(x, y) {
      const rect = canvas.getBoundingClientRect();
      return { clientX: rect.left + px(x), clientY: rect.top + px(y) };
    },
  };
}
