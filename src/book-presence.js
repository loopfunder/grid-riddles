import {handle,isId,project} from './live-book.js';

const clamp = n => Math.max(0,Math.min(.999,n));

// Each plate occupies one unit of world height. Within it, x/y are fractions
// of that plate. The address survives a change from one to four shelf columns.
export function presence(get, motion) {
  const toggle = get('people-toggle'), count = get('people-count');
  let preference, wanted = !motion.matches, enabled = false, version = 0, api, queue = Promise.resolve();
  let peers = [], population = 0, point, lastMove = -Infinity, trailing;
  const markers = [];
  function draw() {
    for (const marker of markers.splice(0)) marker.remove();
    count.textContent = population ? population+' '+(population===1?'person':'people')+' here' : '';
    for (const raw of peers) {
      if (!Number.isFinite(raw?.x) || !Number.isFinite(raw.y)) continue;
      const id = isId(raw.slot) ? raw.slot : 'q'+String(1+Math.floor(raw.y)).padStart(3,'0');
      if (!isId(id)) continue;
      const target = [...document.querySelectorAll('[data-plate="'+id+'"]')].find(n => n.getClientRects().length);
      if (!target) continue;
      const marker = document.createElement('span');
      marker.className = 'visitor-mark';
      marker.title = handle(raw.handle) || 'a visitor';
      marker.setAttribute('role','img');
      marker.setAttribute('aria-label',marker.title+' at '+id);
      marker.style.left = (3+94*clamp(raw.x))+'%';
      marker.style.top = (3+94*clamp(raw.y-(Number(id.slice(1))-1)))+'%';
      target.append(marker);
      markers.push(marker);
    }
  }
  function send() {
    clearTimeout(trailing);
    if (!api || !point) return;
    lastMove = performance.now();
    try {Promise.resolve(api.move(point)).catch(()=>{});} catch {}
  }
  function focus(event) {
    if (!enabled) return;
    const plate = event.target.closest?.('[data-plate]');
    if (!plate || !isId(plate.dataset.plate)) return;
    const box = plate.getBoundingClientRect();
    const pointer = event.type === 'pointermove';
    point = {slot:plate.dataset.plate,x:pointer?clamp((event.clientX-box.left)/box.width):.5,
      y:Number(plate.dataset.plate.slice(1))-1+(pointer?clamp((event.clientY-box.top)/box.height):.5)};
    clearTimeout(trailing);
    const wait = 200-(performance.now()-lastMove);
    if (wait <= 0) send(); else trailing = setTimeout(send,wait);
  }
  document.addEventListener('focusin',focus);
  document.addEventListener('pointermove',focus);
  let allowed = false;
  function sync(next) {
    allowed = next;
    toggle.setAttribute('aria-pressed',String(wanted));
    toggle.textContent = wanted ? 'Hide visitors' : 'Show visitors';
    if (enabled === (allowed && wanted)) return;
    enabled = allowed && wanted;
    const turn = ++version;
    clearTimeout(trailing);
    peers = []; population = 0; draw();
    if (enabled && document.activeElement) focus({target:document.activeElement,type:'focusin'});
    const leaving = api;
    api = undefined;
    queue = queue.then(async () => {
      await leaving?.leave();
      if (!enabled || turn !== version) return;
      const module = await import('https://loopfunder.com/js/world-presence.js');
      if (!enabled || turn !== version) return;
      const joined = await module.join(project,{initialPoint:point,onChange(state) {
        if (turn !== version) return;
        peers = state?.enabled === true && Array.isArray(state.visitors)
          ? state.visitors.slice(0,100).filter(v => v && (!state.selfKey || v.key !== state.selfKey)).slice(0,50) : [];
        population = state?.enabled === true && Number.isSafeInteger(state.count) && state.count>0 ? state.count : 0;
        draw();
      }});
      if (joined === false || joined?.active === false) return;
      const channel = joined?.move ? joined : module;
      if (turn !== version) {await channel.leave();return;}
      api = channel;
      send();
    }).catch(()=>{});
  }
  toggle.onclick = () => {preference = wanted = !wanted;sync(allowed);};
  motion.addEventListener('change',() => {wanted = preference ?? !motion.matches;sync(allowed);});
  return {sync,draw};
}
