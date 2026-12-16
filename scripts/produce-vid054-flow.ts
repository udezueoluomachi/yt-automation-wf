import { existsSync, statSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const BRIDGE_URL = 'http://127.0.0.1:10086/command';
const SESSION = 'flow-production';

const SCENES = [
  {
    index: 1,
    target: 'VID-054-clip1',
    prompt: "stylized 3D CGI model, digital mannequin, Octane 3D anatomical render. Extreme macro anatomical cutaway of a stylized 3D digital mannequin translucent skull and brow bone; a precision milled titanium housing sits recessed directly in the glabella between the eye sockets, holding a miniature sapphire-lensed pulsed infrared laser rangefinder diode glowing deep crimson-cyan with micro-optic fibers threading into the cranial cavity. Volumetric clinical studio lighting, 8k CGI render, 9:16 vertical, zero real humans, no photo, no live action."
  },
  {
    index: 2,
    target: 'VID-054-clip2',
    prompt: "stylized 3D CGI model, digital mannequin, Octane 3D anatomical render. Dramatic over-the-shoulder profile of a sleek matte-grey 3D robotic digital mannequin standing on a rocky cliff overlooking a distant snow-capped mountain range; a razor-thin crimson infrared laser beam fires silently from its forehead lens across the valley as a crisp glowing cyan holographic HUD overlay floats in mid-air displaying exact distance 1,428.004 meters, elevation angle, and clean ballistic wireframe telemetry. Cinematic daytime CGI lighting, 9:16 vertical, zero real humans, no photo, no live action."
  },
  {
    index: 3,
    target: 'VID-054-clip3',
    prompt: "stylized 3D CGI model, digital mannequin, Octane 3D anatomical render. Extreme close-up of the stylized 3D digital mannequin forehead between its brow ridges; twin precision matte-ceramic micro-shutter plates glide smoothly inward over the recessed sapphire laser rangefinder lens, sealing completely flush into the seamless sculptural surface with a faint cyan status pulse fading out until zero seam remains. Octane 3D render, volumetric studio lighting, 9:16 vertical, zero real humans, no photo, no live action."
  }
];

const FLOW_OUT_DIR = join(homedir(), 'flow-mcp-out', 'VID-054');
const CLIPS_DIR = join(process.cwd(), 'public', 'clips');

mkdirSync(FLOW_OUT_DIR, { recursive: true });
mkdirSync(CLIPS_DIR, { recursive: true });

async function bridgeCall(action: string, args: Record<string, any> = {}): Promise<any> {
  const res = await fetch(BRIDGE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, args, session: SESSION })
  });
  const data = await res.json();
  if (!data.ok) {
    throw new Error(`Kimi Bridge Error (${action}): ${JSON.stringify(data.error)}`);
  }
  return data.data;
}

async function evalInPage(code: string): Promise<any> {
  const res = await bridgeCall('evaluate', { code });
  return res.value;
}

