/** How many solutions share one sheet when they are grouped at the back. */
export const SOLUTIONS_PER_PAGE = 4;

/** Title-page line under the book title. Count follows the mazes in the book. */
export function puzzleSubtitle(mazeCount: number): string {
  const n = Math.max(0, Math.floor(mazeCount));
  return `${n} puzzle${n === 1 ? '' : 's'}`;
}

export interface SolutionFrame {
  cellX: number;
  cellY: number;
  cellW: number;
  cellH: number;
  labelSize: number;
  /** Horizontal center of the label. */
  labelX: number;
  /** Baseline of the single-line label. */
  labelY: number;
  /** Box the solution image is contained in, under the label. */
  imageX: number;
  imageY: number;
  imageMaxW: number;
  imageMaxH: number;
}

/**
 * Slots for a solution sheet. Four solutions use a 2×2 grid. Fewer stay the
 * same size and are centered: one in the middle, two in a row, three with
 * the last centered under the first pair.
 */
export function solutionFrames(pageW: number, pageH: number, count: number): SolutionFrame[] {
  const n = Math.max(0, Math.min(SOLUTIONS_PER_PAGE, Math.floor(count)));
  if (n === 0 || !(pageW > 0) || !(pageH > 0)) return [];

  const margin = Math.max(26, Math.min(pageW, pageH) * 0.055);
  const gutter = Math.max(14, Math.min(pageW, pageH) * 0.03);
  const labelSize = Math.min(12, Math.max(10, pageW * 0.024));
  const labelGap = Math.max(8, labelSize * 0.7);
  const inner = 4;

  const gridW = pageW - margin * 2;
  const gridH = pageH - margin * 2;
  const cellW = (gridW - gutter) / 2;
  const cellH = (gridH - gutter) / 2;

  const positions: { x: number; y: number }[] = [];
  if (n === 1) {
    positions.push({
      x: margin + (gridW - cellW) / 2,
      y: margin + (gridH - cellH) / 2,
    });
  } else if (n === 2) {
    const y = margin + (gridH - cellH) / 2;
    positions.push({ x: margin, y });
    positions.push({ x: margin + cellW + gutter, y });
  } else if (n === 3) {
    positions.push({ x: margin, y: margin });
    positions.push({ x: margin + cellW + gutter, y: margin });
    positions.push({
      x: margin + (gridW - cellW) / 2,
      y: margin + cellH + gutter,
    });
  } else {
    positions.push({ x: margin, y: margin });
    positions.push({ x: margin + cellW + gutter, y: margin });
    positions.push({ x: margin, y: margin + cellH + gutter });
    positions.push({ x: margin + cellW + gutter, y: margin + cellH + gutter });
  }

  return positions.map((pos) => {
    const labelY = pos.y + labelSize + 2;
    const imageY = labelY + labelGap;
    const imageMaxH = Math.max(1, pos.y + cellH - inner - imageY);
    const imageMaxW = Math.max(1, cellW - inner * 2);
    return {
      cellX: pos.x,
      cellY: pos.y,
      cellW,
      cellH,
      labelSize,
      labelX: pos.x + cellW / 2,
      labelY,
      imageX: pos.x + inner,
      imageY,
      imageMaxW,
      imageMaxH,
    };
  });
}

/** Contain `imgW`×`imgH` inside a box, centered. Aspect ratio is kept. */
export function containBox(
  box: { x: number; y: number; w: number; h: number },
  imgW: number,
  imgH: number,
): { x: number; y: number; w: number; h: number } {
  if (!(imgW > 0) || !(imgH > 0) || !(box.w > 0) || !(box.h > 0)) {
    return { x: box.x, y: box.y, w: 0, h: 0 };
  }
  const scale = Math.min(box.w / imgW, box.h / imgH);
  const w = imgW * scale;
  const h = imgH * scale;
  return {
    x: box.x + (box.w - w) / 2,
    y: box.y + (box.h - h) / 2,
    w,
    h,
  };
}
