// Run with: npx esbuild src/lib/book.check.ts --bundle --platform=node --format=esm --outfile=/tmp/book-check.mjs && node /tmp/book-check.mjs
import { containBox, puzzleSubtitle, solutionFrames, type SolutionFrame } from './bookLayout';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x + a.w > b.x + 0.4 && b.x + b.w > a.x + 0.4 && a.y + a.h > b.y + 0.4 && b.y + b.h > a.y + 0.4;
}

function inside(inner: Rect, outer: Rect, pad = 0): boolean {
  return (
    inner.x >= outer.x + pad - 0.01 &&
    inner.y >= outer.y + pad - 0.01 &&
    inner.x + inner.w <= outer.x + outer.w - pad + 0.01 &&
    inner.y + inner.h <= outer.y + outer.h - pad + 0.01
  );
}

function labelRect(frame: SolutionFrame, text: string): Rect {
  const w = text.length * frame.labelSize * 0.62;
  const ascent = frame.labelSize * 0.8;
  const descent = frame.labelSize * 0.28;
  return {
    x: frame.labelX - w / 2,
    y: frame.labelY - ascent,
    w,
    h: ascent + descent,
  };
}

function imageRect(frame: SolutionFrame): Rect {
  return { x: frame.imageX, y: frame.imageY, w: frame.imageMaxW, h: frame.imageMaxH };
}

function cellRect(frame: SolutionFrame): Rect {
  return { x: frame.cellX, y: frame.cellY, w: frame.cellW, h: frame.cellH };
}

const PAGES = {
  '5x8': [5 * 72, 8 * 72],
  '6x9': [6 * 72, 9 * 72],
  a4: [595.28, 841.89],
} as const;

assert(puzzleSubtitle(0) === '0 puzzles', 'zero puzzles');
assert(puzzleSubtitle(1) === '1 puzzle', 'one puzzle');
assert(puzzleSubtitle(30) === '30 puzzles', 'thirty puzzles');
assert(puzzleSubtitle(101) === '101 puzzles', 'default book count');
assert(!puzzleSubtitle(101).includes('·'), 'subtitle has no separators');
assert(!puzzleSubtitle(30).includes('thank'), 'subtitle has no thank-you note');
assert(!puzzleSubtitle(30).includes('solution'), 'subtitle has no solutions note');

for (const [name, [pageW, pageH]] of Object.entries(PAGES)) {
  assert(solutionFrames(pageW, pageH, 0).length === 0, `${name} empty`);
  assert(solutionFrames(pageW, pageH, 5).length === 4, `${name} clamps at four`);

  for (const count of [1, 2, 3, 4]) {
    const frames = solutionFrames(pageW, pageH, count);
    assert(frames.length === count, `${name} ${count} frames`);
    const page: Rect = { x: 0, y: 0, w: pageW, h: pageH };
    const labels = frames.map((frame) => labelRect(frame, 'Solution 500'));
    const images = frames.map(imageRect);
    const cells = frames.map(cellRect);

    for (let i = 0; i < count; i++) {
      assert(inside(cells[i], page, 20), `${name} ${count} cell ${i} stays off the page edge`);
      assert(inside(labels[i], cells[i]), `${name} ${count} label ${i} stays in its cell`);
      assert(inside(images[i], cells[i]), `${name} ${count} image box ${i} stays in its cell`);
      assert(labels[i].y + labels[i].h <= images[i].y - 2, `${name} ${count} label ${i} clears the maze`);
      for (const aspect of [
        [100, 100],
        [180, 90],
        [80, 160],
      ]) {
        const fit = containBox(
          { x: images[i].x, y: images[i].y, w: images[i].w, h: images[i].h },
          aspect[0],
          aspect[1],
        );
        assert(inside(fit, images[i]), `${name} ${count} fitted maze ${i} stays in its box`);
      }
    }

    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        assert(!overlaps(cells[i], cells[j]), `${name} ${count} cells ${i} and ${j} overlap`);
        assert(!overlaps(labels[i], labels[j]), `${name} ${count} labels ${i} and ${j} overlap`);
        assert(!overlaps(images[i], images[j]), `${name} ${count} mazes ${i} and ${j} overlap`);
        assert(!overlaps(labels[i], images[j]), `${name} ${count} label ${i} hits maze ${j}`);
      }
    }
  }

  const four = solutionFrames(pageW, pageH, 4);
  assert(four[0].cellX < four[1].cellX && four[0].cellY === four[1].cellY, `${name} top row`);
  assert(four[2].cellX < four[3].cellX && four[2].cellY === four[3].cellY, `${name} bottom row`);
  assert(four[2].cellY > four[0].cellY, `${name} second row is below the first`);

  const three = solutionFrames(pageW, pageH, 3);
  assert(Math.abs(three[2].labelX - pageW / 2) < 0.5, `${name} third solution is centered`);

  const one = solutionFrames(pageW, pageH, 1);
  assert(Math.abs(one[0].labelX - pageW / 2) < 0.5, `${name} single solution is centered`);
  assert(
    Math.abs(one[0].cellY + one[0].cellH / 2 - pageH / 2) < 1,
    `${name} single solution is vertically centered`,
  );

  const two = solutionFrames(pageW, pageH, 2);
  assert(two[0].cellY === two[1].cellY, `${name} pair shares a row`);
  assert(two[0].cellX < two[1].cellX, `${name} pair reads left to right`);
}

const wide = containBox({ x: 10, y: 20, w: 200, h: 100 }, 100, 100);
assert(Math.abs(wide.w - 100) < 0.01 && Math.abs(wide.h - 100) < 0.01, 'square contain');
assert(Math.abs(wide.x - 60) < 0.01 && Math.abs(wide.y - 20) < 0.01, 'square is centered');

console.log('book layout checks passed');
