import { byAlliance, LEGION_SIZE, legionName, teams, type Legion, type Member, type Plan } from './lib/fdt.ts';

// The plan as pictures for the game and Discord. Always in English, because everybody in the kingdom gets the same one.
interface Row { text: string; note?: string; dot?: boolean }
interface Column { head?: string; badge?: string; rows: Row[] }
interface Block { title: string; info: string; color: string; columns: Column[] }

const WIDTH = 2000, EDGE = 60, GAP = 24, LINE = 46, ACROSS = 4;
const INK = { ground: '#1a232e', panel: '#293646', card: '#202b38', text: '#edf1f5', quiet: '#acb8c6', gold: '#dcb45c', voice: '#93d3ae' };
const font = (weight: number, size: number) => `${weight} ${size}px 'Onest Variable', system-ui, sans-serif`;

function cut(c: CanvasRenderingContext2D, text: string, width: number) {
  if (c.measureText(text).width <= width) return text;
  const letters = [...text]; // Not by index: names can hold characters that take two.
  while (letters.length > 1 && c.measureText(`${letters.join('')}…`).width > width) letters.pop();
  return `${letters.join('')}…`;
}
function box(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, color: string) {
  c.fillStyle = color; c.beginPath(); c.roundRect(x, y, w, h, r); c.fill();
}
function write(c: CanvasRenderingContext2D, text: string, x: number, y: number, weight: number, size: number, color: string, width = Infinity) {
  c.font = font(weight, size); c.fillStyle = color;
  const shown = cut(c, text, width);
  c.fillText(shown, x, y);
  return c.measureText(shown).width;
}

const lines = (columns: Column[]) => Array.from({ length: Math.ceil(columns.length / ACROSS) }, (_, i) => columns.slice(i * ACROSS, (i + 1) * ACROSS));
const cardHeight = (columns: Column[]) => (columns.some((x) => x.head) ? 66 : 16) + Math.max(1, ...columns.map((x) => x.rows.length)) * LINE + 16;
const blockHeight = (block: Block) => 84 + lines(block.columns).reduce((sum, line) => sum + cardHeight(line) + GAP, 0);

function canvas(height: number, title: string, info: string) {
  const element = document.createElement('canvas');
  element.width = WIDTH; element.height = height;
  const c = element.getContext('2d')!;
  c.textBaseline = 'middle';
  c.fillStyle = INK.ground; c.fillRect(0, 0, WIDTH, height);
  write(c, 'Flamedragon Tyrant', EDGE, 70, 600, 30, INK.gold);
  write(c, title, EDGE, 138, 650, 72, INK.text, WIDTH - 2 * EDGE);
  write(c, info, EDGE, 206, 400, 28, INK.quiet);
  return { element, c };
}
const TOP = 250;

function drawBlocks(title: string, info: string, blocks: Block[], legend: boolean) {
  const { element, c } = canvas(TOP + blocks.reduce((sum, b) => sum + blockHeight(b) + GAP, 0) + EDGE - GAP, title, info);
  if (legend) {
    c.font = font(400, 26);
    const x = WIDTH - EDGE - c.measureText('in voice chat').width;
    write(c, 'in voice chat', x, 206, 400, 26, INK.quiet);
    c.fillStyle = INK.voice; c.beginPath(); c.arc(x - 18, 206, 8, 0, 7); c.fill();
  }
  const width = (WIDTH - 2 * EDGE - 2 * GAP - (ACROSS - 1) * GAP) / ACROSS;
  let y = TOP;
  for (const block of blocks) {
    box(c, EDGE, y, WIDTH - 2 * EDGE, blockHeight(block), 28, INK.panel);
    box(c, EDGE + GAP, y + 26, 12, 34, 6, block.color);
    const w = write(c, block.title, EDGE + GAP + 28, y + 44, 650, 36, INK.text);
    write(c, block.info, EDGE + GAP + 50 + w, y + 46, 400, 28, INK.quiet);
    let top = y + 84;
    for (const line of lines(block.columns)) {
      const height = cardHeight(line);
      const headed = line.some((x) => x.head);
      line.forEach((column, index) => {
        const x = EDGE + GAP + index * (width + GAP);
        box(c, x, top, width, height, 18, INK.card);
        if (column.head) {
          c.font = font(600, 22);
          const badge = column.badge ? c.measureText(column.badge).width : 0;
          write(c, column.head, x + 22, top + 36, 650, 28, block.color, width - 44 - (badge && badge + 14));
          if (column.badge) write(c, column.badge, x + width - 22 - badge, top + 37, 600, 22, INK.gold);
        }
        column.rows.forEach((row, i) => {
          const middle = top + (headed ? 66 : 16) + i * LINE + LINE / 2;
          c.font = font(400, 21);
          const note = row.note ? cut(c, row.note, width * 0.42) : '';
          const space = note ? c.measureText(note).width + 16 : 0;
          const used = write(c, row.text, x + 22, middle, 550, 26, INK.text, width - 44 - space - (row.dot ? 26 : 0));
          if (row.dot) { c.fillStyle = INK.voice; c.beginPath(); c.arc(x + 22 + used + 16, middle, 7, 0, 7); c.fill(); }
          if (note) write(c, note, x + width - 22 - space + 16, middle, 400, 21, INK.quiet);
        });
      });
      top += height + GAP;
    }
    y += blockHeight(block) + GAP;
  }
  return element;
}

