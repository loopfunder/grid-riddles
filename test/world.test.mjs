import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as viewer from '../src/main.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/book-activity.json',import.meta.url)));
const local = id => ({id,title:id,author:'a-maker'});
const page = (live,events,cursor) => ({live,events,cursor:String(cursor)});
test('live snapshots replace markers, publication supplies the piece, removals suppress a stale index', () => {
  assert.ok(viewer.LiveBook,'a live book reconciles the published index with desk activity');
  const book = new viewer.LiveBook();
  book.publish({riddles:[local('q004')], slots:[]});
  for (const state of ['claimed','submitted','checked','agreeing']) {
    book.activity(page([{item_id:'q007',state,handle:'msanchezgrice'}],[],0));
    assert.equal(book.status('q007').state,state);
  }
  book.activity(fixture);
  assert.equal(book.status('q007').state,'pending');
  assert.deepEqual(book.pieces().map(p=>p.id),['q004']);
  book.publish({riddles:[local('q004'),local('q007')],slots:[]});
  assert.deepEqual(book.pieces().map(p=>p.id),['q004','q007']);
  assert.equal(book.placed('q007').handle,'msanchezgrice');
  book.activity(page([], [{...fixture.events.at(-1),seq:258,kind:'removed'}],258));
  book.activity(fixture);
  assert.deepEqual(book.pieces().map(p=>p.id),['q004']);
  for (const kind of ['released','rejected']) {
    book.activity(page([{item_id:'q008',state:'claimed',handle:'~ada'}],[],260));
    book.activity(page([], [{item_id:'q008',seq:261,kind}],261));
    assert.equal(book.status('q008'),undefined);
  }
});

test('an undated seed and a refill replay in order; a removed occupant never appears', () => {
  assert.ok(viewer.planReplay,'the book exposes replay frames');
  const pieces = [local('q001'),local('q004')];
  const row = (title,accepted_at,removed_at=null) => ({item_id:'q004',title,accepted_at,removed_at});
  const replay = viewer.planReplay(pieces,{items:[row('Now','2026-12-03'),row('Earlier','2026-12-01','2026-12-02')]});
  assert.equal(replay.length,2);
  assert.deepEqual(replay.frame(0).pieces,[]);
  assert.deepEqual(replay.frame(1).pieces,[pieces[0]]);
  assert.deepEqual(replay.frame(2).pieces,pieces);
  for (let i = 0; i <= replay.length; i++) {
    assert.equal(replay.frame(i).historical.length,0);
    assert.notEqual(replay.frame(i).last?.row.title,'Earlier');
    assert.equal(replay.frame(i).last?.remove,undefined);
  }
  assert.deepEqual(viewer.planReplay(pieces,null).frame(2).pieces,pieces);
});

test('an acceptance ahead of Pages never becomes a replay placement without published art', () => {
  const pieces = [local('q001')];
  const replay = viewer.planReplay(pieces,{items:[{item_id:'q008',title:'Unpublished',
    accepted_at:'2026-12-01',removed_at:null}]});
  assert.equal(replay.length,1);
  assert.deepEqual(replay.frame(1).pieces,pieces);
});

test('replay names the published plate even when the timeline supplies the original slot title', () => {
  const piece = {...local('q004'),title:'Sideways Abacus'};
  const replay = viewer.planReplay([piece],{items:[{item_id:'q004',title:'Side by side',
    accepted_at:fixture.events[2].at,removed_at:null}]});
  assert.equal(replay.frame(1).last.row.title,piece.title);
});

test('a withdrawal and replacement in one incremental read cannot reuse the previous occupant', () => {
  const book = new viewer.LiveBook();
  const old = {...local('q004'),author:'~pilot-builder'};
  book.publish({riddles:[old], slots:[]});
  book.activity(page([],fixture.events.slice(0,1),62));
  book.activity(page([],fixture.events.slice(1,3),112));
  assert.deepEqual(book.pieces(),[]);
  book.publish({riddles:[{...old,title:'Replacement',author:'~sol-seed-d'}],slots:[]});
  assert.equal(book.pieces()[0].title,'Replacement');
});

test('the existing Pages artifact contains the viewer modules, index, thumbnail paths and replay media directories', () => {
  const workflow = readFileSync(new URL('../.github/workflows/main.yml',import.meta.url),'utf8');
  assert.match(workflow,/cp -R index\.html src riddles .* _site\//);
  assert.match(workflow,/for extra in shots thumbs; do/);
  const html = readFileSync(new URL('../index.html',import.meta.url),'utf8');
  assert.match(html,/href="\?replay=1"/);
  for (const path of ['./src/main.js','./src/style.css','./src/desk-kit.css']) assert.ok(html.includes(path));
  for (const file of ['main.js','live-book.js','book-replay.js','book-presence.js']) {
    const script = readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
    assert.doesNotMatch(script,/['"](?:\.\.\/|\.?\/)?(?:desk\/items|tools\/|witnesses\/)/);
  }
});
