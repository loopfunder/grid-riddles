// No live desk or presence traffic. Both viewport runs use the same public
// plate data, with successive editions and clock advancement entirely in RAM.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {desk,moduleURL,openBrowser,publishedAsset,site} from './replay-browser.mjs';

const read = async path => JSON.parse(await readFile(new URL(path,import.meta.url),'utf8'));
const catalogue = await read('../riddles/index.json');
// Keep the transition scenario usable after the real q008 is eventually built.
if (!catalogue.slots.some(slot=>slot.id==='q008')) {
  const {item_id:id,title,detail} = await read('../desk/items/q008.json');
  catalogue.slots.push({id,title,detail});
  catalogue.riddles = catalogue.riddles.filter(piece=>piece.id!==id);
}
const fixture = await read('../test/fixtures/book-activity.json');
const history = {project:'grid-riddles',truncated:false,items:[
  {item_id:'q004',title:'Side by side',handle:'~sol-seed-d',accepted_at:fixture.events[2].at,removed_at:null},
  {item_id:'q004',title:'Earlier plate',handle:'~pilot-builder',accepted_at:fixture.events[0].at,removed_at:fixture.events[1].at}
]};
const fakePresence = `
  export function join(project,{onChange}) {
    window.joins=(window.joins||0)+1;
    onChange({enabled:true,selfKey:'self',count:3,visitors:[
      {key:'self',x:.1,y:7.1,slot:'q008'}, {key:'other',handle:'~ada',x:.4,y:7.3,slot:'q008'},
      {key:'third',handle:'<svg>bad</svg>',x:.2,y:7.6,slot:'q008'}]});
    return {active:true,move,leave};
  }
  export function move(point) {window.lastPoint=point;}
  export function leave() {window.leaves=(window.leaves||0)+1;}
`;
const headers = {'access-control-allow-origin':'*'};

