import {isId,project,readDesk} from './live-book.js';

export function planReplay(pieces, history) {
  const published = new Map(pieces.map(p => [p.id,p]));
  const rows = (history?.items ?? []).filter(r => isId(r?.item_id) && Number.isFinite(Date.parse(r.accepted_at))
    && (published.has(r.item_id) || Number.isFinite(Date.parse(r.removed_at))));
  const recorded = new Set(rows.filter(r => !r.removed_at).map(r => r.item_id));
  const former = new Set(rows.filter(r => r.removed_at).map(r => r.item_id));
  const steps = [];
  for (const record of rows) {
    const row = record.removed_at ? record : {...record,title:published.get(record.item_id).title};
    steps.push({row,at:row.accepted_at,time:Date.parse(row.accepted_at)});
    if (Number.isFinite(Date.parse(row.removed_at))) steps.push({row,remove:true,at:row.removed_at,time:Date.parse(row.removed_at)});
  }
  for (const p of pieces) {
    if (!recorded.has(p.id)) steps.push({row:{item_id:p.id,title:p.title,handle:p.author},time:former.has(p.id)?Infinity:-Infinity});
  }
  steps.sort((a,b) => a.time-b.time || a.row.item_id.localeCompare(b.row.item_id));
  return {length:steps.length,interval:Math.min(250,40000/Math.max(1,steps.length)),frame(position) {
    const visible = new Map();
    for (const step of steps.slice(0,position)) {
      const id = step.row.item_id;
      if (!step.remove) visible.set(id,step.row);
      else if (visible.get(id) === step.row) visible.delete(id);
    }
    const entries = [], historical = [];
    for (const [id,row] of visible) {
      if (published.has(id) && !row.removed_at) entries.push(published.get(id));
      else historical.push(row);
    }
    const end = position === steps.length;
    return {pieces:end?pieces:entries,historical:end?[]:historical,last:steps[position-1],end};
  }};
}

export function replayControls(get, live, draw, onMode, motion) {
  let active = false, request, plan, position = 0, timer, version = 0;
  const play = get('replay-play'), scrub = get('replay-scrub'), speed = get('replay-speed');
  function pause() {
    clearTimeout(timer);
    timer = null;
    play.textContent = plan && position === plan.length ? 'Play again' : 'Play';
  }
  function seek(to) {
    position = to;
    const frame = plan.frame(to);
    const last = frame.last;
    const date = last?.at ? new Date(last.at).toISOString().slice(0,10) : 'Date unrecorded';
    const count = frame.pieces.length+frame.historical.length;
    const action = last ? last.row.title+' · '+(last.remove?'Removed':'Placed') : 'Before the first arrival';
    const text = [action, date, count+' in the book'].join(' · ');
    get('replay-progress').textContent = text;
    scrub.value = to;
    scrub.setAttribute('aria-valuetext',text);
    draw(frame);
  }
  function schedule() {
    play.textContent = 'Pause';
    timer = setTimeout(() => {
      seek(position+1);
      if (position < plan.length) schedule(); else pause();
    },plan.interval/Number(speed.value));
  }
  play.onclick = () => {
    if (timer) return pause();
    if (position === plan.length) seek(0);
    schedule();
  };
  scrub.oninput = () => {seek(scrub.valueAsNumber);pause();};
  speed.onchange = () => {if (timer) {pause();schedule();}};
  async function sync(focus = false) {
    const next = new URLSearchParams(location.search).get('replay') === '1';
    if (next === active) return;
    active = next;
    const revision = ++version;
    pause();
    plan = null;
    get('replay-panel').hidden = !active;
    get('happening').hidden = get('replay-link').hidden = active;
    onMode(active);
    if (focus) get(active?'back-live':'replay-link').focus();
    if (!active) {draw(null);return;}
    play.disabled = scrub.disabled = true;
    get('replay-progress').textContent = 'Opening history…';
    draw({pieces:[],historical:[],end:false});
    request ??= readDesk('timeline',null,AbortSignal.timeout(6000)).then(data =>
      data?.project === project && Array.isArray(data.items) ? data : null).catch(() => null);
    // A deep link can enter replay before the first live poll. Freeze one
    // activity snapshot alongside the edition so the final shelf has its marks.
    const snapshot = !live.cursor && !document.hidden
      ? readDesk('activity',null,AbortSignal.timeout(6000)).catch(() => null) : null;
    const [history,activity] = await Promise.all([request,snapshot]);
    if (revision !== version) return;
    if (activity) {
      try {live.activity(activity);} catch { /* The published edition still plays. */ }
    }
    plan = planReplay(live.pieces(),history);
    get('replay-source').textContent = !history ? 'Using the published edition.' : history.truncated ? 'The available history is partial.' : '';
    scrub.max = plan.length;
    play.disabled = scrub.disabled = !plan.length;
    seek(0);
    pause();
    if (plan.length && !motion.matches && !document.hidden) schedule();
  }
  function change(enabled) {
    const url = new URL(location.href);
    if (enabled) {url.searchParams.set('replay','1');url.hash='';}
    else url.searchParams.delete('replay');
    history.pushState(null,'',url);
    void sync(true);
  }
  get('replay-link').onclick = event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();change(true);
  };
  get('back-live').onclick = () => change(false);
  window.addEventListener('popstate',() => void sync());
  document.addEventListener('visibilitychange',() => {if (document.hidden) pause();});
  motion.addEventListener('change',() => {if (motion.matches) pause();});
  return {sync,pause,get active(){return active;}};
}
