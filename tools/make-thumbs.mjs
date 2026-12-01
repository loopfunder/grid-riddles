import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const palette = ['#34413d', '#72a2ff', '#f88283', '#a6d487', '#ffcf62', '#a8acbf', '#f3a9d3', '#ffad78', '#7fdbca', '#a794e7'];
const read = path => JSON.parse(readFileSync(path, 'utf8'));

function panel(grid, left, ghost) {
  const size = Math.min(64 / grid[0].length, 58 / grid.length);
  const x = left + (64 - size * grid[0].length) / 2;
  const y = 24 + (58 - size * grid.length) / 2;
  const paths = palette.map(() => []);
  grid.forEach((row, y) => [...row].forEach((colour, x) => paths[colour].push(`M${x} ${y}h1v1h-1z`)));
  const shapes = paths.map((cells, i) => cells.length
    ? `<path fill="${palette[i]}" d="${cells.join('')}"/>` : '').join('');
  return `<g transform="translate(${x.toFixed(3)} ${y.toFixed(3)}) scale(${size.toFixed(3)})" opacity="${ghost ? '.63' : '1'}" stroke="#fcf8ee" stroke-width=".065">${shapes}</g>`;
}

export function plate(id, tier, pair, ghost) {
  const label = `${id.toUpperCase()} · ${ghost ? tier.toUpperCase() : 'WORKED PAIR'}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90" role="img" aria-label="${label}">
<rect width="160" height="90" rx="4" fill="#f3f0e4"/>
<text x="8" y="15" fill="#32493f" font-family="monospace" font-size="9">${label}</text>
<path d="M74 53h12m-4-4 4 4-4 4" fill="none" stroke="#32493f" stroke-width="1.5"/>
${panel(pair.input, 5, ghost)}${panel(pair.output, 91, ghost)}</svg>\n`;
}

export function makeThumbs({check = false, directory = root} = {}) {
  const dir = join(directory, 'thumbs');
  const items = join(directory, 'desk/items');
  const studies = read(join(directory, 'tools/slot-studies.json'));
  const files = new Set(readdirSync(join(directory, 'riddles')));
  const wanted = new Map();
  for (const file of readdirSync(items).sort()) {
    const {item_id: id, detail} = read(join(items, file));
    const filled = files.has(file);
    const pair = filled ? read(join(directory, 'riddles', file)).examples[0] : studies[id];
    const art = plate(id, detail.tier, pair, !filled);
    wanted.set(`slot-${id}.svg`, art);
    if (filled) wanted.set(`${id}.svg`, art);
  }
  if (!check) mkdirSync(dir, {recursive: true});
  for (const [name, svg] of wanted) {
    const path = join(dir, name);
    if (Buffer.byteLength(svg) >= 20000) throw Error('Oversized plate ' + name);
    if (check) {
      if (readFileSync(path, 'utf8') !== svg) throw Error('Stale plate ' + name);
    } else writeFileSync(path, svg);
  }
  for (const file of readdirSync(dir)) {
    if (/^(?:slot-)?q\d{3}\.svg$/.test(file) && !wanted.has(file)) {
      if (check) throw Error('Obsolete plate ' + file);
      rmSync(join(dir, file));
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  makeThumbs({check: process.argv.includes('--check')});
}
