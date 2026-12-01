export const project = 'grid-riddles';
export const isId = id => typeof id === 'string' && id.length === 4 && /^q(?:00[1-9]|0[12][0-9]|03[0-3])$/.test(id);
export const handle = value => typeof value === 'string' && /^[~@]?[a-z0-9][a-z0-9-]{0,38}$/i.test(value) ? value : '';
const states = new Set(['claimed','submitted','checked','agreeing']);

export class LiveBook {
  catalogue = null;
  live = new Map();
  accepted = new Map();
  removed = new Map();
  observed = new Map();
  online = false;
  seq = -1;
  cursor = '';

  publish(next, now = Date.now()) {
    const old = this.catalogue;
    for (const piece of next.riddles) {
      if (old && !old.riddles.some(p => p.id === piece.id)) this.observed.set(piece.id,new Date(now).toISOString());
      if (this.removed.has(piece.id) && this.removed.get(piece.id) !== JSON.stringify(piece)) this.removed.delete(piece.id);
    }
    for (const piece of old?.riddles ?? []) {
      if (!next.riddles.some(p => p.id === piece.id)) {
        this.observed.delete(piece.id);
        this.accepted.delete(piece.id);
        this.removed.delete(piece.id);
      }
    }
    this.catalogue = next;
  }

  activity(data) {
    if (typeof data?.cursor !== 'string' || !Array.isArray(data.live) || !Array.isArray(data.events)) throw Error('Invalid activity');
    this.live = new Map(data.live.filter(r => isId(r?.item_id) && states.has(r.state)).map(r => [r.item_id,r]));
    const fresh = data.events.filter(e => isId(e?.item_id) && Number.isSafeInteger(e.seq) && e.seq > this.seq)
      .sort((a,b) => a.seq-b.seq);
    const latest = new Map(), withdrawals = new Map();
    for (const e of fresh) {
      this.seq = e.seq;
      if (e.kind === 'removed') withdrawals.set(e.item_id,e);
      if (e.kind === 'accepted' || e.kind === 'removed') latest.set(e.item_id,e);
    }
    for (const [id,event] of latest) {
      if (event.kind === 'accepted') {
        const piece = this.catalogue?.riddles.find(p => p.id === id);
        const withdrawal = withdrawals.get(id);
        // The first page can contain years of history. Only suppress art that
        // we observed before withdrawal or can identify as the old occupant.
        if (piece && withdrawal && piece.author === withdrawal.handle
            && (piece.author !== event.handle || this.accepted.has(id))) {
          this.removed.set(id,JSON.stringify(piece));
        }
        this.accepted.set(id,event);
      } else {
        this.accepted.delete(id);
        this.observed.delete(id);
        this.removed.set(id,JSON.stringify(this.catalogue?.riddles.find(p => p.id === id)));
      }
    }
    this.online = true;
    this.cursor = data.cursor;
  }

  pieces() { return this.catalogue.riddles.filter(p => !this.removed.has(p.id)); }

  status(id) {
    const event = this.accepted.get(id);
    return this.live.get(id) ?? (event && {state:'pending',handle:event.handle,since:event.at});
  }

  placed(id) {
    const event = this.accepted.get(id);
    return {at:event?.at ?? this.observed.get(id),handle:handle(event?.handle) || this.catalogue.riddles.find(p => p.id === id)?.author};
  }
}

export async function readDesk(action, cursor, signal) {
  const url = new URL('https://loopfunder.com/api/desk');
  url.search = new URLSearchParams({action,project});
  if (cursor) url.searchParams.set('since',cursor);
  const response = await fetch(url,{credentials:'omit',cache:'no-cache',signal});
  if (!response.ok) throw Error('Activity unavailable');
  return response.json();
}

// Independent clocks keep the local publication moving while the desk is slow.
export function watchBook(book, loadCatalogue, render) {
  let generation = null;
  async function poll(run, local, delay = 15000) {
    if (run.signal.aborted) return;
    const signal = AbortSignal.any([run.signal,AbortSignal.timeout(8000)]);
    try {
      const value = local ? await loadCatalogue(signal) : await readDesk('activity',book.cursor,signal);
      if (run.signal.aborted) return;
      if (local) book.publish(value);
      else book.activity(value);
      delay = 15000;
    } catch {
      if (run.signal.aborted) return;
      if (!local) {book.online = false;book.live.clear();}
      delay = Math.min(delay*2,120000);
    }
    render();
    if (!run.signal.aborted) {
      const timer = setTimeout(() => {
        run.signal.removeEventListener('abort',cancel);
        void poll(run,local,delay);
      },delay);
      const cancel = () => clearTimeout(timer);
      run.signal.addEventListener('abort',cancel,{once:true});
    }
  }
  return enabled => {
    if (Boolean(generation) === enabled) return;
    generation?.abort();
    generation = enabled ? new AbortController() : null;
    if (enabled) {
      void poll(generation,false);
      void poll(generation,true);
    }
  };
}

export function label(row) {
  if (!row) return 'Open slot';
  const name = handle(row.handle);
  if (row.state === 'pending') return 'Accepted · awaiting publication';
  if (row.state === 'claimed') return name ? 'Claimed by '+name : 'Claimed';
  return name ? 'Being checked · '+name : 'Being checked';
}

export function relative(at) {
  const seconds = Math.max(0,(Date.now()-Date.parse(at))/1000);
  if (!Number.isFinite(seconds)) return 'Date unrecorded';
  if (seconds < 60) return 'Just now';
  for (const [scale,unit] of [[86400,'d'],[3600,'h'],[60,'m']]) {
    if (seconds >= scale) return Math.floor(seconds/scale)+unit+' ago';
  }
}