async function startSceneGeneration(scene: typeof SCENES[0]): Promise<void> {
  console.log(`\n==================================================`);
  console.log(`[FLOW] Starting Scene ${scene.index}: ${scene.target}`);
  console.log(`[FLOW] Prompt: ${scene.prompt.slice(0, 90)}...`);
  console.log(`==================================================`);

  const alreadyRendering = await evalInPage(`(() => {
    const topTile = document.querySelectorAll('flow-grid-tile-container')[0];
    if (!topTile) return false;
    const label = (topTile.getAttribute('aria-label') || '').toLowerCase();
    const text = (topTile.innerText || '').toLowerCase();
    if (text.includes('failed') || text.includes('unusual activity')) return false;
    if (${scene.index} === 1 && (text.includes('rebreather mask') || label.includes('collarbone') || label.includes('clavicle'))) return true;
    if (${scene.index} === 2 && (text.includes('orange embers') || label.includes('smoke') || label.includes('vacuum-seals'))) return true;
    if (${scene.index} === 3 && (text.includes('soda-lime') || label.includes('scrubber') || label.includes('oxygen bubbles'))) return true;
    return text.includes(${JSON.stringify(scene.prompt.slice(0, 40).toLowerCase())});
  })()`);

  if (alreadyRendering) {
    console.log(`[FLOW] Scene ${scene.index} is already active/rendering in top tile.`);
    return;
  }

  await bridgeCall('send_keys', { keys: 'Escape' });
  await new Promise(r => setTimeout(r, 400));

  console.log(`[FLOW] Clicking ProseMirror...`);
  await bridgeCall('click', { selector: '.ProseMirror' });
  await new Promise(r => setTimeout(r, 500));

  console.log(`[FLOW] Filling prompt...`);
  await bridgeCall('fill', { selector: '.ProseMirror', value: scene.prompt });
  await new Promise(r => setTimeout(r, 800));

  console.log(`[FLOW] Checking credit status & Start generation button...`);
  const btnState = await evalInPage(`(() => {
    const warn = document.querySelector('button[aria-label="Insufficient credits warning"]');
    if (warn) return { insufficient: true };
    const btn = document.querySelector('button[aria-label="Start generation"]');
    return {
      insufficient: false,
      found: Boolean(btn),
      disabled: btn ? btn.hasAttribute('disabled') : true
    };
  })()`);

  if (btnState?.insufficient) {
    throw new Error('Google Flow reports Insufficient credits warning — cannot start generation.');
  }

  await new Promise(r => setTimeout(r, 500));

  console.log(`[FLOW] Dispatching click on Start generation...`);
  try {
    await bridgeCall('mouse_click', { selector: 'button[aria-label="Start generation"]' });
  } catch (err: any) {
    console.log(`[FLOW] Start click note: ${err.message} — falling back to DOM click...`);
    await evalInPage(`(() => {
      const btn = document.querySelector('button[aria-label="Start generation"]');
      if (btn) btn.click();
    })()`);
  }

  await new Promise(r => setTimeout(r, 2000));
}

async function waitForSceneCompletion(scene: typeof SCENES[0]): Promise<void> {
  console.log(`[FLOW] Waiting for ${scene.target} to complete rendering...`);
  let hasSeenProgress = false;
  let samePercentCount = 0;
  let lastPercent = '';

  for (let wait = 0; wait < 240; wait++) {
    await new Promise(r => setTimeout(r, 2000));

    const status = await evalInPage(`(() => {
      const topTile = document.querySelectorAll('flow-grid-tile-container')[0];
      if (!topTile) return { percent: null, finished: false, text: '', isPending: true, hasMore: false };
      const text = topTile.innerText || '';
      const m = text.match(/(\\d+)%/);
      const isPending = Boolean(topTile.querySelector('flow-pending-tile'));
      const hasMore = Boolean(topTile.querySelector('button[aria-label="More options"], button[aria-label*="options"]'));
      return {
        percent: m ? m[1] + '%' : null,
        hasPercent: Boolean(m),
        isPending,
        hasMore,
        text: text.slice(0, 120).replace(/\\s+/g, ' ')
      };
    })()`);

    if (status.percent) {
      hasSeenProgress = true;
      if (status.percent === lastPercent) {
        samePercentCount++;
      } else {
        samePercentCount = 0;
        lastPercent = status.percent;
      }
      process.stdout.write(`\r[FLOW] Progress: ${status.percent} (${status.text.slice(0, 45)}...)   `);
    }

    if (status.text.includes('Failed') || status.text.includes('unusual activity')) {
      throw new Error(`Google Flow generation failed: ${status.text}`);
    }

    // If stuck at any percent for more than 25 checks (~50s), reload tab to sync state
    if (samePercentCount >= 25) {
      console.log(`\n[FLOW] Progress unchanged at ${lastPercent} for 50s, reloading tab to sync state...`);
      await bridgeCall('reload');
      await new Promise(r => setTimeout(r, 6000));
      samePercentCount = 0;
      continue;
    }

    // If no longer pending and hasMore options is available
    if (!status.isPending && status.hasMore) {
      console.log(`\n[FLOW] ${scene.target} finished rendering!`);
      return;
    }
  }

  throw new Error(`Timed out waiting for ${scene.target} to complete.`);
}