// Splits a long list into columns, read from top to bottom.
function split(rows: Row[], columns: number) {
  const length = Math.max(1, Math.ceil(rows.length / columns));
  return Array.from({ length: Math.ceil(rows.length / length) }, (_, i) => ({ rows: rows.slice(i * length, (i + 1) * length) }));
}

export function planImage(plan: Plan, all: Member[], legion: Legion) {
  const t = teams(all, legion);
  const row = (m: Member, i: number): Row => ({ text: `${i + 1}  ${m.name}`, note: m.heroes, dot: m.voice });
  const led = (title: string, color: string, list: typeof t.palace): Block => ({
    title, color, info: `${list.length} ${list.length === 1 ? 'lead' : 'leads'}, ${list.reduce((sum, x) => sum + x.joiners.length + 1, 0)} players`,
    columns: list.map(({ lead, joiners }) => ({ head: lead.name, badge: lead.boost && `Pets ${lead.boost}`, rows: joiners.map(row) })),
  });
  const blocks = [led('Palace', '#ef8a72', t.palace), led('Aerie', '#82b6ea', t.aerie), {
    title: 'Pyro', color: '#93d3ae', info: `${t.captains.length} captains, ${t.squad.length} in the squad`,
    columns: [{ head: 'Captains', rows: t.captains.map(row) }, ...split(t.squad.map(row), 3).map((x, i) => ({ ...x, head: i ? undefined : 'Squad' }))],
  }];
  return drawBlocks(legionName(plan, legion), `${t.size} of ${LEGION_SIZE} players`, blocks, true);
}

export function namesImage(plan: Plan, all: Member[], only?: Legion) {
  const blocks = ([1, 2] as const).filter((x) => !only || x === only).flatMap((legion) => byAlliance(all.filter((m) => m.legion === legion)).map((group) => ({
    title: `${only ? '' : `${legionName(plan, legion)}: `}${group.tag ?? 'No alliance'}`, info: String(group.members.length), color: legion === 1 ? INK.gold : '#82b6ea',
    columns: split(group.members.map((m) => ({ text: m.name })), ACROSS),
  })));
  return drawBlocks(only ? legionName(plan, only) : 'Players', `${all.filter((m) => !only || m.legion === only).length} players`, blocks, false);
}

// Lines that end in a colon are headings, and indented lines stay indented.
export function notesImage(notes: string) {
  const c = document.createElement('canvas').getContext('2d')!;
  const width = WIDTH - 2 * EDGE - 96;
  const rows = notes.split('\n').flatMap((line) => {
    const head = /:\s*$/.test(line), indent = /^\s/.test(line) ? 48 : 0;
    c.font = font(head ? 650 : 400, 30);
    const parts = [''];
    for (const word of line.trim().split(/\s+/)) {
      const next = parts.at(-1) ? `${parts.at(-1)} ${word}` : word;
      if (parts.at(-1) && c.measureText(next).width > width - indent) parts.push(word); else parts[parts.length - 1] = next;
    }
    return parts.map((text) => ({ text, head, indent }));
  });
  const { element, c: target } = canvas(TOP + rows.length * LINE + 72 + EDGE, 'Battle plan', 'All times are UTC');
  box(target, EDGE, TOP, WIDTH - 2 * EDGE, rows.length * LINE + 72, 28, INK.panel);
  rows.forEach((row, i) => write(target, row.text, EDGE + 48 + row.indent, TOP + 36 + i * LINE + LINE / 2, row.head ? 650 : 400, 30, row.head ? INK.gold : INK.text, width));
  return element;
}

export async function download(make: () => HTMLCanvasElement, name: string) {
  await document.fonts.load("600 30px 'Onest Variable'");
  const blob = await new Promise<Blob | null>((resolve) => make().toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('image_failed');
  const file = new File([blob], `${name}.png`, { type: 'image/png' });
  // Phones offer to share the picture directly. Everywhere else it is saved.
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file] }).catch((error: Error) => { if (error.name !== 'AbortError') throw error; });
    return;
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
