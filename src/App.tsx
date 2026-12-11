import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { hasWall, solvePath } from './lib/maze';
import {
  drawMaze,
  mazePixelSize,
  mazeToSVG,
  renderToCanvas,
  MARGIN_CELLS,
} from './lib/render';
import {
  createImagePage,
  createTextPage,
  exportBookPdf,
  exportBookZip,
  generateBatch,
  imageInsetPercents,
  pageAspectRatio,
  regenerateOne,
  renderImagePageCanvas,
  renderTextPageCanvas,
  replaceMazeBatch,
  IMAGE_INSET_PERCENT,
  PAGE_INCHES,
  type BookPage,
  type ImageFit,
  type PageSize,
  type SolutionMode,
} from './lib/book';
import { applyEndPage, printHandle, printedYear, sanitizeCopy, type ThankYouCopy } from './lib/thankYouLayout';
import {
  createThankYouPage,
  loadEndPageSetting,
  renderThankYouPage,
  saveEndPageSetting,
} from './lib/thankYou';
import { PRIMARY_KEYWORDS } from './lib/themes';

const LEVELS = [
  { name: 'Easy', cols: 36 },
  { name: 'Medium', cols: 52 },
  { name: 'Hard', cols: 72 },
  { name: 'Expert', cols: 96 },
  { name: 'Insane', cols: 124 },
];

/** New books start at the hardest density, 101 mazes, solutions at the back. */
const DEFAULT_LEVEL = LEVELS.length - 1;
const DEFAULT_COUNT = 101;

type Status = 'idle' | 'loading' | 'ready' | 'error';
interface Progress {
  label: string;
  done: number;
  total: number;
}

function dirBetween(a: number, b: number, cols: number): number {
  const ar = Math.floor(a / cols),
    ac = a % cols;
  const br = Math.floor(b / cols),
    bc = b % cols;
  if (br === ar - 1 && bc === ac) return 0;
  if (br === ar && bc === ac + 1) return 1;
  if (br === ar + 1 && bc === ac) return 2;
  if (br === ar && bc === ac - 1) return 3;
  return -1;
}

function insertBeforeEnd(arr: BookPage[], index: number, items: BookPage[]): BookPage[] {
  const end = arr.findIndex((p) => p.kind === 'thank-you');
  let at = Math.min(arr.length, Math.max(0, index));
  if (end >= 0 && at > end) at = end;
  return [...arr.slice(0, at), ...items, ...arr.slice(at)];
}