async function downloadTopClip(targetName: string): Promise<string> {
  console.log(`[FLOW] Triggering direct in-page download for ${targetName}...`);

  // Start network capture
  await bridgeCall('network', { cmd: 'start' });

  // Check if we are on editor page or project root
  const curUrl = await evalInPage('location.href');
  if (curUrl && curUrl.includes('/edit/')) {
    console.log(`[FLOW] Downloading from editor view...`);
    await evalInPage(`(() => {
      const btn = document.querySelector('button[aria-label="Download media"]');
      if (btn) btn.click();
    })()`);
    await new Promise(r => setTimeout(r, 1500));
    await evalInPage(`(() => {
      const items = Array.from(document.querySelectorAll('.mat-mdc-menu-item, [role="menuitem"]'));
      const orig = items.find(e => /720p|original/i.test(e.innerText)) || items[0];
      if (orig) orig.click();
    })()`);
  } else {
    // Top tile More options on grid
    await evalInPage(`(() => {
      const topTile = document.querySelectorAll('flow-grid-tile-container')[0];
      if (topTile) {
        topTile.scrollIntoView({ behavior: 'instant', block: 'center' });
        topTile.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        topTile.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        const moreBtn = topTile.querySelector('button[aria-label="More options"], button[aria-label*="options"]');
        if (moreBtn) moreBtn.click();
      }
    })()`);

    await new Promise(r => setTimeout(r, 1500));

    // Click Download menu item
    await evalInPage(`(() => {
      const items = [...document.querySelectorAll('[role="menuitem"], .mat-mdc-menu-item')];
      const dl = items.find(e => /download/i.test(e.innerText));
      if (dl) {
        dl.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
        dl.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        dl.click();
      }
    })()`);

    await new Promise(r => setTimeout(r, 2000));

    // Click 720p / Original size submenu item
    await evalInPage(`(() => {
      const items = [...document.querySelectorAll('[role="menuitem"], .mat-mdc-menu-item')];
      const orig = items.find(e => /720p|original/i.test(e.innerText));
      if (orig) orig.click();
    })()`);
  }

  // Wait for flow-content video URL in network requests
  console.log(`[FLOW] Capturing signed video URL from network...`);
  let videoUrl = '';
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 1000));
    const list = await bridgeCall('network', { cmd: 'list' });
    const req = list.requests?.find((r: any) => r.url.includes('flow-content.google/video') || (r.url.includes('googleusercontent.com') && r.url.includes('video')));
    if (req) {
      videoUrl = req.url;
      console.log(`[FLOW] Found video URL: ${videoUrl.slice(0, 80)}...`);
      break;
    }
  }

  if (!videoUrl) {
    throw new Error(`Failed to capture video URL for ${targetName}`);
  }

  // Fetch in-page and convert to base64 (with retry)
  console.log(`[FLOW] Fetching video in-page and transferring buffer...`);
  let b64DataUri: any = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      b64DataUri = await evalInPage(`(async () => {
        const res = await fetch(${JSON.stringify(videoUrl)});
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const blob = await res.blob();
        return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      })()`);
      if (b64DataUri && typeof b64DataUri === 'string') break;
    } catch (err: any) {
      console.warn(`[FLOW] Fetch attempt ${attempt}/3 failed: ${err.message}`);
      await new Promise(r => setTimeout(r, 2000));
    }
  }

  if (!b64DataUri || typeof b64DataUri !== 'string') {
    throw new Error(`Failed to fetch video data in-page for ${targetName}`);
  }

  const base64Data = b64DataUri.replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(base64Data, 'base64');
  const tempPath = join(FLOW_OUT_DIR, `${targetName}_raw.mp4`);
  writeFileSync(tempPath, buffer);
  console.log(`[FLOW] Successfully downloaded ${targetName}: ${buffer.length} bytes`);
  return tempPath;
}