for (const width of [375,1440]) {
  const browser = await openBrowser(process.argv[2],process.argv[3]);
  try {
    const page = await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
    page.setDefaultTimeout(5000);
    const errors = [], unexpected = [], requests = [];
    let index = structuredClone(catalogue), activity = {cursor:'0',live:[],events:[]};
    let deskDown = false, timelineReads = 0, presenceLoads = 0, indexReads = 0;
    page.on('pageerror',e => errors.push(e.message));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.href === moduleURL) {
        presenceLoads++;
        return route.fulfill({contentType:'application/javascript',headers,body:fakePresence});
      }
      if (url.href.startsWith(desk+'?') && route.request().method()==='GET' && url.searchParams.get('project')==='grid-riddles') {
        if (url.searchParams.get('action')==='timeline') {
          timelineReads++;
          return route.fulfill({json:history,headers});
        }
        if (url.searchParams.get('action')==='activity') {
          requests.push(url.searchParams.get('since'));
          return route.fulfill({json:activity,headers,status:deskDown?503:200});
        }
      }
      if (url.href === site+'riddles/index.json') {indexReads++;return route.fulfill({json:index});}
      if (!url.href.startsWith(site)) unexpected.push(url.href);
      return publishedAsset(route);
    });
    await page.clock.install();
    await page.goto(site);
    const tick = async (ms=15000) => {
      await page.clock.fastForward(ms);
      // Let asynchronous routed fetches and their subsequent timers settle.
      await page.evaluate(()=>new Promise(done=>{const channel=new MessageChannel();channel.port1.onmessage=done;channel.port2.postMessage(0);}));
    };
    const slot = page.locator('#slot-list [data-plate="q008"]');
    const button = slot.getByRole('button',{name:/Against one wall/});
    await button.waitFor();
    assert.equal(await button.count(),1,'the named slot can be opened from the keyboard');
    await button.focus();
    await page.keyboard.press('Enter');
    assert.equal(await slot.getByRole('link',{name:'Claim this spot'}).getAttribute('href'),
      'https://loopfunder.com/help-build/grid-riddles?claim=q008');
    for (const {id,detail} of catalogue.slots) {
      const card = page.locator('#slot-list [data-plate="'+id+'"]');
      assert.match(await card.innerText(),new RegExp(detail.tier,'i'));
      assert.match(await card.innerText(),new RegExp('About '+detail.effort.minutes+' min'));
      assert.equal(await card.locator('.contribute').getAttribute('href'),'https://loopfunder.com/help-build/grid-riddles?claim='+id);
      assert.equal(await card.locator('img').getAttribute('src'),detail.preview);
      assert.match(await card.textContent(),new RegExp(detail.effort.model+' compute'));
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.equal(presenceLoads,0);
    await page.getByRole('button',{name:'Show visitors'}).click();
    await slot.getByRole('img',{name:'~ada at q008'}).waitFor();
    assert.equal(await slot.locator('.visitor-mark').count(),2);
    assert.match(await page.locator('#people-count').innerText(),/3 people here/);
    await button.focus();
    await tick(300);
    assert.equal(await page.evaluate(()=>window.lastPoint.slot),'q008');
    await page.getByRole('button',{name:'Hide visitors'}).click();
    assert.equal(await slot.locator('.visitor-mark').count(),0);
    assert.equal(await page.evaluate(()=>window.leaves),1);
    await page.emulateMedia({reducedMotion:'no-preference'});

    const marker = state => ({item_id:'q008',state,handle:'~ada',since:fixture.now});
    let seq = 0;
    async function state(next,events=[]) {
      seq++;
      activity = {cursor:String(seq),live:next?[marker(next)]:[],events:events.map(e=>({...e,seq,item_id:'q008',at:fixture.now,handle:'~ada'}))};
      await tick(15100);
      await page.waitForFunction(({state})=>document.querySelector('#slot-list [data-plate="q008"]')?.dataset.state===state,
        {state:next || (events[0]?.kind==='accepted'?'pending':'open')});
    }
    for (const next of ['claimed','submitted','checked','agreeing']) {
      await state(next);
      assert.match(await button.innerText(),next==='claimed'?/Claimed by ~ada/:/Being checked · ~ada/);
      assert.equal(await slot.locator('.contribute').isVisible(),false);
      assert.match(await page.locator('#activity-list').innerText(),/~ada/);
      if (next==='checked') {
        assert.equal(await slot.evaluate(n=>getComputedStyle(n).animationName),'check-outline');
        await page.emulateMedia({reducedMotion:'reduce'});
        assert.equal(await slot.evaluate(n=>getComputedStyle(n).animationName),'none');
        assert.equal(await slot.locator('.visitor-mark').count(),0);
      }
    }
    const news = await page.locator('#activity-news').innerText();
    const beforeHidden = [requests.length,indexReads];
    await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
    await tick(120000);
    assert.deepEqual([requests.length,indexReads],beforeHidden);
    await Promise.all([
      page.waitForResponse(r=>r.url().includes('action=activity')),
      page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));})
    ]);
    assert.equal(await page.locator('#activity-news').innerText(),news);
    await state(null,[{kind:'rejected'}]);
    assert.equal(await slot.locator('.contribute').isVisible(),true);
    await state('claimed');
    await state(null,[{kind:'released'}]);
    await state(null,[{kind:'accepted'}]);
    assert.equal(await page.locator('#riddle-list [data-plate="q008"]').count(),0);
    assert.ok(requests.includes('1'),'incremental poll uses the opaque cursor');

    const publishedPiece = {...index.riddles[0],id:'q008',title:'New worked plate',author:'~ada'};
    index = {...index,riddles:[...index.riddles,publishedPiece],slots:index.slots.filter(s=>s.id!=='q008')};
    // Serve a local published thumbnail for the simulated addition.
    await page.route(site+'thumbs/q008.svg',route=>route.fulfill({path:new URL('../thumbs/q001.svg',import.meta.url).pathname}));
    await tick(15100);
    const arrival = page.locator('#riddle-list [data-plate="q008"]');
    await arrival.waitFor();
    assert.match(await arrival.innerText(),/New worked plate[\s\S]+Placed by ~ada/);
    assert.equal(await arrival.evaluate(n=>getComputedStyle(n).animationName),'none');
    await arrival.locator('.card-link').click();
    await page.locator('#riddle-title').waitFor();
    const cell = page.locator('#answer-grid button').first();
    await cell.press('3');
    await tick(15100);
    assert.equal(await cell.textContent(),'3','polling preserves the painted answer');
    await page.locator('#book-link').click();
    await page.locator('#book').waitFor();

    activity = {cursor:String(++seq),live:[],events:[{seq,kind:'removed',item_id:'q008',at:fixture.now}]};
    await tick(15100);
    await arrival.waitFor({state:'detached'});
    index = catalogue;
    deskDown = true;
    await tick(15100);
    await button.waitFor();
    const readsBefore = requests.length, localBefore = indexReads;
    await tick(15100);
    assert.equal(requests.length,readsBefore,'desk backs off');
    assert.ok(indexReads>localBefore,'the local index keeps polling during backoff');
    index = {...catalogue,riddles:catalogue.riddles.slice(1)};
    await tick(15100);
    await page.locator('#riddle-list [data-plate="q001"]').waitFor({state:'detached'});

    const liveIds = await page.locator('#riddle-list li').evaluateAll(nodes=>nodes.map(n=>n.dataset.plate));
    const replay = page.locator('#replay-link');
    await replay.click();
    const scrub = page.locator('#replay-scrub');
    await page.waitForFunction(()=>!document.querySelector('#replay-scrub').disabled);
    assert.equal(await page.locator('#riddle-list li').count(),0);
    const max = Number(await scrub.getAttribute('max'));
    const seek = async step => scrub.evaluate((n,v)=>{n.value=v;n.dispatchEvent(new Event('input'));},step);
    for (let i=1;i<=max;i++) {
      await seek(i);
      const progress = await page.locator('#replay-progress').innerText();
      if (progress.startsWith('Earlier plate · Placed')) await page.locator('.historical').waitFor();
      if (progress.startsWith('Earlier plate · Removed')) assert.equal(await page.locator('.historical').count(),0);
    }
    assert.deepEqual(await page.locator('#riddle-list li').evaluateAll(ns=>ns.map(n=>n.dataset.plate)),liveIds);
    await seek(0);
    await page.locator('#replay-speed').selectOption('4');
    await page.locator('#replay-play').click();
    assert.equal(await page.locator('#replay-play').textContent(),'Pause');
    await page.locator('#replay-play').click();
    assert.equal(await page.locator('#replay-play').textContent(),'Play');
    await page.locator('#replay-speed').selectOption('16');
    await scrub.focus();
    await page.keyboard.press('ArrowRight');
    assert.ok(Number(await scrub.inputValue())>0);
    await page.locator('#back-live').click();
    assert.ok(!new URL(page.url()).searchParams.has('replay'));
    assert.deepEqual(await page.locator('#riddle-list li').evaluateAll(ns=>ns.map(n=>n.dataset.plate)),liveIds);
    await replay.click();
    assert.equal(timelineReads,1);
    deskDown = false;
    activity = {cursor:'direct',live:[marker('claimed')],events:[]};
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.goto(site+'?replay=1');
    await page.waitForFunction(()=>!document.querySelector('#replay-panel').hidden && !document.querySelector('#replay-scrub').disabled);
    await page.waitForFunction(()=>document.querySelector('#replay-play').textContent==='Pause');
    await page.clock.runFor(2200);
    assert.equal(await page.locator('#replay-scrub').inputValue(),String(max));
    assert.equal(await page.locator('#replay-play').textContent(),'Play again');
    assert.equal(await slot.getAttribute('data-state'),'claimed','a replay deep link ends with the live slot markers');
    await page.locator('#back-live').click();
    await page.route(moduleURL,route=>route.abort());
    await page.route(desk+'?action=timeline&project=grid-riddles',route=>route.abort());
    await page.goto(site+'?replay=1');
    await page.waitForFunction(()=>document.querySelector('#replay-source').textContent==='Using the published edition.');
    await page.locator('#back-live').click();
    await page.locator('#riddle-list .card-link').first().waitFor();
    assert.equal(await page.locator('.visitor-mark').count(),0);
    const copy = await page.locator('body').innerText();
    assert.doesNotMatch(copy,/!|\b(?:token|Sokoban|prize|money|model)\b/i);
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(errors,[]);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    console.log(width+'px passed: slot metadata, keyboard claim, presence, states, arrival, painting, withdrawal, fallback, replay and live return');
  } finally {await browser.close();}
}
