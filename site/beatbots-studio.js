/*
 * BeatBots Studio (v2): a scale-locked step sequencer + 4x4 performance pads on the
 * Beat Battle sound engine (BBPadBattle.PBAudio) and the clan sample kits.
 *
 *   BBStudio.mount(document.getElementById('studio-root'), { clans: CLAN_ASSETS, kitBase: 'kits/' })
 *
 * - 9 tracks (FX, LEAD, PAD, CHORDS, BASS, PERC, HAT, SNARE, KICK), each with its own step
 *   count (4 / 8 / 16 / 32 per bar), ON (mute), lock and a dice button.
 * - Key: root + 33 scales or chromatic. Melodic cells store scale degrees, so changing the key
 *   re-voices the whole beat and nothing can play out of key.
 * - Smart RANDOM fills every unlocked track in key.
 * - Pads: play drums or the armed melodic track live; REC writes into the loop (QUANT snaps,
 *   OVR overdubs, otherwise the take replaces), CLICK = metronome.
 * - FX: beat-synced delay (1/16..1/2), feedback, mix; reverb decay + mix; drum bus compressor.
 * - MIX: per-track volume, mute and instrument. Banks A-D + CHAIN, undo/redo, presets, autosave,
 *   share link, WAV export, and SEND TO BEAT BATTLE (turns the beat into a playable battle track).
 */