export default function App() {
  const [initialEnd] = useState(loadEndPageSetting);
  const [keyword, setKeyword] = useState('animals');
  const [level, setLevel] = useState(DEFAULT_LEVEL);
  const [count, setCount] = useState(DEFAULT_COUNT);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [endIncluded, setEndIncluded] = useState(initialEnd.included);
  const [endCopy, setEndCopy] = useState<ThankYouCopy>(initialEnd.copy);
  const [pages, setPages] = useState<BookPage[]>(() =>
    initialEnd.included ? [createThankYouPage(initialEnd.copy)] : [],
  );
  const [page, setPage] = useState(0);
  const [endPreview, setEndPreview] = useState('');
  const [solMode, setSolMode] = useState<SolutionMode>('at-end');
  const [pageSize, setPageSize] = useState<PageSize>('6x9');
  const [showSolution, setShowSolution] = useState(false);
  const [userPath, setUserPath] = useState<number[]>([]);
  const [solved, setSolved] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');

  const shapeSeedRef = useRef(1);
  const usedEverRef = useRef<Set<number>>(new Set());
  const endIncludedRef = useRef(initialEnd.included);
  const endCopyRef = useRef(initialEnd.copy);
  endIncludedRef.current = endIncluded;
  endCopyRef.current = endCopy;
  const mainRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const imagePlaceRef = useRef<'start' | 'after' | 'end'>('after');

  const current = pages[page] ?? null;
  const bookMaze = current?.kind === 'maze' ? current.maze : null;
  const maze = bookMaze?.maze ?? null;
  const markers = bookMaze?.markers ?? null;
  const busy = progress !== null || status === 'loading';

  const mazes = useMemo(
    () => pages.flatMap((p) => (p.kind === 'maze' ? [p.maze] : [])),
    [pages],
  );

  const pageLabels = useMemo(() => {
    let mazeNo = 0;
    return pages.map((p) => {
      if (p.kind === 'maze') {
        mazeNo += 1;
        return `Maze ${mazeNo}`;
      }
      if (p.kind === 'text') {
        const title = p.title.trim();
        return title ? `Text — ${title.slice(0, 48)}` : 'Text page';
      }
      if (p.kind === 'thank-you') {
        const title = p.heading.trim();
        return title ? `Thank you — ${title.slice(0, 42)}` : 'Thank-you page';
      }
      const name = p.name.trim();
      const label = p.role === 'cover' ? 'Cover' : 'Image';
      return name ? `${label} — ${name.slice(0, 48)}` : `${label} page`;
    });
  }, [pages]);

  const cell = useMemo(() => {
    if (!maze) return 14;
    const m = MARGIN_CELLS * 2;
    const spanC = maze.bbox.maxC - maze.bbox.minC + 1 + m;
    const spanR = maze.bbox.maxR - maze.bbox.minR + 1 + m;
    return Math.max(5, Math.min(22, Math.floor(Math.min(900 / spanC, 680 / spanR))));
  }, [maze]);

  useEffect(() => {
    setPage((p) => (pages.length === 0 ? 0 : Math.min(p, pages.length - 1)));
  }, [pages.length]);

  const resetTrace = () => {
    setUserPath([]);
    setSolved(false);
    setShowSolution(false);
  };

  const runBatch = useCallback(
    async (kw: string, base: number) => {
      setProgress({ label: 'Generating unique shapes', done: 0, total: count });
      const { book: list, warning } = await generateBatch(
        kw,
        base,
        LEVELS[level].cols,
        count,
        (d, t) =>
          setProgress({ label: 'Generating unique shapes', done: d, total: t }),
      );
      setPages((prev) =>
        applyEndPage(replaceMazeBatch(prev, list), endIncludedRef.current, () =>
          createThankYouPage(endCopyRef.current),
        ),
      );
      usedEverRef.current = new Set(list.map((b) => b.subjIdx));
      setPage(0);
      resetTrace();
      // Partial-success warning is non-fatal — book is still usable.
      setWarning(warning ?? '');
      setStatus('ready');
      setProgress(null);
    },
    [count, level],
  );

  const generate = useCallback(async () => {
    const kw = keyword.trim();
    if (!kw || busy) return;
    setStatus('loading');
    setError('');
    setWarning('');
    // Reroll the shape seed on every Generate so the same keyword yields a
    // different set of shapes (and a different order) each run.
    // Text pages already in the book stay put.
    shapeSeedRef.current = Math.floor(Math.random() * 1e9);
    try {
      await runBatch(kw, shapeSeedRef.current);
    } catch (e) {
      setStatus('error');
      setProgress(null);
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  }, [keyword, busy, runBatch]);

  const regenSingle = useCallback(async () => {
    if (busy || !maze || current?.kind !== 'maze') return;
    const currentId = current.id;
    let mazeSlot = 0;
    for (let i = 0; i <= page; i++) if (pages[i]?.kind === 'maze') mazeSlot++;
    mazeSlot = Math.max(0, mazeSlot - 1);
    setError('');
    setWarning('');
    setProgress({
      label: `Regenerating maze ${mazeSlot + 1}`,
      done: 0,
      total: 1,
    });
    try {
      const salt = Math.floor(Math.random() * 1e9);
      // Skip every subject ever used in this book session, not just the
      // ones currently visible — otherwise a freed slot gets re-picked.
      const used = new Set<number>(usedEverRef.current);
      mazes.forEach((m) => used.add(m.subjIdx));
      const bm = await regenerateOne(
        keyword.trim(),
        shapeSeedRef.current,
        LEVELS[level].cols,
        salt,
        used,
        mazeSlot,
      );
      if (!bm) throw new Error('Could not regenerate — try again.');
      usedEverRef.current.add(bm.subjIdx);
      setPages((arr) =>
        arr.map((p) => (p.id === currentId && p.kind === 'maze' ? { ...p, maze: bm } : p)),
      );
      resetTrace();
      setProgress({
        label: `Regenerating maze ${mazeSlot + 1}`,
        done: 1,
        total: 1,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not regenerate.');
    } finally {
      setProgress(null);
    }
  }, [busy, maze, current, keyword, page, level, mazes, pages]);

  const newMazes = useCallback(async () => {
    const kw = keyword.trim();
    if (busy || !kw) return;
    shapeSeedRef.current = Math.floor(Math.random() * 1e9);
    try {
      await runBatch(kw, shapeSeedRef.current);
    } catch (e) {
      setStatus('error');
      setProgress(null);
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  }, [busy, keyword, runBatch]);

  const addText = (where: 'start' | 'after' | 'end') => {
    if (busy) return;
    const item = createTextPage(draftTitle, draftBody);
    const index =
      where === 'start' ? 0 : where === 'end' ? pages.length : Math.min(pages.length, page + 1);
    const end = pages.findIndex((p) => p.kind === 'thank-you');
    const at = end >= 0 && index > end ? end : index;
    setPages((arr) => insertBeforeEnd(arr, index, [item]));
    setPage(at);
    setDraftTitle('');
    setDraftBody('');
    resetTrace();
  };

  const setThankYouIncluded = (included: boolean) => {
    if (busy) return;
    setEndIncluded(included);
    endIncludedRef.current = included;
    saveEndPageSetting({ included, copy: endCopyRef.current });
    setPages((prev) =>
      applyEndPage(prev, included, () => createThankYouPage(endCopyRef.current)),
    );
    if (included) setPage(100000);
    resetTrace();
  };

  const updateThankYou = (patch: Partial<ThankYouCopy>) => {
    const copy = sanitizeCopy({ ...endCopyRef.current, ...patch });
    endCopyRef.current = copy;
    setEndCopy(copy);
    saveEndPageSetting({ included: true, copy });
    setPages((arr) =>
      arr.map((p) => (p.kind === 'thank-you' ? { ...p, ...copy } : p)),
    );
  };

  const updateCurrentText = (patch: { title?: string; body?: string }) => {
    if (current?.kind !== 'text') return;
    const id = current.id;
    setPages((arr) =>
      arr.map((p) => (p.kind === 'text' && p.id === id ? { ...p, ...patch } : p)),
    );
  };

  const deleteCurrentPage = () => {
    if (busy || !current || current.kind === 'maze') return;
    const id = current.id;
    const idx = page;
    setPages((arr) => arr.filter((p) => p.id !== id));
    setPage((p) => {
      const nextLen = pages.length - 1;
      if (nextLen <= 0) return 0;
      const landed = p > idx ? p - 1 : p;
      return Math.min(landed, nextLen - 1);
    });
    resetTrace();
  };

  const updateCurrentImage = (patch: { fit?: ImageFit }) => {
    if (current?.kind !== 'image') return;
    const id = current.id;
    setPages((arr) =>
      arr.map((p) => (p.kind === 'image' && p.id === id ? { ...p, ...patch } : p)),
    );
  };

  const useAsCover = () => {
    if (busy || current?.kind !== 'image') return;
    const id = current.id;
    const keepFit = current.role === 'cover';
    setPages((arr) => {
      const idx = arr.findIndex((p) => p.id === id);
      if (idx < 0) return arr;
      const item = arr[idx];
      if (item.kind !== 'image') return arr;
      const cover: BookPage = {
        ...item,
        role: 'cover',
        fit: keepFit ? item.fit : 'full',
      };
      const rest = arr
        .filter((p) => p.id !== id)
        .map((p) =>
          p.kind === 'image' && p.role === 'cover' ? { ...p, role: 'image' as const } : p,
        );
      return [cover, ...rest];
    });
    setPage(0);
    resetTrace();
  };

  const addImages = async (
    files: File[],
    where: 'cover' | 'start' | 'after' | 'end',
  ) => {
    if (busy || !files.length) return;
    setError('');
    const total = files.length;
    setProgress({ label: 'Reading images', done: 0, total });
    const created: BookPage[] = [];
    const problems: string[] = [];
    let wantCover = where === 'cover';
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
          created.push(await createImagePage(file, wantCover ? 'cover' : 'image'));
          wantCover = false;
        } catch (e) {
          problems.push(
            e instanceof Error ? e.message : `Could not read ${file.name || 'that image'}.`,
          );
        }
        setProgress({ label: 'Reading images', done: i + 1, total });
      }
      if (!created.length) {
        setError(problems[0] ?? 'Could not read that image.');
        return;
      }
      if (problems.length) {
        setWarning((w) => [w, problems.join(' ')].filter(Boolean).join(' '));
      }
      const raw =
        where === 'cover' || where === 'start'
          ? 0
          : where === 'end'
            ? pages.length
            : Math.min(pages.length, Math.max(0, page + 1));
      const end = pages.findIndex((p) => p.kind === 'thank-you');
      const insertAt = where === 'cover' ? 0 : end >= 0 && raw > end ? end : raw;
      setPages((arr) => {
        if (where === 'cover') {
          const demoted = arr.map((p) =>
            p.kind === 'image' && p.role === 'cover' ? { ...p, role: 'image' as const } : p,
          );
          return [...created, ...demoted];
        }
        const index =
          where === 'start' ? 0 : where === 'end' ? arr.length : Math.min(arr.length, Math.max(0, page + 1));
        return insertBeforeEnd(arr, index, created);
      });
      setPage(insertAt);
      resetTrace();
    } finally {
      setProgress(null);
    }
  };

  const pickCover = () => {
    if (busy) return;
    coverInputRef.current?.click();
  };

  const pickImages = (where: 'start' | 'after' | 'end') => {
    if (busy) return;
    imagePlaceRef.current = where;
    imageInputRef.current?.click();
  };

  const onCoverInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const list = input.files ? Array.from(input.files) : [];
    input.value = '';
    if (list.length) void addImages(list, 'cover');
  };

  const onImageInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const list = input.files ? Array.from(input.files) : [];
    input.value = '';
    if (list.length) void addImages(list, imagePlaceRef.current);
  };

  const movePage = (delta: -1 | 1) => {
    if (busy) return;
    const j = page + delta;
    if (j < 0 || j >= pages.length) return;
    if (pages[page]?.kind === 'thank-you' || pages[j]?.kind === 'thank-you') return;
    setPages((arr) => {
      if (j >= arr.length) return arr;
      const next = arr.slice();
      const tmp = next[page];
      next[page] = next[j];
      next[j] = tmp;
      return next;
    });
    setPage(j);
    resetTrace();
  };

  const goTo = (i: number) => {
    setPage(i);
    resetTrace();
  };

  // Draw the current maze.
  useEffect(() => {
    if (!maze || !mainRef.current) return;
    const { width, height } = mazePixelSize(maze, cell);
    const cv = mainRef.current;
    cv.width = width;
    cv.height = height;
    const ov = overlayRef.current!;
    ov.width = width;
    ov.height = height;
    drawMaze(cv.getContext('2d')!, maze, {
      cell,
      wall: '#e8edff',
      solution: showSolution ? solvePath(maze) : null,
      markers,
    });
  }, [maze, cell, showSolution, markers]);

  // Draw the traced path.
  useEffect(() => {
    const ov = overlayRef.current;
    if (!ov || !maze) return;
    const ctx = ov.getContext('2d')!;
    ctx.clearRect(0, 0, ov.width, ov.height);
    if (userPath.length < 2) return;
    ctx.strokeStyle = solved ? 'rgba(34,197,94,0.85)' : 'rgba(56,189,248,0.8)';
    ctx.lineWidth = Math.max(2, cell * 0.5);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    userPath.forEach((idx, i) => {
      const r = Math.floor(idx / maze.cols) - maze.bbox.minR + MARGIN_CELLS;
      const c = (idx % maze.cols) - maze.bbox.minC + MARGIN_CELLS;
      const x = c * cell + cell / 2;
      const y = r * cell + cell / 2;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke();
  }, [userPath, solved, maze, cell]);

  useEffect(() => {
    if (current?.kind !== 'thank-you') return;
    const sheet = current;
    let cancel = false;
    void renderThankYouPage(sheet, PAGE_INCHES[pageSize], 150)
      .then((canvas) => {
        if (!cancel) setEndPreview(canvas.toDataURL('image/png'));
      })
      .catch((e) => {
        if (!cancel) {
          setError(e instanceof Error ? e.message : 'Could not draw the thank-you page.');
        }
      });
    return () => {
      cancel = true;
    };
  }, [current, pageSize]);

  const cellAt = useCallback(
    (e: React.PointerEvent): number => {
      const ov = overlayRef.current!;
      const rect = ov.getBoundingClientRect();
      const px = (e.clientX - rect.left) * (ov.width / rect.width);
      const py = (e.clientY - rect.top) * (ov.height / rect.height);
      const c = Math.floor(px / cell) + maze!.bbox.minC - MARGIN_CELLS;
      const r = Math.floor(py / cell) + maze!.bbox.minR - MARGIN_CELLS;
      if (r < 0 || c < 0 || r >= maze!.rows || c >= maze!.cols) return -1;
      return r * maze!.cols + c;
    },
    [cell, maze],
  );

  const onDown = (e: React.PointerEvent) => {
    if (!maze) return;
    if (cellAt(e) === maze.start) {
      drawing.current = true;
      setSolved(false);
      setUserPath([maze.start]);
      overlayRef.current!.setPointerCapture(e.pointerId);
    }
  };

  const onMove = (e: React.PointerEvent) => {
    if (!drawing.current || !maze) return;
    const idx = cellAt(e);
    if (idx < 0 || !maze.cells[idx]) return;
    setUserPath((path) => {
      const last = path[path.length - 1];
      if (idx === last) return path;
      if (path.length >= 2 && idx === path[path.length - 2]) return path.slice(0, -1);
      const d = dirBetween(last, idx, maze.cols);
      if (d < 0 || hasWall(maze, last, d)) return path;
      if (idx === maze.end) {
        setSolved(true);
        drawing.current = false;
      }
      return [...path, idx];
    });
  };

  const onUp = () => {
    drawing.current = false;
  };

  const flip = (d: number) => {
    goTo(Math.min(pages.length - 1, Math.max(0, page + d)));
  };

  const download = (data: string, filename: string) => {
    const a = document.createElement('a');
    a.href = data;
    a.download = filename;
    a.click();
  };

  const runExport = async (kind: 'pdf' | 'zip') => {
    if (busy || !pages.length) return;
    const label = kind === 'pdf' ? 'Building PDF book' : 'Zipping PNGs';
    setProgress({ label, done: 0, total: pages.length });
    try {
      const cb = (d: number, t: number) => setProgress({ label, done: d, total: t });
      if (kind === 'pdf')
        await exportBookPdf(pages, keyword, solMode, pageSize, cb);
      else await exportBookZip(pages, keyword, pageSize, cb);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed.');
    } finally {
      setProgress(null);
    }
  };

  const downloadCurrentPng = async () => {
    if (!current) return;
    try {
      if (current.kind === 'text') {
        download(
          renderTextPageCanvas(current.title, current.body, pageSize).toDataURL('image/png'),
          `${slug}-page-${page + 1}.png`,
        );
        return;
      }
      if (current.kind === 'thank-you') {
        const canvas = await renderThankYouPage(current, PAGE_INCHES[pageSize], 200);
        download(canvas.toDataURL('image/png'), `${slug}-thank-you.png`);
        return;
      }
      if (current.kind === 'image') {
        const canvas = await renderImagePageCanvas(
          current.dataUrl,
          current.width,
          current.height,
          pageSize,
          current.fit,
        );
        download(canvas.toDataURL('image/png'), `${slug}-page-${page + 1}.png`);
        return;
      }
      if (!maze) return;
      download(
        renderToCanvas(
          maze,
          22,
          showSolution,
          markers,
          `${pageLabels[page] ?? 'Maze'}${showSolution ? ' — Solution' : ''}`,
        ).toDataURL('image/png'),
        `${slug}-${page + 1}.png`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not export this page.');
    }
  };

  const slug = keyword.trim().replace(/\s+/g, '-').toLowerCase() || 'maze';
  const pct = progress
    ? Math.round((progress.done / Math.max(1, progress.total)) * 100)
    : 0;
  const aiCartoons = mazes.filter(
    (b) => b.markers.start || b.markers.end,
  ).length;
  const onMaze = current?.kind === 'maze';
  const imageCount = pages.filter((p) => p.kind === 'image').length;
  const imageInset =
    current?.kind === 'image' && current.fit === 'inset'
      ? imageInsetPercents(pageSize)
      : null;

  return (
    <div className="app">
      <header>
        <a className="studio-link" href={`${import.meta.env.BASE_URL}reels/`}>
          Maze Reels Studio
        </a>
        <h1>Theme Maze Book Generator</h1>
        <p className="sub">
          One keyword → a whole book of mazes in that shape. Add a cover
          image, picture pages, or text pages, then export. A thank-you page
          is included at the end unless you turn it off.
        </p>
      </header>

      <div className="panel">
        <div className="row">
          <select
            className="keyword-select"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          >
            {PRIMARY_KEYWORDS.map(({ label, key }) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <label className="num">
            Mazes
            <input
              type="number"
              min={1}
              max={500}
              value={count}
              onChange={(e) =>
                setCount(Math.max(1, Math.min(500, Number(e.target.value) || 1)))
              }
            />
          </label>
          <button className="primary" onClick={generate} disabled={busy}>
            {busy ? 'Working…' : 'Generate book'}
          </button>
        </div>

        <div className="row">
          <label className="diff">
            Difficulty: <strong>{LEVELS[level].name}</strong>
            <input
              type="range"
              min={0}
              max={LEVELS.length - 1}
              value={level}
              onChange={(e) => setLevel(Number(e.target.value))}
            />
          </label>
          <label className="sel">
            Solutions
            <select
              value={solMode}
              onChange={(e) => setSolMode(e.target.value as SolutionMode)}
            >
              <option value="after-each">after each maze</option>
              <option value="at-end">at the back, 4 per page</option>
            </select>
          </label>
          <label className="sel">
            Page
            <select
              value={pageSize}
              onChange={(e) => setPageSize(e.target.value as PageSize)}
            >
              <option value="6x9">6 × 9 in</option>
              <option value="5x8">5 × 8 in</option>
              <option value="a4">A4</option>
            </select>
          </label>
        </div>

        <p className="note">
          General words expand per maze (e.g. <em>animals</em> → cat, dog,
          rat…). Each maze = its own AI shape + start/end cartoons, ~
          {count * 3} image{count === 1 ? '' : 's'}
          {count > 25 ? '; large counts take several minutes.' : '.'}
        </p>

        <div className="text-tools">
          <h3>Cover & image pages</h3>
          {current?.kind === 'image' && (
            <div className="text-edit">
              <p className="note">
                Editing {pageLabels[page] ?? 'this image page'}. Move earlier
                or later to change where it sits. Fit updates the preview,
                the PDF, and the zip.
              </p>
              <label className="sel">
                Fit
                <select
                  value={current.fit}
                  onChange={(e) =>
                    updateCurrentImage({ fit: e.target.value as ImageFit })
                  }
                  disabled={busy}
                >
                  <option value="full">Edge to edge</option>
                  <option value="inset">
                    With margin ({IMAGE_INSET_PERCENT}%)
                  </option>
                </select>
              </label>
              <div className="row">
                {!(current.role === 'cover' && page === 0) && (
                  <button onClick={useAsCover} disabled={busy}>
                    Use as book cover
                  </button>
                )}
                <button className="danger" onClick={deleteCurrentPage} disabled={busy}>
                  Delete this image page
                </button>
              </div>
            </div>
          )}
          <p className="note">
            Upload a book cover or other pictures (PNG, JPEG, or WebP). Each
            file is one page at the trim size you picked. The picture keeps
            its shape: scaled to fit, never stretched or cropped. Edge to
            edge fills the sheet — a cover already made for that size fills
            the page, and other shapes get a cream letterbox. With margin
            centers it inside a {IMAGE_INSET_PERCENT}% cream border, the same
            paper as text pages.
          </p>
          <p className="note">
            Add cover image places the picture first, edge to edge. While
            that cover stays on page 1, the PDF starts with it and skips the
            generated title page. Other image pages stay in book order after
            that title page.
          </p>
          <div className="row">
            <button onClick={pickCover} disabled={busy}>
              Add cover image
            </button>
          </div>
          <div className="row">
            <button onClick={() => pickImages('start')} disabled={busy}>
              Add images at start
            </button>
            <button onClick={() => pickImages('after')} disabled={busy}>
              Add images after current
            </button>
            <button onClick={() => pickImages('end')} disabled={busy}>
              Add images at end
            </button>
          </div>
          <input
            ref={coverInputRef}
            className="file-input"
            type="file"
            accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
            aria-hidden="true"
            tabIndex={-1}
            onChange={onCoverInput}
          />
          <input
            ref={imageInputRef}
            className="file-input"
            type="file"
            accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
            multiple
            aria-hidden="true"
            tabIndex={-1}
            onChange={onImageInput}
          />
        </div>

        <div className="text-tools">
          <h3>Text pages</h3>
          {current?.kind === 'text' && (
            <div className="text-edit">
              <p className="note">
                Editing {pageLabels[page] ?? 'this text page'}. Changes update
                the preview and the export.
              </p>
              <label className="field">
                Title <span className="opt">(optional)</span>
                <input
                  type="text"
                  value={current.title}
                  placeholder="How to use this book"
                  onChange={(e) => updateCurrentText({ title: e.target.value })}
                  disabled={busy}
                />
              </label>
              <label className="field">
                Body
                <textarea
                  value={current.body}
                  rows={4}
                  placeholder="Find the path from the start character to the goal."
                  onChange={(e) => updateCurrentText({ body: e.target.value })}
                  disabled={busy}
                />
              </label>
              <div className="row">
                <button className="danger" onClick={deleteCurrentPage} disabled={busy}>
                  Delete this text page
                </button>
              </div>
            </div>
          )}

          <p className="note">
            Add instructions, an intro, a section title, or blank notes. One
            text page exports as one page at the trim size you picked; extra
            text is clipped.
          </p>
          <label className="field">
            Title <span className="opt">(optional)</span>
            <input
              type="text"
              value={draftTitle}
              placeholder="Section title"
              onChange={(e) => setDraftTitle(e.target.value)}
              disabled={busy}
            />
          </label>
          <label className="field">
            Body
            <textarea
              value={draftBody}
              rows={4}
              placeholder="Write the page, or leave both fields empty for a blank page."
              onChange={(e) => setDraftBody(e.target.value)}
              disabled={busy}
            />
          </label>
          <div className="row">
            <button onClick={() => addText('start')} disabled={busy}>
              Add at start
            </button>
            <button onClick={() => addText('after')} disabled={busy}>
              Add after current
            </button>
            <button onClick={() => addText('end')} disabled={busy}>
              Add at end
            </button>
          </div>
        </div>

        <div className="text-tools">
          <h3>End page</h3>
          {current?.kind === 'thank-you' && (
            <div className="text-edit">
              <p className="note">
                Each line prints as its own sentence. Changes update the
                preview, the PDF, and the PNG.
              </p>
              <label className="field">
                Heading
                <input
                  type="text"
                  value={current.heading}
                  onChange={(e) => updateThankYou({ heading: e.target.value })}
                  disabled={busy}
                />
              </label>
              <label className="field">
                Intro
                <input
                  type="text"
                  value={current.intro}
                  onChange={(e) => updateThankYou({ intro: e.target.value })}
                  disabled={busy}
                />
              </label>
              <label className="field">
                Review heading
                <input
                  type="text"
                  value={current.reviewTitle}
                  onChange={(e) => updateThankYou({ reviewTitle: e.target.value })}
                  disabled={busy}
                />
              </label>
              <label className="field">
                Review lines
                <textarea
                  value={current.review}
                  rows={3}
                  onChange={(e) => updateThankYou({ review: e.target.value })}
                  disabled={busy}
                />
              </label>
              <label className="field">
                Free puzzle heading
                <input
                  type="text"
                  value={current.freebieTitle}
                  onChange={(e) => updateThankYou({ freebieTitle: e.target.value })}
                  disabled={busy}
                />
              </label>
              <label className="field">
                Free puzzle lines
                <textarea
                  value={current.freebie}
                  rows={3}
                  onChange={(e) => updateThankYou({ freebie: e.target.value })}
                  disabled={busy}
                />
              </label>
              <label className="field">
                Instagram handle
                <input
                  type="text"
                  value={current.instagram}
                  placeholder="@iqexploratorium"
                  spellCheck={false}
                  onChange={(e) => updateThankYou({ instagram: e.target.value })}
                  disabled={busy}
                />
              </label>
              <p className="note">
                {'{handle}'} in the free-puzzle note prints as {printHandle(current.instagram)}.
                The handle is only printed. Nothing is contacted.
              </p>
              <label className="field">
                Closing
                <input
                  type="text"
                  value={current.closing}
                  onChange={(e) => updateThankYou({ closing: e.target.value })}
                  disabled={busy}
                />
              </label>
              <label className="field">
                Brand
                <input
                  type="text"
                  value={current.brand}
                  placeholder="@iqexploratorium"
                  onChange={(e) => updateThankYou({ brand: e.target.value })}
                  disabled={busy}
                />
              </label>
              <label className="field">
                Copyright year
                <select
                  value={current.copyrightYear === 'auto' ? 'auto' : 'fixed'}
                  onChange={(e) => {
                    if (e.target.value === 'auto') updateThankYou({ copyrightYear: 'auto' });
                    else {
                      const year =
                        typeof current.copyrightYear === 'number'
                          ? current.copyrightYear
                          : new Date().getFullYear();
                      updateThankYou({ copyrightYear: year });
                    }
                  }}
                  disabled={busy}
                >
                  <option value="auto">Auto — current year</option>
                  <option value="fixed">Fixed year</option>
                </select>
              </label>
              {current.copyrightYear !== 'auto' && (
                <label className="field">
                  Fixed year
                  <input
                    type="number"
                    min={1000}
                    max={9999}
                    value={current.copyrightYear}
                    onChange={(e) => {
                      const year = Number(e.target.value);
                      if (Number.isInteger(year) && year >= 1000 && year <= 9999) {
                        updateThankYou({ copyrightYear: year });
                      }
                    }}
                    disabled={busy}
                  />
                </label>
              )}
              <label className="field">
                Copyright
                <textarea
                  value={current.copyright}
                  rows={4}
                  onChange={(e) => updateThankYou({ copyright: e.target.value })}
                  disabled={busy}
                />
              </label>
              <p className="note">
                {'{year}'} prints © {printedYear(current.copyrightYear)}. Auto uses the
                calendar year when you open the generator or export, so next year
                it prints the new year without an update. A fixed year stays as
                set. PDFs already downloaded keep the year they were printed with.
              </p>
              <div className="row">
                <button className="danger" onClick={() => setThankYouIncluded(false)} disabled={busy}>
                  Remove thank-you page
                </button>
              </div>
            </div>
          )}
          <p className="note">
            Included at the end of a new book. The review note and the free
            PDF note are separate invitations — the free PDF does not ask for
            a review. Wording stays inside the trim margin. Removing the page
            is remembered in this browser, and generating again will not add
            a second copy.
          </p>
          <label className="chk end-toggle">
            <input
              type="checkbox"
              checked={endIncluded}
              disabled={busy}
              onChange={(e) => setThankYouIncluded(e.target.checked)}
            />
            Include thank-you page at the end
          </label>
          {endIncluded && current?.kind !== 'thank-you' && (
            <div className="row">
              <button
                disabled={busy}
                onClick={() => {
                  const i = pages.findIndex((p) => p.kind === 'thank-you');
                  if (i >= 0) goTo(i);
                }}
              >
                Edit thank-you page
              </button>
            </div>
          )}
        </div>

        {pages.length > 0 && (
          <div className="row actions">
            {mazes.length > 0 && (
              <button onClick={newMazes} disabled={busy}>
                New shapes
              </button>
            )}
            {onMaze && (
              <>
                <button onClick={regenSingle} disabled={busy}>
                  Regenerate this maze
                </button>
                <button onClick={() => setShowSolution((s) => !s)} disabled={busy}>
                  {showSolution ? 'Hide solution' : 'Show solution'}
                </button>
                <button
                  onClick={() => {
                    setUserPath([]);
                    setSolved(false);
                  }}
                  disabled={busy}
                >
                  Clear path
                </button>
              </>
            )}
            <span className="spacer" />
            <button onClick={() => runExport('pdf')} disabled={busy}>
              Download PDF book
            </button>
            <button onClick={() => runExport('zip')} disabled={busy}>
              Download PNGs (.zip)
            </button>
            <button disabled={busy} onClick={downloadCurrentPng}>
              This page PNG
            </button>
            {onMaze && (
              <button
                disabled={busy}
                onClick={() =>
                  maze &&
                  download(
                    'data:image/svg+xml;charset=utf-8,' +
                      encodeURIComponent(mazeToSVG(maze, 22, markers)),
                    `${slug}-${page + 1}.svg`,
                  )
                }
              >
                SVG
              </button>
            )}
          </div>
        )}
      </div>

      {progress && (
        <div className="progress">
          <div className="bar">
            <span style={{ width: `${pct}%` }} />
          </div>
          <small>
            {progress.label}: {progress.done} / {progress.total} ({pct}%)
          </small>
        </div>
      )}

      {error && <div className="error">{error}</div>}
      {warning && !error && (
        <div className="error" style={{ background: '#1d2540', borderColor: '#3b4d80', color: '#ffd58a' }}>
          {warning}
        </div>
      )}
      {mazes.length > 0 && (() => {
        const icon = mazes.filter((m) => m.source === 'icon').length;
        const proc = mazes.length - icon;
        const allProc = proc === mazes.length;
        // Count unique shapes (catalog slugs) so the banner detects when
        // different-named mazes reuse the same icon URL.
        const keys = mazes.map((m) => m.shapeKey).filter((k): k is string => !!k);
        const uniqueShapes = new Set(keys).size;
        const dupeShapes = keys.length - uniqueShapes;
        const allUnique = dupeShapes === 0 && icon === mazes.length;
        return (
          <div className="error" style={{
            background: allProc ? '#3d1f1f' : dupeShapes > 0 ? '#3a3320' : '#1d3a1d',
            borderColor: allProc ? '#7a3a3a' : dupeShapes > 0 ? '#7a6a3a' : '#3a7a3a',
            color: allProc ? '#ffb3b3' : dupeShapes > 0 ? '#ffe9a8' : '#b3ffb3',
          }}>
            <strong>{icon}/{mazes.length}</strong> on-theme ·{' '}
            <strong>{proc}/{mazes.length}</strong> procedural fallback ·{' '}
            <strong>{uniqueShapes}/{icon}</strong> unique shapes
            {dupeShapes > 0 && ` (${dupeShapes} repeats)`}
            {allUnique && ' — every shape distinct ✓'}
            {allProc && ' — Iconify isn\'t reaching your browser. Check Network tab in DevTools for failed api.iconify.design requests.'}
          </div>
        );
      })()}

      {status === 'loading' && !progress && pages.length === 0 && (
        <div className="stage loadingbox">
          <div className="spinner" />
          <p>Drawing the “{keyword.trim()}” start &amp; goal characters…</p>
          <small>Then each maze gets its own shape.</small>
        </div>
      )}

      {current && (
        <>
          <div className="pager">
            <button onClick={() => flip(-1)} disabled={page === 0 || busy}>
              ‹ Prev
            </button>
            <button
              onClick={() => movePage(-1)}
              disabled={
                page === 0 ||
                busy ||
                current.kind === 'thank-you' ||
                pages[page - 1]?.kind === 'thank-you'
              }
            >
              Move earlier
            </button>
            <span>
              Page <strong>{page + 1}</strong> of {pages.length}
              {pageLabels[page] ? <> · {pageLabels[page]}</> : null}
            </span>
            <label className="sel">
              <select
                value={page}
                onChange={(e) => goTo(Number(e.target.value))}
                disabled={busy}
              >
                {pages.map((p, i) => (
                  <option key={p.id} value={i}>
                    {i + 1}. {pageLabels[i]}
                  </option>
                ))}
              </select>
            </label>
            <button
              onClick={() => movePage(1)}
              disabled={
                page >= pages.length - 1 ||
                busy ||
                current.kind === 'thank-you' ||
                pages[page + 1]?.kind === 'thank-you'
              }
            >
              Move later
            </button>
            <button
              onClick={() => flip(1)}
              disabled={page >= pages.length - 1 || busy}
            >
              Next ›
            </button>
          </div>
          <div className="stage">
            <div
              className={
                current.kind === 'text'
                  ? 'page-frame text-sheet'
                  : current.kind === 'image'
                    ? 'page-frame image-sheet'
                    : current.kind === 'thank-you'
                      ? 'page-frame thankyou-sheet'
                      : 'page-frame'
              }
              style={{ aspectRatio: pageAspectRatio(pageSize) }}
            >
              {current.kind === 'maze' ? (
                <>
                  <h2 className="maze-title">
                    {pageLabels[page]}
                    <span style={{
                      marginLeft: 12, fontSize: '0.6em', fontWeight: 400,
                      color: current.maze.source === 'icon' ? '#2e7d32' : '#c62828',
                    }}>
                      {current.maze.subject} ·{' '}
                      {current.maze.source === 'icon' ? '✓ on-theme' : '⚠ procedural fallback'}
                    </span>
                  </h2>
                  <div className="maze-fit">
                    <div className="canvas-wrap">
                      <canvas ref={mainRef} className="maze" />
                      <canvas
                        ref={overlayRef}
                        className="overlay"
                        onPointerDown={onDown}
                        onPointerMove={onMove}
                        onPointerUp={onUp}
                        onPointerCancel={onUp}
                      />
                    </div>
                  </div>
                </>
              ) : current.kind === 'image' ? (
                <div
                  className="image-sheet-fit"
                  style={
                    imageInset
                      ? {
                          left: `${imageInset.x}%`,
                          right: `${imageInset.x}%`,
                          top: `${imageInset.y}%`,
                          bottom: `${imageInset.y}%`,
                        }
                      : undefined
                  }
                >
                  <img src={current.dataUrl} alt={current.name} />
                </div>
              ) : current.kind === 'thank-you' ? (
                endPreview ? (
                  <img src={endPreview} alt="Thank-you page" />
                ) : (
                  <p className="text-sheet-empty">Drawing the thank-you page…</p>
                )
              ) : (
                <div className="text-sheet-inner">
                  {current.title.trim() ? (
                    <h2 className="text-sheet-title">{current.title}</h2>
                  ) : null}
                  {current.body.trim() ? (
                    <div className="text-sheet-body">{current.body}</div>
                  ) : !current.title.trim() ? (
                    <p className="text-sheet-empty">
                      Blank page. Add a title or notes — it still exports at
                      this trim size.
                    </p>
                  ) : null}
                </div>
              )}
            </div>
          </div>
          <div className={'status' + (solved && onMaze ? ' win' : '')}>
            {current.kind === 'text' ? (
              <>Text page · included in the PDF and the PNG zip.</>
            ) : current.kind === 'thank-you' ? (
              <>
                Thank-you page · last page of the PDF, after the solutions
                when those are grouped at the back. Included in the PNG zip
                as end-page/thank-you.png.
              </>
            ) : current.kind === 'image' ? (
              current.role === 'cover' && page === 0 ? (
                <>
                  Cover · page 1 of the PDF. The generated title page is
                  skipped. Included in the PNG zip as image-pages/cover-001.png.
                </>
              ) : current.role === 'cover' ? (
                <>
                  Cover image · move it to page 1 and it replaces the
                  generated PDF title page.
                </>
              ) : (
                <>
                  Image page · scaled to fit this trim size. Included in the
                  PDF and the PNG zip.
                </>
              )
            ) : solved ? (
              <strong>Solved! 🎉</strong>
            ) : (
              <>Drag from the start character to the goal to trace a path.</>
            )}
            <span className="src">
              {pages.length} page{pages.length === 1 ? '' : 's'}
              {imageCount > 0 && (
                <>
                  {' '}
                  · {imageCount} image{imageCount === 1 ? '' : 's'}
                </>
              )}
              {mazes.length > 0 && (
                <>
                  {' '}
                  · {mazes.length} maze{mazes.length === 1 ? '' : 's'} · AI
                  cartoons on {aiCartoons}/{mazes.length}
                  {aiCartoons < mazes.length && ' (rest use flag markers)'}
                </>
              )}
            </span>
          </div>
        </>
      )}

      {pages.length === 0 && status !== 'loading' && (
        <div className="stage hint">
          <p>
            Pick a theme word and a count, then “Generate book”. Or add a
            cover image or a text page first — it stays in front of the mazes.
          </p>
        </div>
      )}
    </div>
  );
}