async function main() {
  console.log('[FLOW] Connecting to Flow tab via Kimi WebBridge...');
  
  const browserTabs = await bridgeCall('list_browser_tabs');
  let flowTab = browserTabs.tabs?.slice().reverse().find((t: any) => t.url.includes('flow.google.com'));
  if (!flowTab) {
    console.log('[FLOW] Google Flow tab not open, navigating or launching...');
    await fetch('http://127.0.0.1:10086/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'navigate',
        args: { url: 'https://flow.google.com/project/842eb026-49ee-4e4a-9d29-2d7fb44628b0' },
        session: SESSION
      })
    });
  }

  const updatedTabs = await bridgeCall('list_browser_tabs');
  flowTab = updatedTabs.tabs?.slice().reverse().find((t: any) => t.url.includes('flow.google.com'));
  if (!flowTab) {
    throw new Error('Google Flow tab not found in active browser!');
  }

  await bridgeCall('attach_tab', { tabId: flowTab.tabId });
  await bridgeCall('activate_tab', { tabId: flowTab.tabId });
  console.log(`[FLOW] Attached & activated tab: ${flowTab.tabId} (${flowTab.title})`);

  // Dismiss any changelog modal / dialog if present
  await evalInPage(`(() => {
    const btn = document.querySelector(".mat-mdc-dialog-container button.flow-button-primary");
    if (btn) {
      btn.click();
    }
  })()`);
  await new Promise(r => setTimeout(r, 1000));

  // Ensure on project root
  const curUrl = await evalInPage('location.href');
  if (curUrl && curUrl.includes('/edit/')) {
    console.log('[FLOW] Currently in editor view, returning to project root...');
    await bridgeCall('navigate', { url: 'https://flow.google.com/project/842eb026-49ee-4e4a-9d29-2d7fb44628b0' });
    await new Promise(r => setTimeout(r, 3500));
  }

  // Wait for .ProseMirror to be mounted
  console.log('[FLOW] Waiting for ProseMirror to be available...');
  for (let i = 0; i < 30; i++) {
    const hasPM = await evalInPage('Boolean(document.querySelector(".ProseMirror"))');
    if (hasPM) break;
    await new Promise(r => setTimeout(r, 1000));
  }

  const resumeDownloadArg = process.argv.find((a) => a.startsWith('--resume-download='));
  const resumeDownloadIndex = resumeDownloadArg ? Number(resumeDownloadArg.split('=')[1]) : 0;

  for (const scene of SCENES) {
    const finalClipPath = join(CLIPS_DIR, `${scene.target}.mp4`);
    if (existsSync(finalClipPath) && statSync(finalClipPath).size > 1000000) {
      console.log(`[FLOW] ${scene.target}.mp4 already exists (${statSync(finalClipPath).size} bytes), skipping.`);
      continue;
    }

    if (resumeDownloadIndex === scene.index) {
      console.log(`[FLOW] Resuming directly at download for already-rendered Scene ${scene.index}: ${scene.target}`);
    } else {
      // Start generation
      await startSceneGeneration(scene);

      // Wait for render to finish
      await waitForSceneCompletion(scene);
    }

    // Download clip via network capture & in-page buffer
    const downloadedPath = await downloadTopClip(scene.target);
    console.log(`[FLOW] Downloaded to: ${downloadedPath} (${statSync(downloadedPath).size} bytes)`);

    const flowOutPath = join(FLOW_OUT_DIR, `scene-0${scene.index}.mp4`);
    copyFileSync(downloadedPath, flowOutPath);
    copyFileSync(downloadedPath, finalClipPath);
    copyFileSync(downloadedPath, join(CLIPS_DIR, `clip${scene.index}.mp4`));

    console.log(`[FLOW] Staged to ${finalClipPath} and clip${scene.index}.mp4`);
    console.log(`[FLOW] Pausing 6 seconds before next scene...`);
    await new Promise(r => setTimeout(r, 6000));
  }

  console.log('\n[FLOW] All scenes generated, downloaded, and staged successfully!');
}

main().catch(err => {
  console.error('[FLOW] Fatal error:', err);
  process.exit(1);
});