(function () {
  'use strict';
  const PB = window.BBPadBattle;
  if (!PB) { console.error('BeatBots Studio needs beatbots-padbattle.js'); return; }

  // ---------------------------------------------------------------------------------- theory
  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const SCALES = {
    Diatonic: { Major: [0, 2, 4, 5, 7, 9, 11], Dorian: [0, 2, 3, 5, 7, 9, 10], Phrygian: [0, 1, 3, 5, 7, 8, 10], Lydian: [0, 2, 4, 6, 7, 9, 11], Mixolydian: [0, 2, 4, 5, 7, 9, 10], Minor: [0, 2, 3, 5, 7, 8, 10], Locrian: [0, 1, 3, 5, 6, 8, 10] },
    'Minor & major': { 'Harmonic Minor': [0, 2, 3, 5, 7, 8, 11], 'Melodic Minor': [0, 2, 3, 5, 7, 9, 11], 'Harmonic Major': [0, 2, 4, 5, 7, 8, 11] },
    Pentatonic: { 'Pentatonic Major': [0, 2, 4, 7, 9], 'Pentatonic Minor': [0, 3, 5, 7, 10], Egyptian: [0, 2, 5, 7, 10], Hirajoshi: [0, 2, 3, 7, 8], 'In-Sen': [0, 1, 5, 7, 10], Iwato: [0, 1, 5, 6, 10], Yo: [0, 2, 5, 7, 9], Balinese: [0, 1, 3, 7, 8] },
    Blues: { Blues: [0, 3, 5, 6, 7, 10], 'Blues Major': [0, 2, 3, 4, 7, 9] },
    Exotic: { 'Phrygian Dominant': [0, 1, 4, 5, 7, 8, 10], 'Hungarian Minor': [0, 2, 3, 6, 7, 8, 11], 'Hungarian Major': [0, 3, 4, 6, 7, 9, 10], 'Double Harmonic': [0, 1, 4, 5, 7, 8, 11], 'Neapolitan Minor': [0, 1, 3, 5, 7, 8, 11], 'Neapolitan Major': [0, 1, 3, 5, 7, 9, 11], 'Ukrainian Dorian': [0, 2, 3, 6, 7, 9, 10], Persian: [0, 1, 4, 5, 6, 8, 11], Oriental: [0, 1, 4, 5, 6, 9, 10] },
    Jazz: { 'Lydian Dominant': [0, 2, 4, 6, 7, 9, 10], 'Lydian Augmented': [0, 2, 4, 6, 8, 9, 11], Altered: [0, 1, 3, 4, 6, 8, 10] },
    Symmetric: { 'Whole Tone': [0, 2, 4, 6, 8, 10], Augmented: [0, 3, 4, 7, 8, 11], Prometheus: [0, 2, 4, 6, 9, 10], 'Diminished (W-H)': [0, 2, 3, 5, 6, 8, 9, 11], 'Diminished (H-W)': [0, 1, 3, 4, 6, 7, 9, 10], Chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  };
  const SCALE_LIST = {};
  Object.values(SCALES).forEach((g) => Object.assign(SCALE_LIST, g));
  const CAT_COLORS = { Diatonic: '#3CFFB4', 'Minor & major': '#FFB020', Pentatonic: '#00E5FF', Blues: '#2F7BFF', Exotic: '#FF2BD6', Jazz: '#FF5FA2', Symmetric: '#A9B6DA' };

  // ---------------------------------------------------------------------------------- tracks
  // kind: drum (cell = velocity) | var (cell = [variant, vel]) | mel (cell = [degree, vel, len])
  const TRACKS = [
    { id: 'fx', label: 'FX', kind: 'var', res: 16, ress: [8, 16, 32] },
    { id: 'lead', label: 'LEAD', kind: 'mel', res: 16, ress: [8, 16, 32], base: 60 },
    { id: 'pad', label: 'PAD', kind: 'mel', res: 4, ress: [4, 8, 16], base: 48, chord: true },
    { id: 'chords', label: 'CHORDS', kind: 'mel', res: 8, ress: [4, 8, 16], base: 48, chord: true },
    { id: 'bass', label: 'BASS', kind: 'mel', res: 16, ress: [8, 16, 32], base: 24 },
    { id: 'perc', label: 'PERC', kind: 'var', res: 16, ress: [8, 16, 32] },
    { id: 'hat', label: 'HAT', kind: 'drum', res: 16, ress: [8, 16, 32] },
    { id: 'snare', label: 'SNARE', kind: 'drum', res: 16, ress: [8, 16, 32] },
    { id: 'kick', label: 'KICK', kind: 'drum', res: 16, ress: [8, 16, 32] },
  ];
  const TR = Object.fromEntries(TRACKS.map((t) => [t.id, t]));
  const DRUM_IDS = ['kick', 'snare', 'hat', 'perc', 'fx'];
  const MEL_IDS = ['bass', 'chords', 'pad', 'lead'];
  const TICKS = 32; // 32nds per bar
  const KEYS = ['1', '2', '3', '4', 'q', 'w', 'e', 'r', 'a', 's', 'd', 'f', 'z', 'x', 'c', 'v'];

  // the clan's own sounds come from its Beat Battle track; melodic tracks pick an instrument
  const CLAN_SONG = Object.fromEntries(PB.SONGS.map((s) => [s.clan, s]));
  const INSTRUMENTS = {
    bass: { kit: 'Clan bass', '808': '808', mg1moog: 'Moog bass', snapbass: 'Snap bass (JX)', rounder: 'Round bass (JX)', wobble: 'Wobble saw', fatbass: 'Fat bass (Tetra)', face: 'Destroyed (Tetra)', ebass: 'Finger bass', dubbass: 'Dub bass', below: 'Deep mono', ignitor: 'Grit bass', reese: 'Reese', sub: 'Sub sine' },
    chords: { kit: 'Clan keys', ep: 'E-piano', dcopiano: 'DCO piano (JX)', brassy: 'Brassy (JX)', rave: 'Rave stab (JX)', moon: 'Moon piano', lofi: 'Lo-fi piano', organ: 'Skank organ', piano: 'Upright piano', vibes: 'Vibes', obvibes: 'Synth vibes', stabs: 'Brass stabs', power: 'Power chords' },
    pad: { kit: 'Clan pad', bigjx: 'Big JX', warmth: 'Warmth', glow: 'Morning glow', darkpad: 'Dark future', waste: 'Wasteland', fissures: 'Fissures', pad: 'Synth pad' },
    lead: { kit: 'Clan lead', sawpluck: 'Saw pluck', rave: 'Rave stab (JX)', brassy: 'Brassy (JX)', formant: 'Formant lead', rocklead: 'Unison lead', supersaw: 'Super saw', horns: 'Horn section', stabs: 'Brass stabs', pluck: 'Pluck synth', siren: 'Dub siren', vibes: 'Vibes' },
  };
  const INST_SPECS = {
    '808': { b: 'bboy/bass_808.wav', root: 31, g: 0.66 },
    ebass: { m: 'obx_ebass', mono: true, g: 0.8, rel: 0.08 },
    mg1moog: { m: 'pds_mg1moog', mono: true, g: 0.8, rel: 0.08 },
    snapbass: { m: 'pds_snapbass', mono: true, g: 0.7, rel: 0.08 },
    rounder: { m: 'pds_rounder', mono: true, g: 0.75, rel: 0.1 },
    wobble: { m: 'pds_wobble', mono: true, g: 0.7, rel: 0.1 },
    fatbass: { m: 'pds_fatbass', mono: true, g: 0.62, rel: 0.06 },
    face: { m: 'pds_face', mono: true, g: 0.55, rel: 0.06 },
    dcopiano: { m: 'pds_dcopiano', g: 0.38, rev: 0.22, rel: 0.35 },
    brassy: { m: 'pds_brassy', g: 0.42, rev: 0.2, rel: 0.12 },
    rave: { m: 'pds_rave', g: 0.4, rev: 0.15, dly: 0.2, rel: 0.1 },
    bigjx: { m: 'pds_bigjx', g: 0.5, rev: 0.3, rel: 0.8 },
    dubbass: { m: 'obx_dubbass', mono: true, g: 1.0, rel: 0.08 },
    below: { m: 'obx_below', mono: true, g: 0.62, rel: 0.1 },
    ignitor: { m: 'obx_ignitor', mono: true, g: 0.62, rel: 0.06 },
    ep: { m: 'obx_ep', g: 0.36, rev: 0.2, rel: 0.35 },
    moon: { m: 'obx_moon', g: 0.4, rev: 0.28, rel: 0.45 },
    lofi: { m: 'obx_lofi', g: 0.34, rev: 0.2, rel: 0.3 },
    organ: { m: 'obx_organ', g: 0.34, rev: 0.22, rel: 0.08 },
    obvibes: { m: 'obx_obvibes', g: 0.42, rev: 0.3, rel: 0.5 },
    stabs: { m: 'obx_stabs', g: 0.5, rev: 0.18, rel: 0.1 },
    horns: { m: 'obx_horns', g: 0.55, rev: 0.25, rel: 0.12 },
    warmth: { m: 'obx_warmth', g: 0.6, rev: 0.3, rel: 0.9 },
    glow: { m: 'obx_glow', g: 0.5, rev: 0.3, rel: 0.9 },
    darkpad: { m: 'obx_darkpad', g: 0.45, rev: 0.3, rel: 0.9 },
    waste: { m: 'obx_waste', g: 0.55, rev: 0.3, rel: 0.9 },
    fissures: { m: 'obx_fissures', g: 0.6, rev: 0.3, rel: 0.9 },
    sawpluck: { m: 'obx_sawpluck', g: 0.36, dly: 0.25, rev: 0.12, rel: 0.12 },
    formant: { m: 'obx_formant', g: 0.36, dly: 0.2, rev: 0.15, rel: 0.15 },
    rocklead: { m: 'obx_rocklead', g: 0.36, rev: 0.15, rel: 0.12 },
    supersaw: { m: 'obx_supersaw', g: 0.3, rev: 0.2, rel: 0.15 },
    reese: { syn: 'reese', g: 0.42, wobble: 0, cutoff: 520, drive: 3 },
    sub: { syn: 'sub', g: 0.62 },
    piano: { m: 'piano', g: 0.24, rev: 0.22, rel: 0.3 },
    vibes: { m: 'vibes', g: 0.26, rev: 0.3, rel: 0.5 },
    power: { syn: 'power', g: 0.2, rev: 0.12 },
    pad: { syn: 'pad', g: 0.46, rev: 0.35, attack: 0.3, rel: 0.8 },
    pluck: { syn: 'pluck', g: 0.42, dly: 0.28, rev: 0.12 },
    horn: { m: 'horn', g: 0.4, rev: 0.2, rel: 0.12 },
    siren: { syn: 'siren', g: 0.22, dly: 0.5, rev: 0.25 },
  };
  const LEAD_DEFAULT = { bboy: 'stabs', dub: 'siren', alchemist: 'horns', industrial: 'rocklead', biomech: 'formant' };
  const PAD_DEFAULT = { bboy: 'warmth', dub: 'darkpad', alchemist: 'glow', industrial: 'waste', biomech: 'fissures' };
  const CLAN_KEY = { bboy: [9, 'Minor'], dub: [7, 'Minor'], alchemist: [5, 'Major'], industrial: [2, 'Phrygian'], biomech: [2, 'Dorian'] };
  const CLAN_SHORT = { bboy: 'B-BOYS', dub: 'DUB OPS', alchemist: 'ALCHEMISTS', industrial: 'MECHA', biomech: 'BIOMECHS' };

  function kitSounds(clan) {
    const sg = CLAN_SONG[clan] || PB.SONGS[0];
    const I = sg.inst, P = sg.pads;
    const fx = [I[P.crash.inst], I[P.stab.inst], { s: 'pads/timpani.wav', g: 0.6, rev: 0.25 }];
    const fxNotes = [P.crash.note, P.stab.note, null];
    return {
      song: sg,
      kick: I.kick, snare: I.snare, hat: I.hat,
      perc: [I[P.clap.inst], I[P.shk.inst], I[P.ohat.inst]],
      percLabels: [P.clap.label, P.shk.label, P.ohat.label],
      fx, fxNotes, fxLabels: [P.crash.label, P.stab.label, 'TIMPANI'],
      bass: I.bass, keys: I[P.c1.inst],
    };
  }

  // ---------------------------------------------------------------------------------- state
  const blankCells = (res) => new Array(res).fill(0);
  function blankBank() { return Object.fromEntries(TRACKS.map((t) => [t.id, blankCells(t.res)])); }
  function defaultState(clan) {
    const [root, scale] = CLAN_KEY[clan] || [9, 'Minor'];
    const sg = CLAN_SONG[clan] || PB.SONGS[0];
    return {
      v: 2, kit: clan, bpm: sg.bpmLabel ? sg.bpm * 2 > 160 ? sg.bpm : sg.bpm : sg.bpm, swing: sg.swing || 0, root, scale, chromatic: false,
      bank: 0, chain: false,
      tracks: Object.fromEntries(TRACKS.map((t) => [t.id, { on: true, lock: false, vol: 0.85, res: t.res }])),
      inst: { bass: 'kit', chords: 'kit', pad: 'kit', lead: 'kit' },
      fx: { div: 0.75, fb: 0.35, dly: 0.22, rev: 2.2, revMix: 0.3, comp: 0.35 },
      banks: [blankBank(), blankBank(), blankBank(), blankBank()],
      name: 'My Beat',
    };
  }
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };
  function resample(arr, res) {
    if (arr.length === res) return arr.slice();
    const out = blankCells(res);
    arr.forEach((c, i) => { if (!c) return; const j = Math.floor((i * res) / arr.length); if (!out[j]) out[j] = c; });
    return out;
  }
  function validState(st) {
    if (!st || st.v !== 2 || !Array.isArray(st.banks) || st.banks.length !== 4) return null;
    if (!SCALE_LIST[st.scale]) st.scale = 'Minor';
    TRACKS.forEach((t) => {
      st.tracks[t.id] = Object.assign({ on: true, lock: false, vol: 0.85, res: t.res }, st.tracks[t.id] || {});
      if (!t.ress.includes(st.tracks[t.id].res)) st.tracks[t.id].res = t.res;
      st.banks.forEach((b) => { b[t.id] = resample(Array.isArray(b[t.id]) ? b[t.id] : [], st.tracks[t.id].res); });
    });
    return st;
  }

  // ---------------------------------------------------------------------------------- pitch helpers
  function scaleOf(st) { return st.chromatic ? SCALE_LIST.Chromatic : SCALE_LIST[st.scale] || SCALE_LIST.Minor; }
  function degMidi(st, base, deg) {
    const sc = scaleOf(st), n = sc.length;
    const oct = Math.floor(deg / n), i = ((deg % n) + n) % n;
    let b = base + st.root;
    if (base === 24 && b < 28) b += 12; // keep 808s out of the mud
    return b + oct * 12 + sc[i];
  }
  function chordMidi(st, base, deg) {
    const n = scaleOf(st).length;
    const steps = n >= 7 ? [0, 2, 4, 6] : n >= 5 ? [0, 1, 2, 3] : [0, 2, 4];
    return steps.map((k) => degMidi(st, base, deg + k));
  }
  function midiToDeg(st, base, midi) {
    let best = 0, bd = 99;
    for (let d = -7; d < 30; d++) { const m = degMidi(st, base, d); const dd = Math.abs(m - midi); if (dd < bd) { bd = dd; best = d; } }
    return best;
  }
  function degLabel(st, base, deg) { const m = degMidi(st, base, deg); return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1); }

  // ---------------------------------------------------------------------------------- presets (from the 5 Beat Battle tracks)
  const PRESET_CHORDS = {
    bboy: { c1: 0, c2: 5, c3: 3, c4: 4 }, dub: { c1: 0, c2: 5, c3: 3, c4: 4 }, alchemist: { c1: 0, c2: 6, c3: 5, c4: 3 },
    industrial: { c1: 0, c2: 1, c3: 2, c4: 6 }, biomech: { c1: 0, c2: 6, c3: 5, c4: 4 },
  };
  function presetFromSong(clan) {
    const sg = CLAN_SONG[clan];
    const st = defaultState(clan);
    const P = sg.pads;
    const vel = { X: 1, x: 0.8, o: 0.5 };
    ['A', 'B', 'C'].forEach((partName, bi) => {
      const bar = (sg.parts[partName] || [])[0]; if (!bar) return;
      const b = st.banks[bi];
      const put = (track, i, val) => { if (!b[track][i]) b[track][i] = val; };
      Object.entries(bar).forEach(([role, str]) => {
        for (let i = 0; i < 16; i++) {
          const ch = str[i]; if (!vel[ch]) continue;
          let len = 1; while (i + len < 16 && str[i + len] === '=') len++;
          const v = vel[ch];
          if (role === 'kick' || role === 'snare' || role === 'hat') put(role, i, v);
          else if (role === 'clap') put('perc', i, [0, v]);
          else if (role === 'shk') put('perc', i, [1, v]);
          else if (role === 'ohat') put('perc', i, [2, v]);
          else if (role === 'crash') put('fx', i, [0, v]);
          else if (role === 'stab') put('fx', i, [1, v]);
          else if (/^b\d$/.test(role)) put('bass', i, [midiToDeg(st, 24, P[role].note), v, len]);
          else if (/^c\d$/.test(role)) {
            const ci = Math.floor(i / 2); // chords track is 8 steps
            if (!b.chords[ci]) b.chords[ci] = [PRESET_CHORDS[clan][role], v, Math.max(1, Math.round(len / 2))];
            if (i % 8 === 0) { const pi = Math.floor(i / 4); if (!b.pad[pi]) b.pad[pi] = [PRESET_CHORDS[clan][role], 0.7, 2]; }
          }
        }
      });
    });
    st.name = sg.title + ' (preset)';
    return st;
  }

  // ---------------------------------------------------------------------------------- smart random
  const rnd = (p) => Math.random() < p;
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  function randomTrack(st, id) {
    const res = st.tracks[id].res, out = blankCells(res), per = res / 16; // cells per 16th
    const at16 = (i16) => Math.round(i16 * per);
    const set = (i16, v) => { const j = at16(i16); if (j < res) out[j] = v; };
    const n = scaleOf(st).length;
    if (id === 'kick') { set(0, 1); [3, 6, 7, 10, 11, 14].forEach((s) => rnd(0.3) && set(s, rnd(0.5) ? 0.8 : 1)); set(8, rnd(0.55) ? 0.9 : 0); }
    else if (id === 'snare') { set(4, 1); set(12, 1); [7, 9, 15, 14].forEach((s) => rnd(0.2) && set(s, 0.45)); }
    else if (id === 'hat') {
      const dens = pick([2, 2, 1, 4]);
      for (let s = 0; s < 16; s += 1) { if (s % (4 / Math.min(4, dens * 2)) === 0 || (dens === 4 && rnd(0.6))) set(s, s % 4 === 0 ? 0.9 : s % 2 === 0 ? 0.7 : 0.45); }
      if (res === 32) for (let k = 0; k < 4; k++) if (rnd(0.25)) { const s = 2 * (8 + Math.floor(Math.random() * 7)) + 1; out[s] = 0.45; } // 32nd rolls
    } else if (id === 'perc') { [2, 6, 10, 14, 3, 11].forEach((s) => rnd(0.28) && set(s, [Math.floor(Math.random() * 3), rnd(0.5) ? 0.8 : 0.55])); }
    else if (id === 'fx') { if (rnd(0.7)) set(0, [0, 0.9]); if (rnd(0.4)) set(pick([8, 12, 14]), [1, 0.8]); }
    else if (id === 'bass') {
      const prog = [0, pick([5, 3, 4]), pick([3, 4, 6, 2]), pick([4, 0, 5])];
      [0, 3, 6, 8, 10, 11, 14].forEach((s, k) => { if (k === 0 || rnd(0.5)) set(s, [prog[Math.floor(s / 4)] % n, s % 4 === 0 ? 1 : 0.8, 1 + (rnd(0.4) ? 1 : 0)]); });
    } else if (id === 'chords' || id === 'pad') {
      const prog = [0, pick([5, 3, 4, 2]), pick([3, 4, 6, 5]), pick([4, 6, 0])];
      const span = res; // one chord per quarter or half bar
      const every = Math.max(1, Math.round(span / (id === 'pad' ? 4 : 4)));
      for (let i = 0; i < res; i += every) if (id === 'pad' || i === 0 || rnd(0.75)) out[i] = [prog[Math.floor((i / res) * 4)] % n, id === 'pad' ? 0.7 : 0.85, id === 'pad' ? every : Math.max(1, Math.round(every * 0.75))];
    } else if (id === 'lead') {
      let d = n + pick([0, 2, 4]);
      for (let i = 0; i < res; i++) {
        const on16 = Math.floor(i / per);
        if (!rnd(on16 % 2 ? 0.22 : 0.42)) continue;
        d = Math.max(n - 2, Math.min(2 * n + 2, d + pick([-2, -1, -1, 0, 1, 1, 2])));
        out[i] = [d, rnd(0.3) ? 1 : 0.75, rnd(0.3) ? 2 : 1];
      }
    }
    return out;
  }

  // ---------------------------------------------------------------------------------- styles
  const CSS = `
.st{--void:#03050C;--panel:#0A1124;--panel2:#0D1630;--line:#18264A;--line2:#24396B;--cyan:#00E5FF;--blue:#2F7BFF;--mag:#FF2BD6;--pink:#FF5FA2;--amber:#FFB020;--ok:#3CFFB4;--text:#DCE6FF;--mute:#7F8DB5;--dim:#4A5880;
 --h:'Chakra Petch',ui-sans-serif,system-ui,sans-serif;--m:'JetBrains Mono',ui-monospace,Menlo,monospace;color:var(--text);-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;display:flex;flex-direction:column;gap:12px}
.st *{box-sizing:border-box}
:where(.st) button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
.st-card{position:relative;padding:1px;background:linear-gradient(150deg,var(--line2),var(--line) 45%,rgba(0,229,255,.35));clip-path:polygon(12px 0,100% 0,100% calc(100% - 12px),calc(100% - 12px) 100%,0 100%,0 12px)}
.st-card>.in{background:linear-gradient(180deg,var(--panel2),var(--panel));padding:12px;clip-path:inherit}
.st-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.st-lbl{font:500 9.5px/1 var(--m);letter-spacing:.16em;text-transform:uppercase;color:var(--dim)}
.st-btn{font:600 11px/1 var(--m)!important;letter-spacing:.1em;text-transform:uppercase;padding:9px 11px;border:1px solid var(--line2)!important;background:rgba(3,5,12,.5)!important;color:var(--mute)!important;min-height:36px}
.st-btn:hover{color:var(--text)!important;border-color:var(--cyan)!important}
.st-btn.on{background:var(--cyan)!important;color:var(--void)!important;border-color:var(--cyan)!important;box-shadow:0 0 14px rgba(0,229,255,.4)}
.st-btn.rec.on{background:var(--pink)!important;border-color:var(--pink)!important;box-shadow:0 0 14px rgba(255,95,162,.5)}
.st-btn.big{font:700 13px/1 var(--h)!important;letter-spacing:.12em;padding:12px 18px}
.st-play{width:54px;height:54px;border-radius:50%!important;background:linear-gradient(135deg,var(--cyan),var(--blue))!important;color:#020611!important;font-size:20px!important;box-shadow:0 0 22px rgba(0,229,255,.45);display:grid;place-items:center}
.st-play.on{background:linear-gradient(135deg,var(--pink),var(--mag))!important}
.st-lcd{font:700 20px/1 var(--m);color:var(--cyan);background:#020409;border:1px solid var(--line2);padding:8px 10px;min-width:64px;text-align:center;text-shadow:0 0 10px var(--cyan)}
.st-lcd small{display:block;font-size:8px;color:var(--dim);letter-spacing:.2em;text-shadow:none;margin-bottom:3px}
.st-seg{display:flex}
.st-seg .st-btn{margin-left:-1px}
.st-sel{font:600 11px/1 var(--m);background:#020409;color:var(--text);border:1px solid var(--line2);padding:9px 8px;min-height:36px;max-width:100%}
.st-key{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border:1px solid var(--line2);background:rgba(3,5,12,.5);min-width:86px;text-align:left}
.st-key b{font:700 17px/1 var(--h);color:var(--amber)}
.st-key.sc b{color:var(--ok);font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:150px}
.st-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px}
.st-head h3{font:700 16px/1 var(--h);letter-spacing:.14em;margin:0}
.st-grid{display:flex;flex-direction:column;gap:5px}
.st-tr{display:grid;grid-template-columns:126px 1fr;gap:8px;align-items:center}
.st-tr .ctl{display:flex;align-items:center;gap:4px;min-width:0}
.st-tr .nm{font:700 10.5px/1 var(--m);letter-spacing:.04em;color:var(--mute);width:56px;text-align:left;padding:6px 0;white-space:nowrap;overflow:hidden}
.st-tr.arm .nm{color:var(--cyan)}
.st-tr .ic{width:22px;height:26px;display:grid;place-items:center;font:700 9px/1 var(--m);border:1px solid var(--line2);color:var(--dim)}
.st-tr .ic.on{color:var(--ok);border-color:rgba(60,255,180,.5)}
.st-tr .ic.lk.on{color:var(--amber);border-color:rgba(255,176,32,.6)}
.st-tr .ic.rs{width:auto;padding:0 3px;font-size:8.5px}
.st-tr.off .cells{opacity:.35}
.st-tr .cells{display:grid;gap:2px;touch-action:none}
.st-c{position:relative;height:30px;background:#070C1B;border:1px solid var(--line);font:700 8.5px/1 var(--m);color:rgba(3,5,12,.85);display:flex;align-items:flex-end;justify-content:center;padding-bottom:2px;overflow:hidden}
.st-c.q{background:#0A1226;border-color:var(--line2)}
.st-c.on{background:linear-gradient(180deg,var(--cyan),var(--blue));border-color:var(--cyan);box-shadow:0 0 8px rgba(0,229,255,.45)}
.st-tr.mel .st-c.on{background:linear-gradient(180deg,var(--pink),var(--mag));border-color:var(--mag);box-shadow:0 0 8px rgba(255,43,214,.45)}
.st-tr.var .st-c.on{background:linear-gradient(180deg,var(--ok),#00b37a);border-color:var(--ok)}
.st-c.tie{background:rgba(255,43,214,.35);border-color:rgba(255,43,214,.5)}
.st-c.ph{outline:1px solid rgba(220,230,255,.9);outline-offset:-1px}
.st-c.on.ph{filter:brightness(1.5)}
.st-modes{display:flex}
.st-modes .st-btn{margin-left:-1px;padding:8px 9px}
.st-pads{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;max-width:460px;margin:0 auto;touch-action:none}
.st-pad{aspect-ratio:1.15;border:1px solid var(--line2);background:radial-gradient(circle at 50% 120%,rgba(0,229,255,.18),transparent 70%),#070C1B;font:700 11px/1.15 var(--m);color:var(--text);display:flex;flex-direction:column;justify-content:space-between;align-items:flex-start;padding:7px;text-align:left;clip-path:polygon(7px 0,100% 0,100% calc(100% - 7px),calc(100% - 7px) 100%,0 100%,0 7px);transition:transform .05s}
.st-pad small{font-weight:500;font-size:8.5px;color:var(--dim)}
.st-pad.root{border-color:var(--ok);box-shadow:inset 0 0 0 2px rgba(60,255,180,.6)}
.st-pad.down{transform:scale(.95);background:var(--cyan);color:var(--void)}
.st-pad.down small{color:var(--void)}
.st-sheet{position:fixed;inset:0;z-index:60;background:rgba(3,5,12,.82);display:flex;align-items:flex-end;justify-content:center;padding:0}
.st-sheet[hidden]{display:none}
.st-sheet .box{width:100%;max-width:560px;max-height:86vh;overflow-y:auto;background:linear-gradient(180deg,var(--panel2),var(--panel));border:1px solid var(--line2);border-bottom:0;padding:16px 16px 24px}
@media (min-width:700px){.st-sheet{align-items:center}.st-sheet .box{border-bottom:1px solid var(--line2)}}
.st-sheet h4{font:700 16px/1 var(--h);letter-spacing:.12em;margin:0;display:flex;justify-content:space-between;align-items:center}
.st-sheet h5{font:500 10px/1 var(--m);letter-spacing:.18em;margin:16px 0 8px}
.st-chips{display:flex;flex-wrap:wrap;gap:6px}
.st-chip{font:600 12px/1 var(--b,Inter),sans-serif;padding:8px 11px;border:1px solid currentColor!important;border-radius:999px;opacity:.85}
.st-chip.on{opacity:1;box-shadow:0 0 12px currentColor;background:rgba(255,255,255,.06)!important}
.st-search{width:100%;font:500 13px/1 var(--m);background:#020409;color:var(--text);border:1px solid var(--line2);padding:11px;margin-top:12px}
.st-sl{display:grid;grid-template-columns:96px 1fr 56px;gap:10px;align-items:center;margin:10px 0}
.st-sl label{font:600 10.5px/1.2 var(--m);letter-spacing:.08em;color:var(--mute)}
.st-sl output{font:600 11px/1 var(--m);color:var(--cyan);text-align:right}
.st-sl input[type=range]{width:100%;accent-color:#00E5FF}
.st-mix{display:grid;grid-template-columns:62px 1fr 34px;gap:8px;align-items:center;margin:8px 0}
.st-mix select{grid-column:2/4}
.st-toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:70;font:600 12px/1.4 var(--m);background:var(--panel2);border:1px solid var(--cyan);color:var(--text);padding:10px 14px;max-width:92vw;opacity:0;transition:opacity .2s;pointer-events:none}
.st-toast.show{opacity:1}
.st-foot{display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center}
.st-send{font:700 14px/1 var(--h)!important;letter-spacing:.12em;text-transform:uppercase;padding:15px 20px;background:linear-gradient(90deg,var(--mag),var(--cyan))!important;color:#020611!important;clip-path:polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px)}
.st-name{font:600 13px/1 var(--m);background:#020409;color:var(--text);border:1px solid var(--line2);padding:10px;min-width:0;flex:1}
@media (max-width:640px){
 .st-tr{grid-template-columns:92px 1fr;gap:5px}
 .st-tr .nm{width:44px;font-size:9px;letter-spacing:0}
 .st-name{flex-basis:100%}
 .st-send{flex:1}
 .st-tr .ic{width:18px;height:24px}
 .st-tr .ic.rs,.st-tr .ic.dice{display:none}
 .st-c{height:26px;font-size:7.5px}
 .st-lcd{font-size:17px;min-width:54px}
 .st-card>.in{padding:10px}
}
`;

  // ---------------------------------------------------------------------------------- audio
  class StudioAudio {
    constructor(ctx, base) {
      this.A = new PB.PBAudio(ctx, base);
      const A = this.A, c = ctx;
      this.drumComp = c.createDynamicsCompressor();
      this.drumComp.attack.value = 0.004; this.drumComp.release.value = 0.12; this.drumComp.knee.value = 4;
      this.drumMake = c.createGain();
      this.drumComp.connect(this.drumMake); this.drumMake.connect(A.bus);
      this.trackGain = {};
      TRACKS.forEach((t) => {
        const g = c.createGain();
        g.connect(DRUM_IDS.includes(t.id) && t.id !== 'fx' ? this.drumComp : A.duckBus); // music pumps under the kick
        this.trackGain[t.id] = g; A.buses[t.id] = g;
      });
    }
    get ctx() { return this.A.ctx; }
    applyFx(st, spb) {
      const A = this.A, fx = st.fx, t = this.ctx.currentTime;
      A.delay.delayTime.setTargetAtTime(fx.div * spb, t, 0.02);
      A.dlyFb.gain.setTargetAtTime(fx.fb, t, 0.02);
      A.dlyRet.gain.setTargetAtTime(fx.dly * 2.2, t, 0.02);
      A.revRet.gain.setTargetAtTime(fx.revMix, t, 0.02);
      if (this._rev !== fx.rev) { this._rev = fx.rev; A.setReverb(fx.rev); }
      const amt = fx.comp;
      this.drumComp.threshold.setTargetAtTime(-6 - amt * 30, t, 0.02);
      this.drumComp.ratio.setTargetAtTime(1 + amt * 7, t, 0.02);
      this.drumMake.gain.setTargetAtTime(1 + amt * 0.9, t, 0.02);
    }
    applyMix(st) {
      const t = this.ctx.currentTime;
      TRACKS.forEach((tr) => { const s = st.tracks[tr.id]; this.trackGain[tr.id].gain.setTargetAtTime(s.on ? s.vol : 0, t, 0.015); });
    }
  }

  // inst spec for a track (with its mixer bus)
  function specFor(st, kit, id, variant) {
    let sp;
    if (id === 'kick' || id === 'snare' || id === 'hat') sp = kit[id];
    else if (id === 'perc') sp = kit.perc[variant % kit.perc.length];
    else if (id === 'fx') sp = kit.fx[variant % kit.fx.length];
    else {
      const choice = st.inst[id] || 'kit';
      if (choice === 'kit') {
        if (id === 'bass') sp = kit.bass;
        else if (id === 'chords') sp = kit.keys;
        else if (id === 'lead') sp = INST_SPECS[LEAD_DEFAULT[st.kit] || 'sawpluck'];
        else sp = INST_SPECS[PAD_DEFAULT[st.kit] || 'warmth'];
      } else sp = INST_SPECS[choice];
    }
    return Object.assign({}, sp, { bus: id });
  }
  function noteFor(st, kit, id, cell) {
    const t = TR[id];
    if (id === 'fx') { const n = kit.fxNotes[cell[0] % kit.fxNotes.length]; return n == null ? 60 : n; }
    if (t.kind !== 'mel') return null;
    return t.chord ? chordMidi(st, t.base, cell[0]) : degMidi(st, t.base, cell[0]);
  }
  function samplesFor(st) {
    const kit = kitSounds(st.kit);
    const inst = { kick: kit.kick, snare: kit.snare, hat: kit.hat, bass: kit.bass, keys: kit.keys };
    kit.perc.forEach((p, i) => { inst['p' + i] = p; });
    kit.fx.forEach((p, i) => { inst['f' + i] = p; });
    ['bass', 'chords', 'pad', 'lead'].forEach((id) => { inst['t_' + id] = specFor(st, kit, id); });
    return { inst };
  }

  // ---------------------------------------------------------------------------------- the studio
  class Studio {
    constructor(root, opts) {
      this.root = root;
      this.opts = Object.assign({ kitBase: 'kits/', clans: {} }, opts || {});
      this.undo = []; this.redo = [];
      this.mode = 'edit'; this.arm = 'lead'; this.octave = 0;
      this.playing = false; this.rec = false; this.click = false; this.quant = true; this.ovr = true;
      const fromHash = null;
      const saved = validState(store.get('bb-studio-v2', null));
      this.st = saved || presetFromSong('bboy');
      this.render();
      this.bind();
      this.loadFromHash().then((ok) => { if (ok) this.toast('Loaded a shared beat'); });
      this.paintAll();
    }

    // ---------- persistence
    save() { clearTimeout(this._sv); this._sv = setTimeout(() => store.set('bb-studio-v2', this.st), 250); }
    snapshot() { this.undo.push(JSON.stringify(this.st)); if (this.undo.length > 60) this.undo.shift(); this.redo = []; this.paintUndo(); }
    doUndo() { if (!this.undo.length) return; this.redo.push(JSON.stringify(this.st)); this.st = JSON.parse(this.undo.pop()); this.after(true); }
    doRedo() { if (!this.redo.length) return; this.undo.push(JSON.stringify(this.st)); this.st = JSON.parse(this.redo.pop()); this.after(true); }
    after(full) { this.save(); if (full) this.paintAll(); this.paintUndo(); if (this.audio) { this.audio.applyMix(this.st); this.audio.applyFx(this.st, 60 / this.st.bpm); } }
    async share() {
      const json = JSON.stringify(this.st);
      let enc;
      try {
        const cs = new CompressionStream('deflate-raw');
        const buf = await new Response(new Blob([json]).stream().pipeThrough(cs)).arrayBuffer();
        enc = 'z' + btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      } catch (e) { enc = 'j' + btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
      const url = location.origin + location.pathname + '#beat=' + enc;
      try { await navigator.clipboard.writeText(url); this.toast('Share link copied'); } catch (e) { history.replaceState(null, '', '#beat=' + enc); this.toast('Share link is in the address bar'); }
    }
    async loadFromHash() {
      const m = /#beat=([A-Za-z0-9_-]+)/.exec(location.hash || ''); if (!m) return false;
      try {
        const raw = m[1].slice(1).replace(/-/g, '+').replace(/_/g, '/');
        const bin = Uint8Array.from(atob(raw + '==='.slice((raw.length + 3) % 4)), (c) => c.charCodeAt(0));
        let json;
        if (m[1][0] === 'z') { const ds = new DecompressionStream('deflate-raw'); json = await new Response(new Blob([bin]).stream().pipeThrough(ds)).text(); }
        else json = decodeURIComponent(escape(String.fromCharCode(...bin)));
        const st = validState(JSON.parse(json)); if (!st) return false;
        this.snapshot(); this.st = st; this.after(true); return true;
      } catch (e) { console.warn('bad share link', e); return false; }
    }

    // ---------- markup
    render() {
      if (!document.getElementById('st-css')) { const s = document.createElement('style'); s.id = 'st-css'; s.textContent = CSS; document.head.appendChild(s); }
      const kitOpts = Object.keys(CLAN_SHORT).map((k) => `<option value="${k}">${CLAN_SHORT[k]} KIT</option>`).join('');
      const presetOpts = '<option value="">PRESETS…</option>' + Object.keys(CLAN_SHORT).map((k) => `<option value="${k}">${(CLAN_SONG[k] || {}).title || k}</option>`).join('') + '<option value="__empty">Empty pattern</option>';
      this.root.innerHTML = `<div class="st">
        <div class="st-card"><div class="in">
          <div class="st-row" style="justify-content:space-between">
            <div class="st-row">
              <button class="st-play" data-a="play" aria-label="Play">▶</button>
              <button class="st-btn rec" data-a="rec">● REC</button>
              <button class="st-btn" data-a="click">CLICK</button>
            </div>
            <div class="st-row">
              <button class="st-btn" data-a="bpm-">−</button>
              <div class="st-lcd"><small>BPM</small><span class="v-bpm">92</span></div>
              <button class="st-btn" data-a="bpm+">+</button>
            </div>
          </div>
          <div class="st-row" style="margin-top:10px">
            <button class="st-key" data-a="root"><span class="st-lbl">ROOT</span><b class="v-root">A</b></button>
            <button class="st-key sc" data-a="scale"><span class="st-lbl">SCALE</span><b class="v-scale">Minor</b></button>
            <div class="st-seg"><button class="st-btn" data-a="mode-scale">SCALE</button><button class="st-btn" data-a="mode-chrom">CHROMATIC</button></div>
            <select class="st-sel v-kit" aria-label="Sound kit">${kitOpts}</select>
          </div>
          <div class="st-row" style="margin-top:10px">
            <span class="st-lbl">BANK</span>
            <div class="st-seg v-banks">${['A', 'B', 'C', 'D'].map((b, i) => `<button class="st-btn" data-bank="${i}">${b}</button>`).join('')}</div>
            <button class="st-btn" data-a="chain">CHAIN</button>
            <span class="st-lbl" style="margin-left:6px">SWING</span><input type="range" min="0" max="0.5" step="0.02" class="v-swing" style="width:100px;accent-color:#00E5FF" aria-label="Swing">
          </div>
        </div></div>

        <div class="st-card"><div class="in">
          <div class="st-head">
            <h3>COMPOSE</h3>
            <div class="st-modes">${['edit', 'note', 'vel', 'len'].map((m) => `<button class="st-btn" data-mode="${m}">${m.toUpperCase()}</button>`).join('')}</div>
            <div class="st-row">
              <button class="st-btn" data-a="undo" aria-label="Undo">↶</button><button class="st-btn" data-a="redo" aria-label="Redo">↷</button>
              <button class="st-btn" data-a="clear">CLEAR</button>
              <button class="st-btn on" data-a="random">🎲 RANDOM</button>
            </div>
          </div>
          <div class="st-grid"></div>
          <div class="st-lbl v-hint" style="margin-top:10px;line-height:1.5;letter-spacing:.08em"></div>
        </div></div>

        <div class="st-card"><div class="in">
          <div class="st-head">
            <h3>PADS</h3>
            <div class="st-seg v-arm">${['drums', 'bass', 'chords', 'pad', 'lead'].map((a) => `<button class="st-btn" data-arm="${a}">${a.toUpperCase()}</button>`).join('')}</div>
            <div class="st-row">
              <button class="st-btn" data-a="oct-">−</button><span class="st-lbl v-oct">OCT 0</span><button class="st-btn" data-a="oct+">+</button>
              <button class="st-btn" data-a="quant">QUANT</button><button class="st-btn" data-a="ovr">OVR</button>
            </div>
          </div>
          <div class="st-pads"></div>
          <div class="st-lbl" style="margin-top:10px;text-align:center;letter-spacing:.08em">Keys 1 2 3 4 / Q W E R / A S D F / Z X C V · Space = play · REC + play writes into the loop</div>
        </div></div>

        <div class="st-card"><div class="in">
          <div class="st-foot">
            <div class="st-row">
              <select class="st-sel v-preset" aria-label="Presets">${presetOpts}</select>
              <button class="st-btn" data-a="fx">FX</button>
              <button class="st-btn" data-a="mix">MIX</button>
              <button class="st-btn" data-a="share">SHARE LINK</button>
              <button class="st-btn" data-a="wav">EXPORT WAV</button>
            </div>
          </div>
          <div class="st-row" style="margin-top:12px">
            <input class="st-name" maxlength="32" placeholder="Name your beat" aria-label="Beat name">
            <button class="st-send" data-a="send">⚔ Send to Beat Battle</button>
          </div>
        </div></div>
        <div class="st-sheet" hidden><div class="box"></div></div>
        <div class="st-toast"></div>
      </div>`;
      const q = (s) => this.root.querySelector(s);
      this.$ = { grid: q('.st-grid'), pads: q('.st-pads'), sheet: q('.st-sheet'), box: q('.st-sheet .box'), toast: q('.st-toast'), hint: q('.v-hint') };
    }

    bind() {
      const r = this.root;
      r.addEventListener('click', (e) => {
        const b = e.target.closest('button'); if (!b || !r.contains(b)) return;
        if (b.dataset.mode) { this.mode = b.dataset.mode; this.paintModes(); return; }
        if (b.dataset.bank) { this.st.bank = +b.dataset.bank; this.pendingBank = null; this.after(true); return; }
        if (b.dataset.arm) { this.arm = b.dataset.arm; this.paintPads(); this.paintGrid(); return; }
        if (b.dataset.tr) return this.rowAction(b.dataset.tr, b.dataset.act);
        const a = b.dataset.a; if (!a) return;
        ({
          play: () => this.toggle(), rec: () => { this.rec = !this.rec; this.recClear = !this.ovr; this.paintTransport(); if (this.rec && !this.playing) this.toggle(); },
          click: () => { this.click = !this.click; this.paintTransport(); },
          'bpm-': () => this.setBpm(this.st.bpm - 1), 'bpm+': () => this.setBpm(this.st.bpm + 1),
          root: () => this.sheetRoot(), scale: () => this.sheetScale(),
          'mode-scale': () => { this.snapshot(); this.st.chromatic = false; this.after(true); }, 'mode-chrom': () => { this.snapshot(); this.st.chromatic = true; this.after(true); },
          chain: () => { this.st.chain = !this.st.chain; this.after(true); },
          undo: () => this.doUndo(), redo: () => this.doRedo(),
          clear: () => { this.snapshot(); this.st.banks[this.st.bank] = Object.fromEntries(TRACKS.map((t) => [t.id, blankCells(this.st.tracks[t.id].res)])); this.after(true); },
          random: () => this.randomize(),
          'oct-': () => { this.octave = Math.max(-2, this.octave - 1); this.paintPads(); }, 'oct+': () => { this.octave = Math.min(2, this.octave + 1); this.paintPads(); },
          quant: () => { this.quant = !this.quant; this.paintTransport(); }, ovr: () => { this.ovr = !this.ovr; this.paintTransport(); },
          fx: () => this.sheetFx(), mix: () => this.sheetMix(), share: () => this.share(), wav: () => this.exportWav(b), send: () => this.sendToBattle(),
        }[a] || (() => {}))();
      });
      r.querySelector('.v-kit').addEventListener('change', (e) => { this.snapshot(); this.st.kit = e.target.value; this.after(true); this.ensureKit(); });
      r.querySelector('.v-swing').addEventListener('input', (e) => { this.st.swing = +e.target.value; this.save(); });
      r.querySelector('.v-swing').addEventListener('pointerdown', () => this.snapshot());
      r.querySelector('.v-preset').addEventListener('change', (e) => {
        const v = e.target.value; e.target.value = ''; if (!v) return;
        this.snapshot();
        if (v === '__empty') { const k = this.st.kit; this.st = defaultState(k); } else this.st = presetFromSong(v);
        this.after(true); this.ensureKit();
      });
      r.querySelector('.st-name').addEventListener('input', (e) => { this.st.name = e.target.value.slice(0, 32); this.save(); });
      this.$.sheet.addEventListener('click', (e) => { if (e.target === this.$.sheet || e.target.closest('[data-close]')) this.closeSheet(); });
      // grid painting (mouse + touch)
      const grid = this.$.grid;
      grid.addEventListener('pointerdown', (e) => {
        const c = e.target.closest('.st-c'); if (!c) return;
        e.preventDefault(); this.snapshot();
        const tr = c.dataset.t, i = +c.dataset.i;
        const cur = this.st.banks[this.st.bank][tr][i];
        this.paint = { tr, on: !cur, done: new Set() };
        this.cellTap(tr, i, true);
        this.paint.done.add(tr + i);
        this.holdTimer = setTimeout(() => { if (this.mode === 'note') { this.cellNote(tr, i, -2); } }, 450);
      });
      window.addEventListener('pointermove', (e) => {
        if (!this.paint || this.mode !== 'edit') return;
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const c = el && el.closest && el.closest('.st-c'); if (!c || c.dataset.t !== this.paint.tr) return;
        const key = c.dataset.t + c.dataset.i; if (this.paint.done.has(key)) return;
        this.paint.done.add(key); clearTimeout(this.holdTimer);
        this.cellSet(c.dataset.t, +c.dataset.i, this.paint.on);
      });
      window.addEventListener('pointerup', () => { if (this.paint) { this.paint = null; this.save(); } clearTimeout(this.holdTimer); });
      // pads
      this.$.pads.addEventListener('pointerdown', (e) => {
        const p = e.target.closest('.st-pad'); if (!p) return;
        e.preventDefault(); this.padHit(+p.dataset.i);
        p.classList.add('down'); setTimeout(() => p.classList.remove('down'), 110);
      });
      document.addEventListener('keydown', (e) => {
        if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) this.doRedo(); else this.doUndo(); return; }
        if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
        if (e.key === ' ') { e.preventDefault(); this.toggle(); return; }
        if (e.key === 'Escape') { this.closeSheet(); return; }
        const i = KEYS.indexOf(e.key.toLowerCase());
        if (i >= 0 && this.$.sheet.hidden) {
          e.preventDefault(); const pi = (3 - Math.floor(i / 4)) * 4 + (i % 4); // bottom row = Z X C V = lowest notes
          this.padHit(pi);
          const el = this.$.pads.children[pi]; if (el) { el.classList.add('down'); setTimeout(() => el.classList.remove('down'), 110); }
        }
      });
      document.addEventListener('visibilitychange', () => { if (document.hidden && this.playing) this.toggle(); });
    }

    // ---------- painting
    paintAll() { this.paintTransport(); this.paintModes(); this.paintGrid(); this.paintPads(); this.paintUndo(); }
    paintUndo() {
      const u = this.root.querySelector('[data-a=undo]'), r = this.root.querySelector('[data-a=redo]');
      if (u) u.style.opacity = this.undo.length ? 1 : 0.4; if (r) r.style.opacity = this.redo.length ? 1 : 0.4;
    }
    paintTransport() {
      const st = this.st, q = (s) => this.root.querySelector(s);
      q('.v-bpm').textContent = st.bpm;
      q('.v-root').textContent = NOTE_NAMES[st.root];
      q('.v-scale').textContent = st.chromatic ? 'Chromatic' : st.scale;
      q('[data-a=mode-scale]').classList.toggle('on', !st.chromatic);
      q('[data-a=mode-chrom]').classList.toggle('on', !!st.chromatic);
      q('.v-kit').value = st.kit;
      q('.v-swing').value = st.swing;
      q('.st-name').value = st.name || '';
      this.root.querySelectorAll('[data-bank]').forEach((b) => {
        const i = +b.dataset.bank; b.classList.toggle('on', i === st.bank);
        b.style.fontStyle = this.bankEmpty(i) ? 'italic' : 'normal';
      });
      q('[data-a=chain]').classList.toggle('on', !!st.chain);
      const play = q('[data-a=play]'); play.classList.toggle('on', this.playing); play.textContent = this.playing ? '■' : '▶';
      q('[data-a=rec]').classList.toggle('on', this.rec);
      q('[data-a=click]').classList.toggle('on', this.click);
      q('[data-a=quant]').classList.toggle('on', this.quant);
      q('[data-a=ovr]').classList.toggle('on', this.ovr);
    }
    paintModes() {
      this.root.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === this.mode));
      this.$.hint.textContent = {
        edit: 'EDIT: tap or drag to add / remove steps. Lead, chords, pad and bass notes always stay in key.',
        note: 'NOTE: tap a lit step to move it up the scale; hold to move it down. PERC / FX: tap to switch sound.',
        vel: 'VEL: tap a lit step to cycle loud → medium → soft.',
        len: 'LEN: tap a lit melodic step to make it longer (1, 2, 4 steps).',
      }[this.mode];
    }
    bankEmpty(i) { const b = this.st.banks[i]; return TRACKS.every((t) => !b[t.id].some(Boolean)); }
    paintGrid() {
      const st = this.st, bank = st.banks[st.bank];
      const armTrack = this.arm === 'drums' ? null : this.arm;
      this.$.grid.innerHTML = TRACKS.map((t) => {
        const ts = st.tracks[t.id], res = ts.res, cells = bank[t.id];
        const cls = ['st-tr', t.kind === 'mel' ? 'mel' : t.kind === 'var' ? 'var' : '', ts.on ? '' : 'off', armTrack === t.id ? 'arm' : ''].join(' ');
        let tieLeft = 0;
        const html = cells.map((c, i) => {
          const q = (i * 16 / res) % 4 === 0 ? ' q' : '';
          if (c) {
            tieLeft = t.kind === 'mel' ? (c[2] || 1) - 1 : 0;
            const v = t.kind === 'drum' ? c : c[1];
            const lab = t.kind === 'mel' ? (t.chord ? 'ch' + (((c[0] % 7) + 7) % 7 + 1) : degLabel(st, t.base, c[0]).replace(/-?\d+$/, '')) : t.kind === 'var' ? String(c[0] + 1) : '';
            return `<div class="st-c on${q}" data-t="${t.id}" data-i="${i}" style="opacity:${0.45 + 0.55 * v}">${lab}</div>`;
          }
          if (tieLeft > 0) { tieLeft--; return `<div class="st-c tie${q}" data-t="${t.id}" data-i="${i}"></div>`; }
          return `<div class="st-c${q}" data-t="${t.id}" data-i="${i}"></div>`;
        }).join('');
        return `<div class="${cls}" data-row="${t.id}">
          <div class="ctl"><button class="nm" data-tr="${t.id}" data-act="arm" title="Play this track on the pads">${t.label}</button>
            <button class="ic${ts.on ? ' on' : ''}" data-tr="${t.id}" data-act="on" title="On / off">${ts.on ? 'ON' : 'OFF'}</button>
            <button class="ic lk${ts.lock ? ' on' : ''}" data-tr="${t.id}" data-act="lock" title="Lock (RANDOM skips it)">${ts.lock ? '🔒' : '🔓'}</button>
            <button class="ic dice" data-tr="${t.id}" data-act="dice" title="Randomize this track">🎲</button>
            <button class="ic rs" data-tr="${t.id}" data-act="res" title="Steps per bar">${res}</button></div>
          <div class="cells" style="grid-template-columns:repeat(${res},1fr)">${html}</div></div>`;
      }).join('');
      this.lastPh = null;
    }
    paintPads() {
      const st = this.st;
      this.root.querySelectorAll('[data-arm]').forEach((b) => b.classList.toggle('on', b.dataset.arm === this.arm));
      this.root.querySelector('.v-oct').textContent = 'OCT ' + (this.octave > 0 ? '+' : '') + this.octave;
      const kit = kitSounds(st.kit);
      // pad index 0 = top-left; musical order runs bottom-left (lowest) to top-right
      const order = [12, 13, 14, 15, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3];
      const cells = new Array(16);
      if (this.arm === 'drums') {
        const list = [['KICK', 'kick'], ['SNARE', 'snare'], ['HAT', 'hat']]
          .concat(kit.percLabels.map((l, i) => [l, 'perc', i]))
          .concat(kit.fxLabels.map((l, i) => [l, 'fx', i]));
        order.forEach((pi, k) => { const it = list[k]; cells[pi] = it ? `<button class="st-pad" data-i="${pi}">${it[0]}<small>${it[1].toUpperCase()}</small></button>` : `<button class="st-pad" data-i="${pi}" style="opacity:.25"><small>—</small></button>`; });
        this.padMap = {}; order.forEach((pi, k) => { if (list[k]) this.padMap[pi] = { tr: list[k][1], v: list[k][2] || 0 }; });
      } else {
        const t = TR[this.arm], n = scaleOf(st).length;
        this.padMap = {};
        order.forEach((pi, k) => {
          const deg = k + this.octave * n;
          this.padMap[pi] = { tr: t.id, deg };
          const isRoot = ((deg % n) + n) % n === 0;
          const label = t.chord ? degLabel(st, t.base, deg).replace(/\d+$/, '') + (n >= 7 ? ' ' + ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii'][((deg % n) + n) % n] : '') : degLabel(st, t.base, deg);
          cells[pi] = `<button class="st-pad${isRoot ? ' root' : ''}" data-i="${pi}">${label}<small>${t.chord ? 'CHORD' : t.label}</small></button>`;
        });
      }
      this.$.pads.innerHTML = cells.join('');
    }

    // ---------- editing
    rowAction(id, act) {
      const ts = this.st.tracks[id], t = TR[id];
      if (act === 'arm') { this.arm = t.kind === 'mel' ? id : 'drums'; this.paintPads(); this.paintGrid(); return; }
      this.snapshot();
      if (act === 'on') ts.on = !ts.on;
      else if (act === 'lock') ts.lock = !ts.lock;
      else if (act === 'dice') this.st.banks[this.st.bank][id] = randomTrack(this.st, id);
      else if (act === 'res') {
        const i = t.ress.indexOf(ts.res); ts.res = t.ress[(i + 1) % t.ress.length];
        this.st.banks.forEach((b) => { b[id] = resample(b[id], ts.res); });
      }
      this.after(true);
    }
    cellTap(tr, i) {
      const t = TR[tr], b = this.st.banks[this.st.bank], c = b[tr][i];
      if (this.mode === 'edit') return this.cellSet(tr, i, !c);
      if (!c) return this.cellSet(tr, i, true);
      if (this.mode === 'note') return this.cellNote(tr, i, 1);
      if (this.mode === 'vel') {
        const v = t.kind === 'drum' ? c : c[1]; const nv = v > 0.9 ? 0.7 : v > 0.6 ? 0.45 : 1;
        if (t.kind === 'drum') b[tr][i] = nv; else c[1] = nv;
      } else if (this.mode === 'len' && t.kind === 'mel') { c[2] = c[2] >= 4 ? 1 : c[2] >= 2 ? 4 : 2; }
      this.after(false); this.paintGrid(); this.preview(tr, b[tr][i]);
    }
    cellSet(tr, i, on) {
      const t = TR[tr], b = this.st.banks[this.st.bank];
      if (!on) b[tr][i] = 0;
      else if (t.kind === 'drum') b[tr][i] = (i * 16 / this.st.tracks[tr].res) % 4 === 0 ? 1 : 0.8;
      else if (t.kind === 'var') b[tr][i] = [this.lastVar && this.lastVar[tr] || 0, 0.85];
      else b[tr][i] = [this.lastDeg && this.lastDeg[tr] != null ? this.lastDeg[tr] : (tr === 'lead' ? scaleOf(this.st).length : 0), 0.85, tr === 'pad' ? 1 : 1];
      if (on) this.preview(tr, b[tr][i]);
      this.paintGrid(); this.save();
    }
    cellNote(tr, i, dir) {
      const t = TR[tr], b = this.st.banks[this.st.bank], c = b[tr][i]; if (!c) return;
      if (t.kind === 'var') { const n = tr === 'fx' ? 3 : 3; c[0] = (c[0] + (dir > 0 ? 1 : n - 1)) % n; (this.lastVar = this.lastVar || {})[tr] = c[0]; }
      else if (t.kind === 'mel') { const n = scaleOf(this.st).length; c[0] = Math.max(-n, Math.min(3 * n, c[0] + (dir > 0 ? 1 : -1))); (this.lastDeg = this.lastDeg || {})[tr] = c[0]; }
      else return;
      this.paintGrid(); this.save(); this.preview(tr, c);
    }
    randomize() {
      this.snapshot();
      const b = this.st.banks[this.st.bank];
      TRACKS.forEach((t) => { if (!this.st.tracks[t.id].lock) b[t.id] = randomTrack(this.st, t.id); });
      this.after(true);
      this.toast('New groove in ' + NOTE_NAMES[this.st.root] + ' ' + (this.st.chromatic ? 'chromatic' : this.st.scale) + ' (locked tracks kept)');
    }
    setBpm(v) { this.st.bpm = Math.max(60, Math.min(180, Math.round(v))); this.paintTransport(); this.save(); if (this.audio) this.audio.applyFx(this.st, 60 / this.st.bpm); }

    // ---------- sheets
    openSheet(html) { this.$.box.innerHTML = html; this.$.sheet.hidden = false; this.$.box.scrollTop = 0; }
    closeSheet() { this.$.sheet.hidden = true; }
    sheetRoot() {
      this.openSheet(`<h4>ROOT NOTE <button class="st-btn" data-close>✕</button></h4><h5 class="st-lbl">KEY CENTER</h5>
        <div class="st-chips">${NOTE_NAMES.map((n, i) => `<button class="st-chip${i === this.st.root ? ' on' : ''}" style="color:#FFB020" data-root="${i}">${n}</button>`).join('')}</div>`);
      this.$.box.querySelectorAll('[data-root]').forEach((b) => b.addEventListener('click', () => { this.snapshot(); this.st.root = +b.dataset.root; this.after(true); this.closeSheet(); }));
    }
    sheetScale() {
      const body = (filter) => Object.entries(SCALES).map(([cat, list]) => {
        const items = Object.keys(list).filter((n) => !filter || n.toLowerCase().includes(filter));
        if (!items.length) return '';
        return `<h5 style="color:${CAT_COLORS[cat]}">${cat}</h5><div class="st-chips">${items.map((n) => `<button class="st-chip${n === this.st.scale && !this.st.chromatic ? ' on' : ''}" style="color:${CAT_COLORS[cat]}" data-scale="${n}">${n}</button>`).join('')}</div>`;
      }).join('');
      this.openSheet(`<h4>SELECT SCALE <button class="st-btn" data-close>✕</button></h4><input class="st-search" placeholder="Search scales…" aria-label="Search scales"><div class="v-list">${body('')}</div>`);
      const list = this.$.box.querySelector('.v-list');
      const wire = () => list.querySelectorAll('[data-scale]').forEach((b) => b.addEventListener('click', () => {
        this.snapshot(); const n = b.dataset.scale;
        if (n === 'Chromatic') this.st.chromatic = true; else { this.st.scale = n; this.st.chromatic = false; }
        this.after(true); this.closeSheet(); this.toast('Every note now locks to ' + NOTE_NAMES[this.st.root] + ' ' + n);
      }));
      wire();
      this.$.box.querySelector('.st-search').addEventListener('input', (e) => { list.innerHTML = body(e.target.value.trim().toLowerCase()); wire(); });
    }
    sheetFx() {
      const fx = this.st.fx;
      const divs = [[0.25, '1/16'], [0.5, '1/8'], [0.75, '3/16'], [1, '1/4'], [2, '1/2']];
      this.openSheet(`<h4>FX <button class="st-btn" data-close>✕</button></h4>
        <h5 class="st-lbl">DELAY · TIME (LOCKED TO THE BEAT)</h5>
        <div class="st-seg">${divs.map(([v, l]) => `<button class="st-btn${fx.div === v ? ' on' : ''}" data-div="${v}">${l}</button>`).join('')}</div>
        ${this.slider('fb', 'FEEDBACK', fx.fb, 0, 0.85, 0.01, (v) => v.toFixed(2))}
        ${this.slider('dly', 'DELAY MIX', fx.dly, 0, 0.6, 0.01, (v) => Math.round(v * 100) + '%')}
        <h5 class="st-lbl">REVERB</h5>
        ${this.slider('rev', 'DECAY', fx.rev, 0.4, 6, 0.1, (v) => v.toFixed(1) + 's')}
        ${this.slider('revMix', 'MIX', fx.revMix, 0, 0.8, 0.01, (v) => Math.round(v * 100) + '%')}
        <h5 class="st-lbl">DRUM BUS</h5>
        ${this.slider('comp', 'COMPRESSION', fx.comp, 0, 1, 0.01, (v) => (v < 0.02 ? 'BYPASS' : Math.round(v * 100) + '%'))}`);
      this.$.box.querySelectorAll('[data-div]').forEach((b) => b.addEventListener('click', () => { this.snapshot(); fx.div = +b.dataset.div; this.after(false); this.sheetFx(); }));
      this.wireSliders((k, v) => { fx[k] = v; });
    }
    sheetMix() {
      const st = this.st;
      this.openSheet(`<h4>MIX <button class="st-btn" data-close>✕</button></h4>
        ${TRACKS.map((t) => `<div class="st-mix"><span class="st-lbl" style="color:${st.tracks[t.id].on ? '#DCE6FF' : '#4A5880'}">${t.label}</span>
          <input type="range" min="0" max="1" step="0.01" value="${st.tracks[t.id].vol}" data-vol="${t.id}" style="accent-color:#00E5FF" aria-label="${t.label} volume">
          <button class="st-btn${st.tracks[t.id].on ? ' on' : ''}" data-mute="${t.id}" style="padding:6px">${st.tracks[t.id].on ? 'ON' : 'M'}</button>
          ${INSTRUMENTS[t.id] ? `<select class="st-sel" data-inst="${t.id}">${Object.entries(INSTRUMENTS[t.id]).map(([k, l]) => `<option value="${k}"${(st.inst[t.id] || 'kit') === k ? ' selected' : ''}>${l}</option>`).join('')}</select>` : ''}
        </div>`).join('')}`);
      this.$.box.querySelectorAll('[data-vol]').forEach((s) => {
        s.addEventListener('pointerdown', () => this.snapshot());
        s.addEventListener('input', () => { st.tracks[s.dataset.vol].vol = +s.value; this.after(false); });
      });
      this.$.box.querySelectorAll('[data-mute]').forEach((b) => b.addEventListener('click', () => { this.snapshot(); const t = st.tracks[b.dataset.mute]; t.on = !t.on; this.after(true); this.sheetMix(); }));
      this.$.box.querySelectorAll('[data-inst]').forEach((s) => s.addEventListener('change', () => { this.snapshot(); st.inst[s.dataset.inst] = s.value; this.after(false); this.ensureKit(); this.preview(s.dataset.inst, [0, 0.85, 2]); }));
    }
    slider(k, label, v, min, max, step, fmt) {
      this._fmt = this._fmt || {}; this._fmt[k] = fmt;
      return `<div class="st-sl"><label>${label}</label><input type="range" min="${min}" max="${max}" step="${step}" value="${v}" data-fx="${k}" aria-label="${label}"><output data-out="${k}">${fmt(v)}</output></div>`;
    }
    wireSliders(set) {
      this.$.box.querySelectorAll('[data-fx]').forEach((s) => {
        s.addEventListener('pointerdown', () => this.snapshot());
        s.addEventListener('input', () => { const v = +s.value; set(s.dataset.fx, v); this.$.box.querySelector(`[data-out="${s.dataset.fx}"]`).textContent = this._fmt[s.dataset.fx](v); this.after(false); });
      });
    }

    // ---------- audio
    ctx() {
      if (!this._ctx) { const AC = window.AudioContext || window.webkitAudioContext; this._ctx = new AC({ latencyHint: 'interactive' }); }
      return this._ctx;
    }
    async ensureAudio() {
      const ctx = this.ctx();
      if (ctx.state === 'suspended') { try { await ctx.resume(); } catch (e) { /* next gesture */ } }
      if (!this.audio) { this.audio = new StudioAudio(ctx, this.opts.kitBase); this.audio.applyMix(this.st); this.audio.applyFx(this.st, 60 / this.st.bpm); }
      await this.ensureKit();
      return this.audio;
    }
    async ensureKit() {
      if (!this.audio) return;
      const key = this.st.kit + '|' + JSON.stringify(this.st.inst);
      if (this._kitKey === key) return;
      try { await this.audio.A.loadSong(samplesFor(this.st)); this._kitKey = key; } catch (e) { console.warn(e); this.toast('Could not load the sounds. Check your connection.'); }
    }
    playCell(tr, cell, t, dur) {
      if (!this.audio || !cell) return;
      const kit = kitSounds(this.st.kit), T = TR[tr];
      const variant = T.kind === 'var' ? cell[0] : 0;
      const vel = T.kind === 'drum' ? cell : cell[1];
      this.audio.A.hit(specFor(this.st, kit, tr, variant), noteFor(this.st, kit, tr, cell), t, vel, dur);
    }
    async preview(tr, cell) {
      if (!cell) return;
      await this.ensureAudio();
      const res = this.st.tracks[tr].res, stepDur = (60 / this.st.bpm) * 4 / res;
      this.playCell(tr, cell, this.audio.ctx.currentTime + 0.005, (TR[tr].kind === 'mel' ? (cell[2] || 1) : 1) * stepDur);
    }
    async toggle() {
      if (this.playing) {
        this.playing = false; this.rec = false; clearInterval(this.timer); cancelAnimationFrame(this.raf);
        if (this.audio) { this.audio.A.cut('808', this.audio.ctx.currentTime); this.audio.A.cut('reese', this.audio.ctx.currentTime); this.audio.A.cut('sub', this.audio.ctx.currentTime); }
        this.paintTransport(); this.clearPh(); return;
      }
      await this.ensureAudio();
      const ctx = this.audio.ctx;
      this.playing = true; this.tickN = 0; this.barStart = ctx.currentTime + 0.08; this.nextTick = this.barStart; this.queue = [];
      this.paintTransport();
      this.timer = setInterval(() => this.schedule(), 20); this.schedule();
      const loop = () => { if (!this.playing) return; this.frame(); this.raf = requestAnimationFrame(loop); };
      this.raf = requestAnimationFrame(loop);
    }
    nextBank() {
      if (!this.st.chain) return this.st.bank;
      for (let k = 1; k <= 4; k++) { const i = (this.st.bank + k) % 4; if (!this.bankEmpty(i)) return i; }
      return this.st.bank;
    }
    schedule() {
      const ctx = this.audio.ctx, st = this.st, horizon = ctx.currentTime + 0.12;
      const spb = 60 / st.bpm, tick = spb / 8;
      while (this.nextTick < horizon) {
        const k = this.tickN % TICKS;
        if (k === 0 && this.tickN > 0) {
          const nb = this.nextBank();
          if (nb !== st.bank) { st.bank = nb; this.needGrid = true; }
          if (this.rec && this.recClear) { this.recClear = false; this.clearArmed(); }
        }
        if (k === 0) this.barT = this.nextTick;
        const sw = (k % 4 === 2) ? st.swing * tick * 2 : 0; // offbeat 16ths
        const t = this.nextTick + sw, bank = st.banks[st.bank];
        TRACKS.forEach((tr) => {
          const ts = st.tracks[tr.id]; const per = TICKS / ts.res;
          if (k % per) return;
          const i = k / per, cell = bank[tr.id][i];
          if (cell && ts.on) this.playCell(tr.id, cell, t, (tr.kind === 'mel' ? (cell[2] || 1) : 1) * per * tick * 0.98);
        });
        if (this.click && k % 8 === 0) this.blip(this.nextTick, k === 0);
        this.queue.push({ t: this.nextTick, k, bank: st.bank });
        this.nextTick += tick; this.tickN++;
      }
      this.audio.applyFx(st, spb);
    }
    blip(t, accent) {
      const c = this.audio.ctx, o = c.createOscillator(), g = c.createGain();
      o.frequency.value = accent ? 1760 : 1175; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(accent ? 0.35 : 0.22, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(g); g.connect(this.audio.A.fxBus); o.start(t); o.stop(t + 0.06);
    }
    clearArmed() {
      const b = this.st.banks[this.st.bank];
      const ids = this.arm === 'drums' ? ['kick', 'snare', 'hat', 'perc', 'fx'] : [this.arm];
      ids.forEach((id) => { b[id] = blankCells(this.st.tracks[id].res); });
      this.needGrid = true;
    }
    frame() {
      const now = this.audio.ctx.currentTime - (this.audio.ctx.outputLatency || 0);
      let cur = null;
      while (this.queue.length && this.queue[0].t <= now) cur = this.queue.shift();
      if (this.needGrid) { this.needGrid = false; this.paintGrid(); this.paintTransport(); }
      if (!cur) return;
      if (this.lastPh === cur.k) return;
      this.lastPh = cur.k;
      this.root.querySelectorAll('.st-c.ph').forEach((c) => c.classList.remove('ph'));
      TRACKS.forEach((tr) => {
        const res = this.st.tracks[tr.id].res, per = TICKS / res;
        const row = this.$.grid.querySelector(`[data-row="${tr.id}"] .cells`);
        const el = row && row.children[Math.floor(cur.k / per)]; if (el) el.classList.add('ph');
      });
    }
    clearPh() { this.root.querySelectorAll('.st-c.ph').forEach((c) => c.classList.remove('ph')); }

    // ---------- pads + live recording
    async padHit(pi) {
      const m = this.padMap && this.padMap[pi]; if (!m) return;
      await this.ensureAudio();
      const ctx = this.audio.ctx, st = this.st, T = TR[m.tr];
      const cell = T.kind === 'drum' ? 1 : T.kind === 'var' ? [m.v, 0.9] : [m.deg, 0.9, m.tr === 'pad' ? 1 : 1];
      const res = st.tracks[m.tr].res, stepDur = (60 / st.bpm) * 4 / res;
      this.playCell(m.tr, cell, ctx.currentTime, (T.kind === 'mel' ? (m.tr === 'pad' ? 1.5 : 1) : 1) * stepDur);
      if (T.kind === 'mel') (this.lastDeg = this.lastDeg || {})[m.tr] = m.deg;
      if (!(this.rec && this.playing)) return;
      // where in the bar was the hit (heard time)?
      const barLen = (60 / st.bpm) * 4;
      const heard = ctx.currentTime - (ctx.outputLatency || 0) - 0.01;
      const pos = ((heard - this.barT) / barLen) % 1;
      const x = (pos < 0 ? pos + 1 : pos) * res;
      const i = (this.quant ? Math.round(x) : Math.floor(x)) % res;
      const b = st.banks[st.bank];
      if (!b[m.tr][i] || this.ovr || true) b[m.tr][i] = cell;
      this.needGrid = true; this.save();
    }

    // ---------- export WAV
    async exportWav(btn) {
      const st = this.st, spb = 60 / st.bpm, barLen = spb * 4;
      const banks = st.chain ? [0, 1, 2, 3].filter((i) => !this.bankEmpty(i)) : [st.bank];
      const loops = Math.max(2, Math.ceil(16 / banks.length)); // ~16 bars
      const bars = []; for (let k = 0; k < loops; k++) banks.forEach((b) => bars.push(b));
      const sr = 44100, OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (btn) { btn.disabled = true; btn.textContent = 'RENDERING…'; }
      try {
        const ctx = new OAC(2, Math.ceil(sr * (bars.length * barLen + 3)), sr);
        const au = new StudioAudio(ctx, this.opts.kitBase);
        au.applyMix(st); au.applyFx(st, spb);
        await au.A.loadSong(samplesFor(st));
        const saveAudio = this.audio; this.audio = au;
        const tick = spb / 8;
        bars.forEach((bi, n) => {
          const t0 = 0.1 + n * barLen, bank = st.banks[bi];
          for (let k = 0; k < TICKS; k++) {
            const sw = (k % 4 === 2) ? st.swing * tick * 2 : 0;
            TRACKS.forEach((tr) => {
              const ts = st.tracks[tr.id], per = TICKS / ts.res; if (k % per) return;
              const cell = bank[tr.id][k / per];
              if (cell && ts.on) this.playCell(tr.id, cell, t0 + k * tick + sw, (tr.kind === 'mel' ? (cell[2] || 1) : 1) * per * tick * 0.98);
            });
          }
        });
        this.audio = saveAudio;
        const buf = await ctx.startRendering();
        const blob = wavBlob(buf);
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `beatbots-${(st.name || 'beat').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${st.bpm}bpm.wav`;
        document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
        this.lastWav = { seconds: buf.duration, peak: peakOf(buf) };
        this.toast('WAV exported (' + Math.round(buf.duration) + 's)');
      } catch (e) { console.warn(e); this.toast('Export failed: ' + e.message); }
      if (btn) { btn.disabled = false; btn.textContent = 'EXPORT WAV'; }
    }

    // ---------- send to Beat Battle
    toBattleSong() {
      const st = this.st, kit = kitSounds(st.kit);
      const used = [0, 1, 2, 3].filter((i) => !this.bankEmpty(i));
      if (!used.length) throw new Error('Make a beat first');
      const has = (id) => used.some((i) => st.banks[i][id].some(Boolean));
      if (!has('kick') && !has('snare')) throw new Error('Add some kick or snare hits first');
      const inst = {
        kick: Object.assign({}, kit.kick), snare: Object.assign({}, kit.snare), hat: Object.assign({}, kit.hat),
        p0: kit.perc[0], p1: kit.perc[1], p2: kit.perc[2], f0: kit.fx[0], f1: kit.fx[1], f2: kit.fx[2],
        bass: specFor(st, kit, 'bass'), keys: specFor(st, kit, 'chords'), pad: specFor(st, kit, 'pad'), lead: specFor(st, kit, 'lead'),
      };
      Object.values(inst).forEach((v) => { delete v.bus; });
      // most-used bass notes / chords become the 4 bass and 4 chord pads
      const count = (id, toKey) => { const m = new Map(); used.forEach((i) => st.banks[i][id].forEach((c) => { if (c) { const k = toKey(c); m.set(k, (m.get(k) || 0) + 1); } })); return [...m.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]); };
      const bassNotes = count('bass', (c) => degMidi(st, 24, c[0])).slice(0, 4);
      const chordDegs = count('chords', (c) => c[0]).slice(0, 4);
      while (bassNotes.length < 4) bassNotes.push(degMidi(st, 24, [0, 4, 3, 5][bassNotes.length]));
      while (chordDegs.length < 4) chordDegs.push([0, 5, 3, 4][chordDegs.length]);
      const nearest = (arr, v) => arr.reduce((b, x) => (Math.abs(x - v) < Math.abs(b - v) ? x : b), arr[0]);
      const pads = {
        hat: { label: 'HAT', inst: 'hat' }, shk: { label: kit.percLabels[1], inst: 'p1' },
        stab: { label: kit.fxLabels[1], inst: 'f1', note: kit.fxNotes[1] == null ? undefined : kit.fxNotes[1] }, crash: { label: kit.fxLabels[0], inst: 'f0' },
        kick: { label: 'KICK', inst: 'kick' }, snare: { label: 'SNARE', inst: 'snare' },
        clap: { label: kit.percLabels[0], inst: 'p0' }, ohat: { label: kit.percLabels[2], inst: 'p2' },
      };
      chordDegs.forEach((d, k) => { pads['c' + (k + 1)] = { label: degLabel(st, 48, d).replace(/-?\d+$/, '') + (scaleOf(st).length >= 7 ? ' ' + ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii'][((d % 7) + 7) % 7] : ''), inst: 'keys', note: chordMidi(st, 48, d) }; });
      bassNotes.forEach((n, k) => { pads['b' + (k + 1)] = { label: 'BASS ' + NOTE_NAMES[((n % 12) + 12) % 12], inst: 'bass', note: n }; });
      const ch = (v) => (v > 0.9 ? 'X' : v > 0.6 ? 'x' : 'o');
      const to16 = (cells, res) => { const out = new Array(16).fill(null); cells.forEach((c, i) => { if (!c) return; const j = Math.floor((i * 16) / res); if (!out[j]) out[j] = { c, len: res < 16 ? (16 / res) * (c[2] || 1) : (c[2] || 1) * (16 / res) }; }); return out; };
      const strOf = (slots, filter) => { let s = ''; let tie = 0; for (let i = 0; i < 16; i++) { const x = slots[i]; if (x && filter(x.c)) { s += ch(Array.isArray(x.c) ? x.c[1] : x.c); tie = Math.max(0, Math.round(x.len) - 1); } else if (tie > 0) { s += '='; tie--; } else s += '.'; } return s; };
      const parts = {}, layers = { lead: { inst: 'lead', parts: {} }, pad: { inst: 'pad', parts: {} } };
      const barOf = (bi) => {
        const b = st.banks[bi], bar = {};
        const add = (role, str) => { if (/[Xxo]/.test(str)) bar[role] = str; };
        ['kick', 'snare', 'hat'].forEach((id) => { if (st.tracks[id].on) add(id, strOf(to16(b[id].map((v) => v || 0), st.tracks[id].res), () => true)); });
        if (st.tracks.perc.on) { const sl = to16(b.perc, st.tracks.perc.res); add('clap', strOf(sl, (c) => c[0] === 0)); add('shk', strOf(sl, (c) => c[0] === 1)); add('ohat', strOf(sl, (c) => c[0] === 2)); }
        if (st.tracks.fx.on) { const sl = to16(b.fx, st.tracks.fx.res); add('crash', strOf(sl, (c) => c[0] !== 1)); add('stab', strOf(sl, (c) => c[0] === 1)); }
        if (st.tracks.bass.on) { const sl = to16(b.bass, st.tracks.bass.res); bassNotes.forEach((n, k) => add('b' + (k + 1), strOf(sl, (c) => nearest(bassNotes, degMidi(st, 24, c[0])) === n))); }
        if (st.tracks.chords.on) { const sl = to16(b.chords, st.tracks.chords.res); chordDegs.forEach((d, k) => add('c' + (k + 1), strOf(sl, (c) => nearest(chordDegs, c[0]) === d))); }
        return bar;
      };
      const layerBar = (bi, id, base, chord) => {
        const res = st.tracks[id].res, f = 16 / res;
        if (!st.tracks[id].on) return [];
        return st.banks[bi][id].map((c, i) => (c ? { s: i * f, n: chord ? chordMidi(st, base, c[0]) : degMidi(st, base, c[0]), v: c[1], l: (c[2] || 1) * f } : null)).filter(Boolean);
      };
      used.forEach((bi) => {
        const name = 'P' + bi, bar = barOf(bi);
        parts[name] = [bar, bar];
        layers.lead.parts[name] = [layerBar(bi, 'lead', 60), layerBar(bi, 'lead', 60)];
        layers.pad.parts[name] = [layerBar(bi, 'pad', 48, true), layerBar(bi, 'pad', 48, true)];
      });
      const first = st.banks[used[0]];
      const introHat = strOf(to16(first.hat.map((v) => v || 0), st.tracks.hat.res), () => true);
      parts.intro = [{ hat: /[Xxo]/.test(introHat) ? introHat : 'x.x.x.x.x.x.x.x.' }, { hat: /[Xxo]/.test(introHat) ? introHat : 'x.x.x.x.x.x.x.x.', snare: '........o.o.o.xX' }];
      parts.outro = [{ kick: 'X...............', crash: 'X...............' }];
      layers.pad.parts.intro = [layerBar(used[0], 'pad', 48, true), layerBar(used[0], 'pad', 48, true)];
      const order = []; while (order.length < 6) used.forEach((bi) => { if (order.length < 6) order.push('P' + bi); });
      const id = 'studio-' + (st.name || 'beat').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24) + '-' + Date.now().toString(36);
      return { id, custom: true, title: (st.name || 'My Beat').slice(0, 32), clan: st.kit, bpm: st.bpm, swing: st.swing, inst, pads, parts, order, layers: [layers.lead, layers.pad] };
    }
    sendToBattle() {
      let song;
      try { song = this.toBattleSong(); PB.saveCustomSong(song); } catch (e) { this.toast(e.message); return; }
      if (this.playing) this.toggle();
      this.toast('Sent! Opening Beat Battle…');
      setTimeout(() => { location.href = '/battle?song=' + encodeURIComponent(song.id) + '&clan=' + encodeURIComponent(this.st.kit); }, 500);
    }

    toast(msg) { const t = this.$.toast; t.textContent = msg; t.classList.add('show'); clearTimeout(this._tt); this._tt = setTimeout(() => t.classList.remove('show'), 2600); }
  }

  function wavBlob(buf) {
    const ch = 2, sr = buf.sampleRate, n = buf.length, L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
    const data = new DataView(new ArrayBuffer(44 + n * 4));
    const w = (o, s) => { for (let i = 0; i < s.length; i++) data.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); data.setUint32(4, 36 + n * 4, true); w(8, 'WAVEfmt '); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, ch, true);
    data.setUint32(24, sr, true); data.setUint32(28, sr * 4, true); data.setUint16(32, 4, true); data.setUint16(34, 16, true); w(36, 'data'); data.setUint32(40, n * 4, true);
    let o = 44;
    for (let i = 0; i < n; i++) { data.setInt16(o, Math.max(-1, Math.min(1, L[i])) * 32767, true); data.setInt16(o + 2, Math.max(-1, Math.min(1, R[i])) * 32767, true); o += 4; }
    return new Blob([data], { type: 'audio/wav' });
  }
  function peakOf(buf) { let p = 0; for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i += 7) p = Math.max(p, Math.abs(d[i])); } return p; }

  let instance = null;
  window.BBStudio = {
    SCALES, TRACKS, presetFromSong, randomTrack, degMidi, chordMidi, scaleOf,
    mount(root, opts) { instance = new Studio(root, opts); return instance; },
    get studio() { return instance; },
  };
})();
