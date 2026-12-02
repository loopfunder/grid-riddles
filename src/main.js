import {LiveBook, isId, label, relative, watchBook} from './live-book.js';
import {replayControls} from './book-replay.js';
import {presence} from './book-presence.js';
import {readBoard, countParts, countLine} from './count-line.js';
export {LiveBook} from './live-book.js';
export {planReplay} from './book-replay.js';

const palette = ['Ink', 'Blue', 'Coral', 'Green', 'Gold', 'Slate', 'Pink', 'Orange', 'Teal', 'Violet'];
const deltas = new Map([['ArrowLeft', [-1, 0]], ['ArrowRight', [1, 0]], ['ArrowUp', [0, -1]], ['ArrowDown', [0, 1]]]);
const isColour = value => typeof value === 'string' && value.length === 1 && !/[^0-9]/.test(value);
const isGrid = value => Array.isArray(value) && value.length >= 1 && value.length <= 12
  && value.every(row => typeof row === 'string' && row.length >= 1 && row.length <= 12
    && !/[^0-9]/.test(row) && row.length === value[0].length);
const inRange = (n, low, high) => Number.isInteger(n) && n >= low && n <= high;
async function loadCatalogue(fetchBook = fetch, signal) {
  const response = await fetchBook('./riddles/index.json',{cache:'no-cache',signal});
  if (!response.ok) throw Error('The book could not be loaded');
  const { version, riddles, slots = [] } = await response.json();
  if (version !== 1 || !Array.isArray(riddles) || riddles.length > 33) throw Error('Invalid riddle book');
  const ids = new Set();
  for (const entry of riddles) {
    if (!isId(entry?.id) || ids.has(entry.id)
        || typeof entry.title !== 'string' || !entry.title.trim() || entry.title.length > 60
        || typeof entry.author !== 'string' || !entry.author.trim() || entry.author.length > 60
        || !Array.isArray(entry.examples) || entry.examples.length !== 3
        || !entry.examples.every(pair => isGrid(pair?.input) && isGrid(pair?.output))
        || !isGrid(entry.test) || !isGrid(entry.answer)
        || !inRange(entry.stats?.steps, 1, 12) || !inRange(entry.stats?.colours, 1, 10)) {
      throw Error('Invalid riddle entry');
    }
    ids.add(entry.id);
  }
  if (!Array.isArray(slots) || slots.length > 33) throw Error('Invalid slots');
  for (const slot of slots) {
    const detail = slot?.detail;
    if (!isId(slot?.id) || ids.has(slot.id) || typeof slot.title !== 'string'
      || !['starter','standard','showcase'].includes(detail?.tier)
      || !Number.isFinite(detail.effort?.minutes) || detail.effort.minutes <= 0
      || detail.preview !== 'thumbs/slot-'+slot.id+'.svg'
      || !Array.isArray(detail.needs) || !detail.needs.every(n => typeof n === 'string')) throw Error('Invalid slot');
    ids.add(slot.id);
  }
  return { riddles, slots };
}

export async function loadBook(fetchBook = fetch) {
  return (await loadCatalogue(fetchBook)).riddles;
}

export function scoreAnswer(painted, solution) {
  let missing = 0;
  let wrong = 0;
  solution.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (painted[y][x] === ' ') missing++;
      else if (painted[y][x] !== row[x]) wrong++;
    }
  });
  return { missing, wrong };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function dimensions(node, w, h) {
  node.style.setProperty('--w', w);
  node.style.setProperty('--h', h);
}

