const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');

// Test-only entry, built in memory. Expose React's unmount without adding
// test controls to the shipped site or changing its files.
async function unmountBundle() {
  const root = path.resolve(__dirname, '../frontend');
  const {build} = await import(require('node:url').pathToFileURL(
    path.join(root, 'node_modules/vite/dist/node/index.js')).href);
  const result = await build({
    root, configFile:false, envFile:false, logLevel:'error',
    define:{'process.env.NODE_ENV':JSON.stringify('production')},
    plugins:[{name:'unmount-harness', transform(code, id) {
      if (!id.endsWith('/src/main.tsx')) return;
      return code.replace('createRoot(document', '(window.testRoot = createRoot(document')
        .replace(').render(', ')).render(');
    }}],
    build:{write:false, lib:{entry:path.join(root,'src/main.tsx'), formats:['es']}},
  });
  return [result].flat().flatMap(output => output.output).find(item => item.isEntry).code;
}

async function run() {
  const browser = await chromium.launch({channel:'chrome', headless:true,
    args:['--disable-background-networking', '--disable-sync']});
  try {
    const origin = 'http://127.0.0.1:' + process.argv[2];
    const page = await browser.newPage({viewport:{width:1360,height:900}});
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on('pageerror', e => { console.error(e.message); errors.push(e.message); });
    page.on('response', r => { if (!r.ok()) errors.push(r.url() + r.status()); });
    await page.route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort());
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', { value: {
        enumerateDevices: async () => [
          { kind:'audioinput', deviceId:'usb', label:'USB mic' },
          { kind:'videoinput', deviceId:'video', label:'Camera' }
        ],
        getUserMedia: async ({audio}) => {
          if (audio.deviceId?.exact !== 'usb') throw new Error('Wrong microphone');
          return {getTracks: () => [{stop(){}}]};
        }
      }});
      window.AudioContext = class {
        sampleRate = 16000;
        async close(){}
        async resume(){}
        createMediaStreamSource(){return {connect(){},disconnect(){}};}
        createScriptProcessor(){
          return {connect(){
            this.onaudioprocess({inputBuffer:{getChannelData:()=>new Float32Array(24001)}});
          },disconnect(){}};
        }
      };
    });
    const ws = page.waitForEvent('websocket').then(socket => socket.waitForEvent('framereceived'));
    await page.goto(origin);
    assert.match((await ws).payload, /snapshot/);
    await page.getByText('Connected').waitFor();
    const welcome = page.getByRole('heading', {name:'Turn speech into text', exact:true});
    await welcome.waitFor();
    const click = name => page.getByRole('button',{name,exact:true}).first().click();
    const publicFields = /"(?:provider|model|stt_provider|active_model|dependencies|has_\w+_api_key|sarvam_stt_model|openai_stt_model)"\s*:/i;
    for (const endpoint of ['status', 'config', 'health']) {
      assert.doesNotMatch(await (await page.request.get(origin + '/api/' + endpoint)).text(), publicFields);
    }
    await click('Dark mode');
    await page.reload();
    await page.getByRole('button', {name:'Dark mode', pressed:true}).waitFor();
    await page.getByText('Connected').waitFor();
    await click('Light mode');
    const fit = async () => {
      await page.waitForTimeout(600);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.ok(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth));
    };
    for (const width of [1360,390]) {
      await page.setViewportSize({width,height:900});
      await fit();
      await page.waitForTimeout(1100);
      await page.screenshot({path:path.join(os.tmpdir(), 'echo-check-'+width+'.png')});
    }
    const moving = selector => page.locator(selector).evaluate(async canvas => {
      const before = canvas.toDataURL();
      await new Promise(resolve => setTimeout(resolve, 300));
      return before !== canvas.toDataURL();
    });
    const orb = '.welcome-intro canvas';
    const snow = 'canvas.snowfall';
    const icon = page.getByRole('button', {name:'Start Recording'}).locator('svg');
    const transform = () => icon.evaluate(el => getComputedStyle(el).transform);
    assert.equal(await moving(orb), true);
    assert.equal(await moving(snow), true);
    await icon.hover();
    await page.waitForTimeout(450);
    assert.notEqual(await transform(), 'none');
    const pause = page.getByRole('button', {name:'Pause ambient motion'});
    await pause.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', {name:'Resume ambient motion'}).waitFor();
    assert.equal(await moving(orb), false);
    assert.equal(await moving(snow), false);
    await page.keyboard.press('Enter');
    await pause.waitFor();
    assert.equal(await moving(orb), true);
    assert.equal(await moving(snow), true);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await icon.hover();
    await page.waitForTimeout(150);
    assert.equal(await transform(), 'none');
    assert.equal(await moving(orb), false);
    assert.equal(await page.locator('.welcome').evaluate(el => el.getAnimations({subtree:true}).length), 0);
    assert.equal(await page.locator('.motion-control').isVisible(), false);
    assert.equal(await page.locator(snow).isVisible(), false);
    await click('Open navigation menu');
    await click('Overview');
    await page.getByRole('button', {name:'New recording'}).waitFor();
    assert.ok(await page.locator('main').evaluate(el => el === document.activeElement));
    await fit();
    assert.equal(await moving('.studio canvas'), false);
    await page.getByRole('button',{name:'New recording'}).focus();
    await page.keyboard.press('Enter');
    await welcome.waitFor();
    const title = page.getByRole('textbox', {name:'Session title'});
    const source = page.getByRole('combobox', {name:'Capture input source'});
    const languageSelect = page.getByRole('combobox', {name:'Transcription language'});
    const checkSource = async (value, label) => {
      assert.equal(await source.inputValue(), value);
      assert.equal(await source.locator('option:checked').textContent(), label);
      assert.equal(await page.locator('.source-select span').innerText(), label);
    };
    const focused = el => el === document.activeElement && el.matches(':focus-visible');
    assert.ok(await title.evaluate(focused));
    await page.keyboard.press('Tab');
    assert.ok(await languageSelect.evaluate(focused));
    await page.keyboard.press('Tab');
    assert.ok(await page.getByRole('button',{name:'Upload WAV'}).evaluate(focused));
    await page.keyboard.press('Tab');
    assert.ok(await source.evaluate(focused));
    await checkSource('', 'Default mic');
    await page.keyboard.press('ArrowDown');
    await checkSource('usb', 'USB mic');
    assert.equal(await source.locator('option').count(), 2);
    await fit();
    await click('Start Recording');
    await page.getByRole('button',{name:'Stop Session',exact:true}).waitFor();
    assert.ok(await source.isDisabled() && await languageSelect.isDisabled());
    await page.getByRole('heading', {name:'Live Meeting'}).waitFor();
    await page.getByRole('meter', {name:'Input audio level'}).waitFor();
    await page.screenshot({path:path.join(os.tmpdir(), 'echo-check-live.png'),fullPage:true});
    await click('Stop Session');
    assert.doesNotMatch(await (await page.request.get(origin + '/api/sessions')).text(), publicFields);
    await page.getByText('synthetic segment 3',{exact:true}).waitFor();
    await page.getByText(/Could not save history to disk/).waitFor();
    await page.getByText('Overlap stitching enabled').waitFor();
    await fit();
    const filter = page.getByRole('searchbox', {name:'Filter transcript', exact:true});
    await filter.focus();
    await page.keyboard.type('no-such-phrase');
    await page.getByRole('status').filter({hasText:'0 matching segments'}).waitFor();
    await page.locator('p').filter({hasText:'No matching segments.'}).waitFor();
    assert.equal(await page.getByText(/Listening for speech|Start a browser/).count(), 0);
    await filter.fill(' SEGMENT 2 ');
    await page.getByText('synthetic segment 2', {exact:true}).waitFor();
    assert.equal(await page.getByText('synthetic segment 3', {exact:true}).count(), 0);
    await filter.fill('');
    await page.getByText('synthetic segment 3', {exact:true}).waitFor();
    await page.getByText(/Caption times estimate/).waitFor();
    await page.getByText(/00:01.000.*00:01.500/).waitFor();
    assert.equal(await page.getByRole('button', {name:'Clear view'}).count(), 1);
    await click('Export');
    const download = page.waitForEvent('download', {timeout:15000});
    await page.getByRole('link', {name:/^txt$/i}).click();
    const file = await download;
    assert.equal(await file.failure(), null);
    assert.equal(require('node:fs').readFileSync(await file.path(), 'utf8').trim(),
      'synthetic segment 1 synthetic segment 2 synthetic segment 3');
    await click('Clear view');
    await page.getByText('synthetic segment 3',{exact:true}).waitFor({state:'hidden'});
    await welcome.waitFor();
    await page.setViewportSize({width:1360,height:900});
    await click('History');
    await page.getByText(/Could not save history to disk/).waitFor();
    const historySearch = page.getByRole('searchbox', {name:'Search sessions', exact:true});
    const transcript = page.getByText('synthetic segment 1 synthetic segment 2 synthetic segment 3');
    await transcript.waitFor();
    await page.locator('label[for="history-search"]').click();
    assert.ok(await historySearch.evaluate(el => document.activeElement === el));
    await historySearch.fill('missing-phrase');
    await page.getByRole('status').filter({hasText:'No matching sessions.'}).waitFor();
    await page.getByText(/Try another title or phrase/).waitFor();
    assert.equal(await page.getByText(/No saved transcription sessions|Record a meeting or upload/).count(), 0);
    assert.equal(await transcript.count(), 0);
    await historySearch.fill(' SEGMENT 2 ');
    await transcript.waitFor();
    await historySearch.fill('');
    await transcript.waitFor();
    await fit();
    page.once('dialog', dialog => dialog.accept());
    await click('Delete');
    await page.getByText('No saved transcription sessions yet.').waitFor();
    await page.getByText(/Record a meeting or upload/).waitFor();
    assert.equal(await page.getByText(/Try another title or phrase/).count(), 0);
    await click('Overview');
    const wav = Buffer.alloc(44 + 3200);
    wav.write('RIFF');
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(16000, 24);
    wav.writeUInt32LE(32000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(3200, 40);
    const picker = page.waitForEvent('filechooser');
    await click('Upload WAV');
    await (await picker).setFiles({ name:'test.wav', mimeType:'audio/wav', buffer:wav });
    await page.getByText('synthetic segment 4',{exact:true}).waitFor();
    await click('Settings');
    await page.getByLabel('Whisper Model Size').waitFor();
    assert.equal(await page.getByLabel('Speech Provider').count(), 0);
    await page.getByLabel('Language Code', {exact:false}).waitFor();
    assert.equal(await page.getByText(/Speech Provider|OpenAI Model|Sarvam Model|Runtime Diagnostics/i).count(), 0);
    assert.equal(await page.getByText(/Runtime Diagnostics|OpenAI|Sarvam|PyAudio|API key/i).count(), 0);
    await fit();
    const language = page.getByLabel('Language Code', { exact:false });
    await language.fill('hi');
    const stitching = page.getByRole('checkbox', {name:/Overlap Transcript Stitching/});
    await page.getByText(/This heuristic trims matching words/).waitFor();
    await stitching.uncheck();
    await page.waitForTimeout(5300);
    assert.equal(await language.inputValue(), 'hi');
    await click('Save Settings');
    await page.getByText('Settings saved for new transcripts.').waitFor();
    const saved = await page.request.get(origin + '/api/config');
    assert.equal((await saved.json()).stt_deduplicate_overlaps, false);
    await click('Transcribe');
    await page.getByText('synthetic segment 4',{exact:true}).waitFor();
    await page.getByText('Overlap stitching enabled').waitFor();
    assert.equal(await languageSelect.inputValue(), 'hi');
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => { throw new Error('Synthetic permission denial'); };
    });
    await click('Start Recording');
    await page.getByText(/Synthetic permission denial/).waitFor();
    await page.getByRole('button',{name:'Start Recording',exact:true}).waitFor();

    await click('About');
    await page.getByText(/external service may process and retain audio/).waitFor();
    await page.getByText(/saving is disabled or fails.*memory-only.*Export it before server shutdown/).waitFor();
    await page.getByText(/heuristic.*miss duplicates or remove intentional repeats/).waitFor();
    assert.equal(await page.getByText(/Transcripts stay on the server until deleted/).count(), 0);
    await fit();
    // Use a very short synthetic buffer so teardown has an unsent tail.
    await page.addInitScript(() => {
      window.addEventListener('DOMContentLoaded', () => {
      const track = {stop(){sessionStorage.setItem('stopped', 'yes');}};
      navigator.mediaDevices.getUserMedia = async () => ({getTracks: () => [track]});
      window.AudioContext = class {
        sampleRate = 44100;
        async close(){sessionStorage.setItem('closed','yes');}
        async resume(){}
        createMediaStreamSource(){return {connect(){},disconnect(){}};}
        createScriptProcessor(){
          return {connect(){this.onaudioprocess({inputBuffer:{getChannelData:()=>Float32Array.of(.5)}});},
            disconnect(){sessionStorage.setItem('disconnected','yes');}};
        }
      };
      });
    });
    for (const mode of ['reload','unmount']) {
      if (mode === 'unmount') {
        const js = await unmountBundle();
        await page.route('**/assets/*.js', route => route.fulfill({contentType:'text/javascript',body:js}));
      }
      await page.reload();
      await page.getByText('Connected').waitFor();
      await page.evaluate(() => sessionStorage.clear());
      await click('New transcript');
      await title.fill('Interrupted ' + mode);
      await click('Start Recording');
      await page.getByRole('button',{name:'Stop Session',exact:true}).waitFor();
      const sid = (await (await page.request.get(origin+'/api/status')).json()).active_session.id;
      if (mode === 'reload') {
        page.once('dialog', dialog => dialog.accept());
        await page.reload();
      } else {
        await page.evaluate(() => window.testRoot.unmount());
      }
      assert.deepEqual(await page.evaluate(() => ['stopped','closed','disconnected'].map(k=>sessionStorage.getItem(k))),
        ['yes','yes','yes']);
      await page.waitForFunction(async id => {
        const record = await (await fetch('/api/sessions/' + id)).json();
        return record.status === 'error' && record.error.includes('Incomplete');
      }, sid);
      if (mode === 'reload') {
        await click('History');
        await historySearch.fill('INTERRUPTED RELOAD');
        await page.getByRole('heading', {name:'Interrupted reload'}).waitFor();
        const alerts = page.locator('main p[role="alert"]');
        await alerts.filter({hasText:'Incomplete browser capture'}).waitFor();
        assert.equal(await alerts.filter({hasText:'Could not save history to disk'}).count(), 1);
        assert.equal(await alerts.filter({hasText:'Incomplete browser capture'}).count(), 1);
        assert.equal(await page.locator('main p p').count(), 0);
        assert.equal(await page.locator('p[role="alert"] + p[role="alert"]').count(), 1);
        await historySearch.fill('');
        const historyList = page.locator('main button[aria-pressed]');
        const uploaded = historyList.filter({hasText:'test.wav'});
        const interrupted = historyList.filter({hasText:'Interrupted reload'});
        await uploaded.press('Enter');
        await page.getByRole('heading', {name:'test.wav'}).waitFor();
        assert.equal(await uploaded.getAttribute('aria-pressed'), 'true');
        assert.equal(await interrupted.getAttribute('aria-pressed'), 'false');
        await interrupted.press('Space');
        await page.getByRole('heading', {name:'Interrupted reload'}).waitFor();
        assert.equal(await interrupted.getAttribute('aria-pressed'), 'true');
        assert.equal(await page.locator('main button[aria-pressed=true]').count(), 1);
      }
    }
    await page.goto('about:blank');
    await page.close();
    assert.deepEqual(errors, []);
    console.log('Browser assertions complete. Closing Chrome.');
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
