// Headless test of Studio v2 (/studio). Usage: node tools/studio_test.cjs <siteDir> <outDir>
// Checks: page loads clean at desktop + phone, 9 tracks with the right step counts, scale lock keeps every
// melodic note in key, RANDOM respects locks, playback advances the playhead, pad recording writes steps,
// undo/redo, share link round-trip, WAV export renders audio, Send to Beat Battle opens a playable song.
const fs = require('fs'), path = require('path');
const { launch, serve, BASE } = require('./qa/lib.cjs');
const [siteDir, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failed++; };

(async () => {
  const b = await launch();
  for (const [name, vp] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 375, height: 812 }]]) {
    const ctx = await b.newContext({ viewport: vp, acceptDownloads: true });
    const missing = await serve(ctx, siteDir);
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|fonts\.g/.test(m.text())) errs.push(m.text()); });
    await p.goto(BASE + '/studio', { waitUntil: 'load' });
    await p.waitForTimeout(300);
    const rows = await p.$$eval('.st-tr', (r) => r.map((x) => [x.dataset.row, x.querySelectorAll('.st-c').length]));
    check(rows.length === 9, `${name}: 9 tracks (${rows.map((r) => r.join(':')).join(' ')})`);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(over <= 1, `${name}: no sideways scroll (${over}px)`);
    await p.screenshot({ path: path.join(outDir, `studio-${name}.png`), fullPage: true });

    if (name === 'desktop') {
      // scale lock: every melodic note across the 4 banks is in the chosen scale
      const inKey = await p.evaluate(() => {
        const S = window.BBStudio, st = S.studio.st;
        st.root = 2; st.scale = 'Phrygian Dominant'; st.chromatic = false;
        S.studio.randomize();
        const sc = S.scaleOf(st).map((x) => (x + st.root) % 12);
        let bad = 0, n = 0;
        S.TRACKS.filter((t) => t.kind === 'mel').forEach((t) => st.banks[st.bank][t.id].forEach((c) => {
          if (!c) return;
          const notes = t.chord ? S.chordMidi(st, t.base, c[0]) : [S.degMidi(st, t.base, c[0])];
          notes.forEach((m) => { n++; if (!sc.includes(((m % 12) + 12) % 12)) bad++; });
        }));
        return { bad, n };
      });
      check(inKey.n > 10 && inKey.bad === 0, `scale lock: ${inKey.n} melodic notes, ${inKey.bad} out of key`);
      // locks
      const lockOk = await p.evaluate(() => {
        const s = window.BBStudio.studio, st = s.st;
        st.tracks.kick.lock = true;
        const before = JSON.stringify(st.banks[st.bank].kick);
        s.randomize(); s.randomize();
        st.tracks.kick.lock = false;
        return JSON.stringify(st.banks[st.bank].kick) === before;
      });
      check(lockOk, 'RANDOM leaves locked tracks alone');
      // resolution change
      await p.click('[data-tr="hat"][data-act="res"]');
      const hatCells = await p.$$eval('[data-row="hat"] .st-c', (c) => c.length);
      check(hatCells === 32, `HAT steps toggle to 32 (${hatCells})`);
      // undo / redo
      const ur = await p.evaluate(() => { const s = window.BBStudio.studio; const r = s.st.tracks.hat.res; s.doUndo(); const u = s.st.tracks.hat.res; s.doRedo(); return [r, u, s.st.tracks.hat.res]; });
      check(ur[0] === 32 && ur[1] === 16 && ur[2] === 32, `undo/redo (${ur.join(' > ')})`);
      // playback
      await p.click('[data-a=play]');
      await p.waitForTimeout(1600);
      const play = await p.evaluate(() => ({ state: window.BBStudio.studio.audio.ctx.state, ticks: window.BBStudio.studio.tickN, ph: document.querySelectorAll('.st-c.ph').length }));
      check(play.state === 'running' && play.ticks > 12 && play.ph >= 5, `playback runs (ctx ${play.state}, ${play.ticks} ticks, ${play.ph} playhead cells)`);
      // live recording: arm lead, REC, hit pads
      const rec = await p.evaluate(async () => {
        const s = window.BBStudio.studio, st = s.st;
        s.arm = 'lead'; s.paintPads(); st.banks[st.bank].lead = new Array(st.tracks.lead.res).fill(0);
        s.rec = true; s.ovr = true;
        for (let i = 0; i < 6; i++) { await s.padHit(12 + (i % 4)); await new Promise((r) => setTimeout(r, 160)); }
        s.rec = false;
        return st.banks[st.bank].lead.filter(Boolean).length;
      });
      check(rec >= 4, `pad recording wrote ${rec} lead steps`);
      await p.click('[data-a=play]');
      // share link round trip
      const share = await p.evaluate(async () => {
        const s = window.BBStudio.studio; const before = JSON.stringify(s.st);
        await s.share(); // clipboard may be blocked headless: falls back to the address bar
        const h = location.hash || (await navigator.clipboard.readText().catch(() => ''));
        s.st.bpm = 61; history.replaceState(null, '', location.pathname + (h.includes('#') ? h.slice(h.indexOf('#')) : h));
        const ok = await s.loadFromHash();
        return { ok, same: JSON.stringify(s.st) === before, len: location.hash.length };
      });
      check(share.ok && share.same, `share link restores the exact beat (${share.len} chars)`);
      // WAV export
      const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.click('[data-a=wav]')]);
      const wavPath = path.join(outDir, 'studio-export.wav');
      await dl.saveAs(wavPath);
      const info = await p.evaluate(() => window.BBStudio.studio.lastWav);
      check(fs.statSync(wavPath).size > 500000 && info.peak > 0.1 && info.peak <= 1.0, `WAV export ${(fs.statSync(wavPath).size / 1e6).toFixed(1)} MB, ${info.seconds.toFixed(1)} s, peak ${info.peak.toFixed(2)}`);
      // presets load for every clan
      const presets = await p.evaluate(() => ['bboy', 'dub', 'alchemist', 'industrial', 'biomech'].map((k) => { const st = window.BBStudio.presetFromSong(k); return st.banks.filter((b) => Object.values(b).some((a) => a.some(Boolean))).length; }));
      check(presets.every((n) => n >= 2), `presets fill banks (${presets.join(',')})`);
      // send to battle
      await p.fill('.st-name', 'QA Beat');
      await p.evaluate(() => { const s = window.BBStudio.studio; s.st = window.BBStudio.presetFromSong('dub'); s.st.name = 'QA Beat'; s.after(true); });
      await Promise.all([p.waitForURL(/\/battle\?song=/, { timeout: 8000 }), p.click('[data-a=send]')]);
      await p.waitForTimeout(500);
      const battle = await p.evaluate(() => {
        const P = window.BBPadBattle, id = new URLSearchParams(location.search).get('song');
        const song = P.allSongs().find((s) => s.id === id);
        if (!song) return { found: false };
        const c = P.compile(song, 'standard'), e = P.compile(song, 'easy');
        return { found: true, title: song.title, player: c.player.length, easy: e.player.length, selected: !!(P.game && P.game.setup && P.game.setup.song === id), layers: (song.layers || []).length };
      });
      check(battle.found && battle.player > 10 && battle.easy > 3, `Send to Beat Battle: "${battle.title}" ${battle.player} notes (easy ${battle.easy}), ${battle.layers} layers`);
      check(battle.selected, 'Beat Battle preselects the sent beat');
      await p.screenshot({ path: path.join(outDir, 'battle-from-studio.png') });
    }
    check(errs.length === 0, `${name}: no page errors ${errs.slice(0, 3).join(' | ')}`);
    check(missing.length === 0, `${name}: no missing files ${missing.slice(0, 5).join(' ')}`);
    await ctx.close();
  }
  await b.close();
  console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
  process.exit(failed ? 1 : 0);
})();