function staticGrid(rows, label, mini = false) {
  const figure = el('figure', mini ? 'mini-figure' : 'grid-figure');
  const width = rows[0].length;
  const height = rows.length;
  const grid = el('div', mini ? 'grid mini-grid' : 'grid static-grid');
  grid.setAttribute('aria-hidden', 'true');
  dimensions(grid, width, height);
  for (const row of rows) for (const code of row) {
    const cell = el('span', 'cell', mini ? undefined : code);
    cell.dataset.colour = code;
    grid.append(cell);
  }
  if (!mini) {
    const caption = el('figcaption', null, label);
    caption.append(el('span', 'grid-size', ` ${width}×${height}`));
    figure.append(caption);
    const description = rows.map((row, i) =>
      `Row ${i + 1}: ${[...row].map(code => `${code} ${palette[code]}`).join(', ')}.`).join(' ');
    figure.append(el('p', 'sr-only', `${width} columns and ${height} rows. ${description}`));
  }
  figure.append(grid);
  return figure;
}

const byline = entry => `By ${entry.author}`;
export function pieceDetails({ width, height, steps, colours }) {
  return [`Up to ${width}×${height}`, `${steps} ${steps === 1 ? 'step' : 'steps'}`, `${colours} ${colours === 1 ? 'colour' : 'colours'}`];
}

function share(entry) {
  const group = el('div', 'share');
  const button = el('button', 'copy-link', 'Copy link');
  button.type = 'button';
  button.setAttribute('aria-label', `Copy link to ${entry.title}`);
  const status = el('span', 'share-status');
  status.setAttribute('role', 'status');
  button.addEventListener('click', async () => {
    const pieceUrl = new URL(location.href);
    pieceUrl.searchParams.delete('replay');
    pieceUrl.hash = entry.id;
    const address = pieceUrl.href;
    try {
      await navigator.clipboard.writeText(address);
      status.textContent = 'Copied';
    } catch {
      const field = el('input', 'copy-field');
      field.readOnly = true;
      field.value = address;
      field.setAttribute('aria-label', `Link to ${entry.title}, select and copy`);
      status.replaceChildren('Select and copy:', field);
      field.select();
    }
  });
  group.append(button, status);
  return group;
}

function card(entry) {
  const item = el('li', 'riddle-card');
  const link = el('a', 'card-link');
  item.dataset.plate = entry.id;
  link.href = `#${entry.id}`;
  const art = el('div', 'card-art');
  art.setAttribute('aria-hidden', 'true');
  const image = el('img', 'thumbnail');
  image.src = `thumbs/${entry.id}.svg`;
  image.alt = '';
  art.append(image);
  const text = el('div', 'card-text');
  text.append(el('span', 'eyebrow', `Plate ${entry.id.slice(1)}`), el('h3', null, entry.title), el('p', 'card-meta', byline(entry)));
  const facts = el('p', 'facts', pieceDetails(entry.stats).join('  ·  '));
  art.append(el('span', 'open-mark', '↗'));
  link.append(art, text);
  item.append(link, facts, share(entry));
  return { item, link };
}

function slotCard({id, title, detail}) {
  const item = el('li', 'riddle-card slot-card');
  item.dataset.plate = id;
  const button = el('button', 'slot-button');
  button.type = 'button';
  const image = el('img', 'thumbnail');
  image.src = detail.preview;
  image.alt = '';
  image.loading = 'lazy';
  const header = el('span','slot-heading');
  const status = el('span','slot-state');
  const compute = ['light','standard','heavy'].includes(detail.effort.model) ? ' · '+detail.effort.model+' effort' : '';
  header.append(el('span','eyebrow',id.toUpperCase()+' · '+detail.tier),
    el('strong',null,title), el('span','card-meta','About '+detail.effort.minutes+' min'+compute),status);
  button.append(image,header);
  const panel = el('div','card-text');
  panel.id = 'slot-info-'+id;
  panel.hidden = true;
  button.setAttribute('aria-controls',panel.id);
  button.setAttribute('aria-expanded','false');
  button.onclick = () => {
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded',String(!panel.hidden));
  };
  const requirements = el('details');
  const list = el('ul');
  list.append(...detail.needs.map(need => el('li', null, need)));
  requirements.append(el('summary', null, 'What to make'), list, el('p', null, detail.effort.why));
  const claim = el('a','contribute','Claim this spot');
  claim.href = 'https://loopfunder.com/help-build/grid-riddles?claim='+id;
  panel.append(el('p',null,detail.summary),requirements,el('p',null,'How it works — reserve this slot on the board, then give its instructions to your agent.'),claim);
  item.append(button,panel);
  function update(row,replay) {
    item.dataset.state = row?.state || 'open';
    const text = label(row);
    if (status.textContent !== text) status.textContent = text;
    button.title = text;
    claim.hidden = Boolean(row) || replay;
  }
  return {item,button,panel,update};
}

