// Optional development tool. Sample the viewer's real range control at its
// playback cadence, including date labels, removals and undated seed plates.
import {execFileSync} from 'node:child_process';
import {copyFile,link,mkdir,mkdtemp,rm,stat,unlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {desk,openBrowser,publishedAsset,site} from './replay-browser.mjs';

if (process.argv.includes('--help')) {
  console.log('node tools/make-replay.mjs [playwright module] [Chromium executable] [output directory]\nCreates shots/replay.jpg and shots/replay.webm from the local published index. Requires ffmpeg.');
  process.exit(0);
}
const out = process.argv[4] || fileURLToPath(new URL('../shots/',import.meta.url));
await mkdir(out,{recursive:true});
const stage = await mkdtemp(join(out,'.replay-'));
let browser;
try {
  browser = await openBrowser(process.argv[2],process.argv[3]);
  const page = await browser.newPage({viewport:{width:1440,height:960},reducedMotion:'reduce'});
  await page.route('**/*',async route => {
    const url = new URL(route.request().url());
    // Only the two public read actions can leave the headless fixture origin.
    const action = url.searchParams.get('action');
    if (url.origin+url.pathname !== desk || !['activity','timeline'].includes(action)
        || url.searchParams.get('project') !== 'grid-riddles' || route.request().method() !== 'GET') return publishedAsset(route);
    try {
      const response = await fetch(desk+'?action='+action+'&project=grid-riddles',{credentials:'omit',signal:AbortSignal.timeout(4500)});
      if (!response.ok) throw Error('Timeline unavailable');
      await route.fulfill({json:await response.json(),headers:{'access-control-allow-origin':'*'}});
    } catch {await route.abort();}
  });
  await page.goto(site+'?replay=1');
  await page.waitForFunction(()=>document.querySelector('#replay-scrub')?.hasAttribute('max'));
  const scrub = page.locator('#replay-scrub');
  const steps = Number(await scrub.getAttribute('max'));
  const duration = Math.min(40,steps*.25);
  const frames = Math.min(steps,Math.ceil(duration*24));
  const manifest = [];
  for (let i=0;i<=frames;i++) {
    const position = Math.round(steps*i/Math.max(frames,1));
    await scrub.evaluate((range,n) => {range.value=n;range.dispatchEvent(new Event('input'));},position);
    await page.locator('.edition').evaluate(n=>n.scrollIntoView({block:'start'}));
    await page.evaluate(()=>Promise.all([...document.querySelectorAll('#riddle-list img')].map(img=>img.decode())));
    const name = 'frame-'+String(i).padStart(4,'0')+'.jpg';
    await page.screenshot({path:join(stage,name),type:'jpeg',quality:90});
    manifest.push("file '"+name+"'","duration "+(i===frames?1.6:duration/Math.max(1,frames)+(i===0?.4:0)));
    if (i===frames) {
      manifest.push("file '"+name+"'");
      await copyFile(join(stage,name),join(stage,'replay.jpg'));
    }
  }
  await writeFile(join(stage,'frames.txt'),manifest.join('\n')+'\n');
  execFileSync('ffmpeg',['-v','error','-f','concat','-i',join(stage,'frames.txt'),'-r','24',
    '-c:v','libvpx-vp9','-pix_fmt','yuv420p','-crf','34','-b:v','0',join(stage,'replay.webm')],{stdio:'inherit'});
  // Exclusive links protect an existing capture or another contributor's work.
  const video = join(out,'replay.webm'), stagedVideo = join(stage,'replay.webm');
  await link(stagedVideo,video);
  try {
    await link(join(stage,'replay.jpg'),join(out,'replay.jpg'));
  } catch (error) {
    if ((await stat(video)).ino === (await stat(stagedVideo)).ino) await unlink(video);
    throw error;
  }
  console.log('Rendered '+steps+' replay steps. '+(await page.locator('#replay-source').textContent() || 'Public timeline available.'));
} finally {
  await browser?.close();
  await rm(stage,{recursive:true,force:true});
}