function readingNote({examples}) {
  const sizes = examples.map(({input, output}) =>
    `${input[0].length}×${input.length} → ${output[0].length}×${output.length}`);
  const {input, output} = examples[0];
  const before = input.join('');
  const after = output.join('');
  const introduced = [...new Set(after)].filter(c => !before.includes(c));
  let clue;
  if (introduced.length) {
    clue = `Look for the new ${palette[introduced[0]].toLowerCase()} squares in the first output. Which input squares did they replace?`;
  } else if (after.length < before.length) {
    clue = `The first pair keeps ${after.length} of its ${before.length} squares. Look along the four edges to work out what was kept.`;
  } else if (after.length > before.length) {
    clue = `The first frame grows from ${before.length} to ${after.length} squares. Find a landmark you can recognise twice.`;
  } else {
    const changed = [...before].filter((colour, i) => colour !== after[i]).length;
    clue = `In the first pair, ${changed} of ${before.length} positions change in reading order. Follow a colour that moves across a gap.`;
  }
  return `${clue} The three worked frames measure ${sizes.join(' / ')}.`;
}

function exampleCard({ input, output }, i) {
  const item = el('li', 'example');
  const wide = Math.max(input[0].length, output[0].length) > 6;
  const pair = el('div', wide ? 'example-pair wide' : 'example-pair');
  const arrow = el('span', 'pair-arrow', '→');
  arrow.setAttribute('aria-hidden', 'true');
  pair.append(staticGrid(input, 'Input'), arrow, staticGrid(output, 'Output'));
  item.append(el('h4', null, `Example ${i + 1}`), pair);
  return item;
}

function editor(get) {
  const board = get('answer-grid');
  const status = get('answer-status');
  let solution, painted, cells, width, height;
  let selected = '0';
  let tabStop;
  const paletteButtons = palette.map((name, i) => {
    const button = el('button', 'swatch', String(i));
    button.type = 'button';
    button.dataset.colour = i;
    button.title = `${i} ${name}`;
    button.setAttribute('aria-label', `Paint colour ${i}, ${name}`);
    button.addEventListener('click', () => select(String(i)));
    return button;
  });
  get('palette').replaceChildren(...paletteButtons);

  function select(code) {
    selected = code;
    paletteButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === Number(code))));
    get('fill-answer').title = `Fill all squares with ${code} ${palette[code]}`;
    get('fill-answer').setAttribute('aria-label', get('fill-answer').title);
  }

  function setCell(x, y, code) {
    const button = cells[y][x];
    painted[y][x] = code;
    button.textContent = code;
    button.dataset.colour = code;
    const value = code === ' ' ? 'unpainted' : `${code} ${palette[code]}`;
    button.setAttribute('aria-label', `Row ${y + 1}, column ${x + 1}, ${value}`);
  }

  function setTabStop(button) {
    if (tabStop) tabStop.tabIndex = -1;
    button.tabIndex = 0;
    tabStop = button;
  }

  function setStatus(message, result = '') {
    status.textContent = message;
    status.dataset.result = result;
  }

  function paint(x, y, code) {
    setCell(x, y, code);
    if (status.textContent) setStatus('');
  }

  function reset(code, message) {
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) setCell(x, y, code);
    setStatus(message);
  }

  get('clear-answer').addEventListener('click', () => reset(' ', 'All squares cleared.'));
  get('fill-answer').addEventListener('click', () => reset(selected, `Filled with ${selected} ${palette[selected]}.`));
  get('check-answer').addEventListener('click', () => {
    const { missing, wrong } = scoreAnswer(painted, solution);
    if (missing) setStatus(`${missing} ${missing === 1 ? 'square still needs' : 'squares still need'} paint.`, 'retry');
    else if (wrong) setStatus(`${wrong} ${wrong === 1 ? 'square differs' : 'squares differ'} from the answer. Try again.`, 'retry');
    else setStatus('Correct. You found the rule.', 'correct');
  });

  return function start(answer) {
    solution = answer;
    width = answer[0].length;
    height = answer.length;
    painted = Array.from({ length: height }, () => Array(width).fill(' '));
    dimensions(board, width, height);
    get('answer-size').textContent = `${width}×${height}`;
    select('0');

    cells = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => {
      const cell = el('button', 'cell');
      cell.type = 'button';
      cell.tabIndex = -1;
      cell.addEventListener('focus', () => setTabStop(cell));
      cell.addEventListener('click', () => {
        setTabStop(cell);
        paint(x, y, selected);
      });
      cell.addEventListener('keydown', event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (deltas.has(event.key)) {
          event.preventDefault();
          const [dx, dy] = deltas.get(event.key);
          cells[y + dy]?.[x + dx]?.focus();
        } else if (isColour(event.key)) {
          event.preventDefault();
          select(event.key);
          paint(x, y, event.key);
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault();
          paint(x, y, ' ');
        }
      });
      return cell;
    }));
    board.replaceChildren(...cells.flat());
    setTabStop(cells[0][0]);
    reset(' ', '');
  };
}

async function mount() {
  const get = id => document.getElementById(id);
  const live = new LiveBook();
  try {
    live.publish(await loadCatalogue(fetch,AbortSignal.timeout(8000)));
  } catch {
    const retry = el('button', 'copy-link', 'Try again');
    retry.addEventListener('click', () => location.reload());
    get('load-status').replaceChildren('The collection couldn’t load. ', retry);
    return;
  }
  get('load-status').hidden = true;
  const book = get('book');
  const play = get('play');
  const routeStatus = get('route-status');
  const cards = new Map(), openings = new Map();
  const startAnswer = editor(get);
  get('jump-answer').addEventListener('click', () => get('answer-grid').querySelector('[tabindex="0"]').focus());
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const people = presence(get,motion);
  let current, featured, riddles = [], playback;
  let previousIds, lastStrip, lastStates = new Map();
  // One count line from the desk board read at page load (and again when a new
  // contributor's piece is published); without it, only the built part shows.
  const words = {built_one:'riddle',built_many:'riddles',item_one:'riddle slot',item_many:'riddle slots'};
  const founders = new Set(['q001','q002','q003']);
  let board = null, boardAsked = 0;
  function askBoard() {
    boardAsked = Date.now();
    readBoard('grid-riddles',AbortSignal.timeout(8000)).then(next => {
      board = next;
      if (!playback?.active) counts();
    }).catch(() => {});
  }
  function counts() {
    const ids = riddles.map(p => p.id);
    get('book-count').textContent = countLine(countParts(ids,board,founders),words);
    get('slot-count').textContent = board ? board.open+' open' : '';
    if (board && Date.now()-boardAsked > 60000 && ids.some(id => board.tickets.has(id) && !board.merged.has(id))) askBoard();
  }
  const rank = {starter:1,standard:2,showcase:3};
  function cover() {
    const next = [...riddles].sort((a,b) => (rank[b.tier] ?? 0)-(rank[a.tier] ?? 0) || b.stats.steps-a.stats.steps)[0];
    get('cover-plate').hidden = get('start-riddle').hidden = !next;
    if (!next || featured === next) {featured=next;return;}
    featured = next;
    const url = `#${featured.id}`;
    get('start-riddle').href = url;
    get('start-riddle').hidden = false;
    get('plate-title').href = url;
    get('plate-title').textContent = featured.title;
    get('plate-id').textContent = `Plate ${featured.id.slice(1)}`;
    get('plate-pair').hidden = get('plate-caption').hidden = false;
    let index = 0;
    function showExample() {
      const pair = featured.examples[index];
      const arrow = el('span', 'diagram-arrow', '→');
      arrow.setAttribute('aria-hidden', 'true');
      get('plate-pair').replaceChildren(staticGrid(pair.input, 'Input'), arrow, staticGrid(pair.output, 'Output'));
      get('plate-count').textContent = `Example ${index + 1} of ${featured.examples.length} · ${byline(featured)}`;
    }
    get('turn-example').onclick = () => {
      index = (index + 1) % featured.examples.length;
      showExample();
      get('plate-status').textContent = `${featured.title}, ${get('plate-count').textContent}`;
    };
    showExample();
  }

  function reconcile(list,nodes) {
    const keep = new Set(nodes);
    for (const child of [...list.children]) if (!keep.has(child)) child.remove();
    nodes.forEach((node,i) => {if (list.children[i] !== node) list.insertBefore(node,list.children[i] ?? null);});
  }

  function strip() {
    const states = new Map(), lines = [];
    for (const slot of live.catalogue.slots) {
      const row = live.status(slot.id);
      if (row) {
        states.set(slot.id,label(row));
        lines.push([slot.title,label(row),relative(row.since)]);
      }
    }
    const arrivals = riddles.map(p => ({p,...live.placed(p.id)})).sort((a,b) =>
      (Date.parse(b.at)||0)-(Date.parse(a.at)||0) || a.p.id.localeCompare(b.p.id));
    for (const {p,handle} of arrivals) {
      states.set(p.id,'Placed by '+handle);
    }
    for (const {p,handle,at} of arrivals.slice(0,5)) lines.push([p.title,'Placed by '+handle,relative(at)]);
    const text = JSON.stringify(lines);
    if (text !== lastStrip) {
      const entries = lines.map(([title,state,time]) => {
        const li = el('li');
        li.append(el('strong',null,title),el('span',null,state+' · '+time));
        return li;
      });
      get('activity-list').replaceChildren(...(entries.length ? entries : [el('li',null,'Waiting for the first arrival.')]));
      lastStrip = text;
    }
    const changes = [];
    for (const [id,state] of states) if (lastStates.get(id) !== state) changes.push(id.toUpperCase()+' · '+state);
    // Removals are not announced: a removed piece simply leaves the book.
    if (lastStates.size && changes.length) get('activity-news').textContent = changes.join('. ');
    lastStates = states;
  }

  function render(frame = null) {
    const playingBack = Boolean(frame);
    const focusPlate = document.activeElement.closest('[data-plate]')?.dataset.plate;
    riddles = (frame?.pieces ?? live.pieces()).map(piece => {
      const key = JSON.stringify(piece);
      if (cards.get(piece.id)?.key !== key) cards.set(piece.id,{...card(piece),key,piece});
      return cards.get(piece.id).piece;
    });
    const ids = new Set(riddles.map(p => p.id));
    const nodes = riddles.map(p => {
      const {item} = cards.get(p.id);
      if (!playingBack && previousIds && !previousIds.has(p.id)) {
        item.classList.add('arrived');
      }
      const credit = (!playingBack || frame.end) && live.placed(p.id);
      const line = item.querySelector('.card-meta');
      const by = credit?.at ? 'Placed by '+credit.handle : byline(p);
      if (line.textContent !== by) line.textContent = by;
      return item;
    });
    if (!playingBack) previousIds = ids;
    for (const row of frame?.historical ?? []) {
      const item = el('li','riddle-card historical');
      item.append(el('span','eyebrow',row.item_id.toUpperCase()+' · Historical plate'),el('strong',null,row.title));
      nodes.push(item);
    }
    reconcile(get('riddle-list'),nodes);
    if (playingBack) get('book-count').textContent = nodes.length+' '+(nodes.length===1?'riddle':'riddles');
    get('empty-book').hidden = Boolean(nodes.length);
    get('empty-book').textContent = playingBack?'The book is empty.':'No riddles yet. The first checked piece will open the book.';
    cover();
    const slotNodes = live.catalogue.slots.map(slot => {
      const key = JSON.stringify(slot);
      if (openings.get(slot.id)?.key !== key) openings.set(slot.id,{...slotCard(slot),key});
      const entry = openings.get(slot.id), row = live.status(slot.id);
      entry.update(row,playingBack);
      return entry.item;
    });
    reconcile(get('slot-list'),slotNodes);
    get('slot-heading').hidden = get('slot-list').hidden = playingBack && !frame.end;
    if (!playingBack) {counts();strip();}
    route(false);
    if (focusPlate && document.activeElement === document.body) {
      (document.querySelector('[data-plate="'+focusPlate+'"] :is(a,button)') || get('book-title')).focus({preventScroll:true});
    }
    people.draw();
  }

  function route(navigate = true) {
    const previous = current;
    const hash = window.location.hash === '#content' ? '' : window.location.hash;
    current = riddles.find(entry => hash === `#${entry.id}`);
    book.hidden = Boolean(current);
    play.hidden = !current;
    if (!current) {
      document.title = 'Grid Riddles';
      delete play.dataset.plate;
      const slot = openings.get(hash.slice(1));
      const available = slot?.item.isConnected && !get('slot-list').hidden;
      routeStatus.hidden = !hash || available;
      routeStatus.textContent = routeStatus.hidden ? '' : 'That riddle isn’t in the book.';
      if (available && navigate) {
        if (slot.panel.hidden) slot.button.click();
        slot.button.focus();
      } else if (previous) (cards.get(previous.id)?.link.isConnected ? cards.get(previous.id).link : get('book-title')).focus();
      return;
    }
    play.dataset.plate = current.id;
    const next = get('next-riddle');
    const nextIndex = (riddles.indexOf(current) + 1) % riddles.length;
    next.hidden = riddles.length <= 1;
    next.href = `#${riddles[nextIndex].id}`;
    if (previous === current) return;
    document.title = `${current.title} · Grid Riddles`;
    get('riddle-title').textContent = current.title;
    get('play-id').textContent = `Riddle plate / ${current.id.slice(1)}`;
    get('riddle-meta').textContent = [byline(current), current.tier, ...pieceDetails(current.stats)].filter(Boolean).join(' · ');
    get('riddle-note').textContent = readingNote(current);
    get('play-share').replaceChildren(share(current));
    get('examples').replaceChildren(...current.examples.map(exampleCard));
    get('test-input').replaceChildren(staticGrid(current.test, 'Test input'));
    startAnswer(current.answer);
    get('riddle-title').focus({ preventScroll: true });
    get('book-link').scrollIntoView({ block: 'start' });
  }

  document.querySelector('.skip-link').addEventListener('click', event => {
    event.preventDefault();
    get('content').focus();
  });
  const poll = watchBook(live,signal => loadCatalogue(fetch,signal),() => render());
  function mode(replay) {
    get('edition-heading').textContent = replay ? 'Grid Riddles replay' : 'Happening now';
    get('book-link').textContent = replay ? '← Back to replay' : '← Back to the book';
    poll(!replay && !document.hidden);
    people.sync(!replay && !document.hidden);
  }
  playback = replayControls(get,live,render,mode,motion);
  askBoard();
  render();
  void playback.sync();
  mode(playback.active);
  window.addEventListener('hashchange',() => {
    if (playback.active && location.hash) playback.pause();
    route();
    people.draw();
  });
  document.addEventListener('visibilitychange',() => mode(playback.active));
  window.addEventListener('pagehide',() => {poll(false);people.sync(false);});
  window.addEventListener('pageshow',() => mode(playback.active));
  route();
}

if (typeof document !== 'undefined') void mount();
