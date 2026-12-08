#!/usr/bin/env python3
"""BeatBots Sound Forge v2: designs every clan kit and the shared melodic instruments.

v1 (tools/build_kits.py) copied raw one-shots. v2 *designs* each sound: layers recorded hits with
synthesized bodies and clicks, then runs a per-clan character chain (drive, sampler grit, tape,
room, transient punch) and loudness-matches the results.

Sources (all redistributable, every output file is credited in its folder's LICENSE.txt):
  808  TR-808 set by Michael Fischer (1994), no licensing restrictions (npm @fluid-music/tr-808, ISC)
  vc   Versilian Community Sample Library (VCSL), CC0 1.0      github.com/sgossner/VCSL
  obx  CC0 OB-Xf multisamples (renders of CC0 OB-Xf patches)    github.com/User1362/cc0-obxf-multisamples
  syn  synthesized here by this script (BeatBots original, CC0)
  bb   Ben Burnes "2HTC Samples Vol 4" (percussion recorded by Mark Powers), CC0 — via
       github.com/lavenderdotpet/CC0-Public-Domain-Sounds
  ken  Kenney "Impact Sounds" (kenney.nl), CC0 — same repo
  pds  Public-domain synth multisamples by Modular Samples (github.com/publicsamples: Roland JX-3P,
       DSI Tetra, Concertmate MG1), released under the Unlicense — audio from each repo's release zip

Usage: sound_forge.py <tr808 package dir> <vcsl checkout> <obx checkout> <site-src/kits> [<v3 sources dir>]
File names stay the same as v1, so the game, kit.json and the Studio keep working.
"""
import json
import os
import subprocess
import sys
import wave

import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve

T808, VCSL, OBX, OUT = sys.argv[1:5]
V3 = sys.argv[5] if len(sys.argv) > 5 else os.path.join(os.path.dirname(OBX), 'v3')
CC0S = os.path.join(V3, 'cc0-public-domain-sounds')
SR = 44100
MEL_SR = 32000  # melodic multisamples: synth content, smaller files
rng = np.random.default_rng(5150)

# ------------------------------------------------------------------------------------------ io

def load(path, sr=SR, mono=True):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1' if mono else '2', '-ar', str(sr),
                          '-f', 'f32le', '-'], check=True, capture_output=True).stdout
    x = np.frombuffer(raw, dtype=np.float32).copy()
    return x if mono else x.reshape(-1, 2).T.copy()


def write(path, x, sr=SR):
    x = np.atleast_2d(x)
    pcm = (np.clip(x.T, -1, 1) * 32767).astype('<i2')
    with wave.open(path, 'wb') as w:
        w.setnchannels(x.shape[0]); w.setsampwidth(2); w.setframerate(sr); w.writeframes(pcm.tobytes())


def s808(rel): return ('808', os.path.join(T808, 'TR808WAV', rel))


V = {'clap': 'Idiophones/Struck Idiophones/Claps', 'cow': 'Idiophones/Struck Idiophones/Cowbells',
     'gong': 'Idiophones/Struck Idiophones/Gong 1', 'anvil': 'Idiophones/Struck Idiophones/Anvil',
     'brake': 'Idiophones/Struck Idiophones/Brake Drum', 'hh': 'Idiophones/Struck Idiophones/Hi-Hat Cymbal',
     'shk': 'Idiophones/Struck Idiophones/Shaker, Small', 'wood': 'Idiophones/Struck Idiophones/Woodblock',
     'slit': 'Idiophones/Struck Idiophones/Slit Drum', 'clv': 'Idiophones/Struck Idiophones/Claves',
     'tamb': 'Idiophones/Struck Idiophones/Tambourine 1', 'bongo': 'Membranophones/Struck Membranophones/Bongos',
     'conga': 'Membranophones/Struck Membranophones/Conga', 'darb': 'Membranophones/Struck Membranophones/Darbuka',
     'frame': 'Membranophones/Struck Membranophones/Frame Drum',
     'snare': 'Membranophones/Struck Membranophones/Snare Drum, Modern 1',
     'rope': 'Membranophones/Struck Membranophones/Snare Drum, Rope Tension',
     'tom': 'Membranophones/Struck Membranophones/Tom 1', 'bd1': 'Membranophones/Struck Membranophones/Bass Drum 1',
     'bd2': 'Membranophones/Struck Membranophones/Bass Drum 2'}


def vc(folder, name): return ('vc', os.path.join(VCSL, V[folder], name))


def bb(name):
    for d in ('BB_2HTC Samples Vol 4/Drums', 'BB_2HTC Samples Vol 4 Addendum/Drums', 'BB_2HTC Samples Vol 4/Weird'):
        f = os.path.join(CC0S, d, name + '.wav')
        if os.path.exists(f): return ('bb', f)
    raise FileNotFoundError(name)


def ken(name):
    for d in ('kenney_impactsounds/Audio', 'sci-fi-sounds/Audio'):
        f = os.path.join(CC0S, d, name + '.ogg')
        if os.path.exists(f): return ('ken', f)
    raise FileNotFoundError(name)


_cache = {}


def src(spec):
    if spec not in _cache:
        x = load(spec[1])
        pk = np.max(np.abs(x)) or 1
        idx = np.nonzero(np.abs(x) > pk * 10 ** (-45 / 20))[0]
        x = x[max(0, idx[0] - 22):]  # onset-aligned (0.5 ms pre-roll)
        _cache[spec] = x / pk
    return _cache[spec].copy()


# ------------------------------------------------------------------------------------------ dsp

def t_(n): return np.arange(n) / SR
def n_(sec): return int(sec * SR)


def filt(x, kind, f, order=2):
    if kind == 'bp':
        sos = butter(order, [f[0] / (SR / 2), min(f[1] / (SR / 2), 0.99)], 'bandpass', output='sos')
    else:
        sos = butter(order, min(f / (SR / 2), 0.99), {'lp': 'lowpass', 'hp': 'highpass'}[kind], output='sos')
    return sosfilt(sos, x)


def shelf(x, f, db, kind='low'):
    """Shelf by splitting bands (keeps it simple and phase-safe enough for one-shots)."""
    g = 10 ** (db / 20) - 1
    band = filt(x, 'lp' if kind == 'low' else 'hp', f)
    return x + g * band


def drive(x, amt):
    if amt <= 0: return x
    return np.tanh(amt * x) / np.tanh(amt)


def fold(x, amt):  # wavefolder for metallic grit
    return np.sin(amt * np.pi / 2 * x) / np.sin(amt * np.pi / 2) if amt > 0 else x


def crush(x, bits=12, rate=26040):
    """Sampler grit: sample-and-hold to `rate`, quantise to `bits` (an SP-style 12-bit, 26 kHz feel)."""
    step = SR / rate
    idx = (np.floor(np.arange(len(x)) / step) * step).astype(int)
    y = x[np.clip(idx, 0, len(x) - 1)]
    q = 2 ** (bits - 1)
    y = np.round(y * q) / q
    return filt(y, 'lp', rate * 0.45, 4)


def env(n, a=0.0005, d=0.2, curve=1.0):
    t = t_(n)
    e = np.minimum(1, t / max(a, 1e-6)) * np.exp(-np.maximum(0, t - a) / max(d, 1e-6)) ** curve
    return e


def sweep_sine(dur, f0, f1, tau, phase_harm=0.0):
    t = t_(n_(dur))
    f = f1 + (f0 - f1) * np.exp(-t / tau)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(ph) + phase_harm * np.sin(2 * ph)


def noise(dur): return rng.standard_normal(n_(dur)) * 0.5


def room(x, size=0.25, mix=0.2, damp=6000):
    n = n_(size)
    ir = rng.standard_normal(n) * np.exp(-t_(n) / (size / 5))
    ir = filt(ir, 'lp', damp); ir[0] = 0
    ir /= np.sqrt(np.sum(ir ** 2)) or 1
    wet = fftconvolve(x, ir)
    out = np.concatenate([x, np.zeros(len(wet) - len(x))])
    return out + mix * wet


def punch(x, amt=0.5, ms=12):
    """Transient shaper: boost the first `ms` of the hit."""
    n = min(len(x), int(ms / 1000 * SR))
    g = np.ones(len(x)); g[:n] += amt * np.linspace(1, 0, n) ** 1.5
    return x * g


def comp(x, thr_db=-14, ratio=4, att=0.002, rel=0.06, makeup=True):
    a, r = np.exp(-1 / (att * SR)), np.exp(-1 / (rel * SR))
    lvl = 0.0; out = np.empty_like(x); thr = 10 ** (thr_db / 20)
    for i, s in enumerate(np.abs(x)):
        lvl = a * lvl + (1 - a) * s if s > lvl else r * lvl + (1 - r) * s
        out[i] = (thr * (lvl / thr) ** (1 / ratio)) / lvl if lvl > thr else 1.0
    y = x * out
    return y / (np.max(np.abs(y)) or 1) * np.max(np.abs(x)) if makeup else y


def tune(x, semis):
    if not semis: return x
    r = 2 ** (semis / 12)
    i = np.arange(0, len(x) - 1, r)
    return np.interp(i, np.arange(len(x)), x)


def mix(*layers):
    """layers: (signal, gain[, offset_sec])"""
    n = max(len(l[0]) + n_(l[2] if len(l) > 2 else 0) for l in layers)
    out = np.zeros(n)
    for l in layers:
        o = n_(l[2] if len(l) > 2 else 0); out[o:o + len(l[0])] += l[1] * l[0]
    return out


def finish(x, maxlen, fade=0.03, peak_db=-1.0):
    x = np.asarray(x, dtype=np.float64)[: n_(maxlen)]
    pk = np.max(np.abs(x)) or 1
    idx = np.nonzero(np.abs(x) > pk * 10 ** (-60 / 20))[0]
    x = x[: idx[-1] + 1]
    f = min(len(x) // 5, n_(fade))
    if f > 0: x[-f:] *= np.linspace(1, 0, f) ** 2
    d = n_(0.0004); x[:d] *= np.linspace(0, 1, d)
    x -= np.mean(x[: min(len(x), n_(0.05))]) * 0  # (no DC shift on one-shots)
    x = filt(x, 'hp', 18)
    return x / (np.max(np.abs(x)) or 1) * 10 ** (peak_db / 20)


# ------------------------------------------------------------------------------------------ voices (synth)

def kick_synth(f0=160, f1=48, tau=0.045, dur=0.6, decay=0.32, click=0.5, harm=0.15):
    body = sweep_sine(dur, f0, f1, tau, harm) * env(n_(dur), 0.001, decay)
    clk = filt(noise(0.012), 'bp', (1500, 7000)) * env(n_(0.012), 0.0002, 0.003)
    return mix((body, 1.0), (clk, click))


def bass808(midi=31, dur=2.2, drive_amt=1.8, glide=0.035):
    f1 = 440 * 2 ** ((midi - 69) / 12)
    x = sweep_sine(dur, f1 * 2.2, f1, glide) * env(n_(dur), 0.002, 0.9)
    x = drive(x, drive_amt)
    return filt(x, 'lp', 2400)


def snare_synth(tone=185, dur=0.35, nmix=0.8, ndecay=0.11):
    body = sweep_sine(dur, tone * 1.6, tone, 0.012) * env(n_(dur), 0.0005, 0.06)
    nz = filt(noise(dur), 'bp', (1200, 9000)) * env(n_(dur), 0.0005, ndecay)
    return mix((body, 0.7), (nz, nmix))


def clap_synth(dur=0.45, bursts=4, gap=0.0105, tail=0.16, band=(900, 2600)):
    nz = filt(noise(dur), 'bp', band, 2)
    t = t_(len(nz)); e = np.zeros(len(nz))
    for k in range(bursts):
        o = k * gap; e += (t >= o) * np.exp(-np.maximum(0, t - o) / 0.006) * (0.85 if k < bursts - 1 else 1)
    e += (t >= gap * (bursts - 1)) * np.exp(-np.maximum(0, t - gap * (bursts - 1)) / tail) * 0.6
    return nz * e


def hat_808(dur=0.09, decay=0.035, tone=1.0, band=(7000, 12000)):
    """TR-808 style: six detuned square waves through a band-pass."""
    t = t_(n_(dur)); freqs = np.array([205.3, 304.4, 369.6, 522.7, 540.0, 800.0]) * tone
    sq = sum(np.sign(np.sin(2 * np.pi * f * t + rng.uniform(0, 6.28))) for f in freqs) / 6
    sq = filt(sq, 'bp', band, 2) + 0.25 * filt(noise(dur), 'hp', 9000)
    return sq * env(len(t), 0.0003, decay)


def metal_ring(dur=0.6, freqs=(523, 1187, 1873, 2711), decay=0.18):
    t = t_(n_(dur))
    return sum(np.sin(2 * np.pi * f * t) * np.exp(-t / (decay * (1.2 - i * 0.2))) for i, f in enumerate(freqs)) / len(freqs)


def stutter(x, slices=3, slice_ms=28, decay=0.75):
    """Glitch ratchet: repeat the attack a few times then let the hit ring."""
    n = int(slice_ms / 1000 * SR); head = x[:n] * np.linspace(1, 0.3, n)
    parts = [head * decay ** k for k in range(slices)]
    return np.concatenate(parts + [x])


# ------------------------------------------------------------------------------------------ clan characters

def chain_bboy(x, kind):  # dusty SP-style boom-bap: punch, grit, rolled-off top
    if kind in ('kick', 'snare', 'clap', 'rim', 'hat', 'ohat', 'perc', 'tom'):
        x = crush(drive(x, 1.6), 12, 26040)
    return filt(x, 'lp', 11500 if kind in ('hat', 'ohat', 'shaker') else 9000)


def chain_dub(x, kind):  # sound-system: clean subs, big round snares, crisp tops
    if kind in ('snare', 'clap'): x = room(x, 0.35, 0.28, 5000)
    if kind == 'kick': x = shelf(x, 90, 3)
    return drive(x, 0.8)


def chain_alchemist(x, kind):  # warm live room on tape
    x = room(x, 0.22, 0.22 if kind not in ('kick', 'bass') else 0.08, 7000)
    x = drive(shelf(x, 9000, -3, 'high'), 1.3)
    return x


def chain_industrial(x, kind):  # foundry: hard drive, folded metal, bright clang
    amt = {'kick': 3.5, 'snare': 4.0, 'clap': 3.0, 'hat': 2.0, 'ohat': 2.0, 'perc': 2.5, 'rim': 2.5, 'tom': 3.0}.get(kind, 1.5)
    x = drive(x, amt)
    if kind in ('snare', 'perc', 'rim'): x = 0.7 * x + 0.3 * fold(x, 1.6)
    if kind in ('hat', 'ohat'): x = crush(x, 10, 30000)
    return x


def chain_biomech(x, kind):  # organic skins, a little air, glitch on the tom
    x = drive(x, 1.1)
    if kind in ('snare', 'rim', 'perc', 'tom'): x = room(x, 0.3, 0.18, 8000)
    return x


CHAINS = {'bboy': chain_bboy, 'dub': chain_dub, 'alchemist': chain_alchemist, 'industrial': chain_industrial, 'biomech': chain_biomech}
MAXLEN = {'kick': 1.0, 'kick_long': 1.5, 'snare': 0.6, 'clap': 0.55, 'rim': 0.3, 'hat': 0.25, 'ohat': 0.8,
          'shaker': 0.45, 'perc': 0.7, 'bass': 2.2, 'tom': 0.9, 'fx': 2.2, 'gong': 6.0}

# ------------------------------------------------------------------------------------------ recipes
# Each recipe returns (signal, kind, [credit keys]). `L` = loaded source, `S` = synth.

R = {}


def recipe(clan, fname, kind, credits):
    def deco(fn):
        R.setdefault(clan, []).append((fname, kind, fn, credits)); return fn
    return deco


# ---- B-BOYS: boom-bap, 92 bpm. Knocking kicks, cracking snares, dusty hats.
@recipe('bboy', 'kick_hard.wav', 'kick', ['bb Project 56 - Chunky Kick', '808 BD/BD2510', 'syn knock'])
def _(): return mix((src(bb('2024-01-03 Project 56 - Chunky Kick')), 0.7), (src(s808('BD/BD2510.WAV')), 0.45), (kick_synth(150, 52, 0.04, 0.5, 0.2, 0.5, 0.25), 0.6))
@recipe('bboy', 'kick_punch.wav', 'kick', ['vc Bass Drum 1', 'syn knock'])
def _(): return mix((src(vc('bd1', 'BDrumNew_hit_v7_rr1_Sum.wav')), 0.7), (kick_synth(130, 50, 0.05, 0.5, 0.22, 0.4), 0.7))
@recipe('bboy', 'kick_sub.wav', 'kick_long', ['808 BD/BD0075'])
def _(): return src(s808('BD/BD0075.WAV'))
@recipe('bboy', 'snare_crisp.wav', 'snare', ['bb Triskaidekaphilia - Acoustic Snare', 'vc Snare Modern 1', '808 CP'])
def _(): return punch(mix((src(bb('2023-07-14 Triskaidekaphilia - Acoustic Snare')), 0.8), (src(vc('snare', 'Snare2_HitSN_v7_rr1_Mid.wav')), 0.5), (src(s808('CP/CP.WAV')), 0.3, 0.003)), 0.6)
@recipe('bboy', 'snare_clap.wav', 'clap', ['bb Life Debt - Snappy Clap', 'vc Claps'])
def _(): return mix((src(bb('2022-10-23 Life Debt - Snappy Clap')), 0.75), (src(vc('clap', 'Clap_rr1.wav')), 0.55))
@recipe('bboy', 'snare_rim.wav', 'rim', ['808 RS'])
def _(): return src(s808('RS/RS.WAV'))
@recipe('bboy', 'hat_closed.wav', 'hat', ['bb Triple-C THICCC - Lil Hat', 'vc Hi-Hat', '808 CH'])
def _(): return mix((src(bb('2022-04-16 Triple-C THICCC - Lil Hat')), 0.6), (src(vc('hh', 'HiHat_HitC_v3_rr1_Mid.wav')), 0.5), (src(s808('CH/CH.WAV')), 0.3))
@recipe('bboy', 'hat_open.wav', 'ohat', ['vc Hi-Hat'])
def _(): return src(vc('hh', 'HiHat_HitO_rr1_Mid.wav'))
@recipe('bboy', 'hat_shaker.wav', 'shaker', ['vc Shaker'])
def _(): return src(vc('shk', 'Mid_ShakerHighFaster_Down_rr1.wav'))
@recipe('bboy', 'perc_cowbell.wav', 'perc', ['808 CB'])
def _(): return src(s808('CB/CB.WAV'))
@recipe('bboy', 'perc_bongo.wav', 'perc', ['vc Bongos'])
def _(): return src(vc('bongo', 'BongoH_Hit1_v2_rr1_Mid.wav'))
@recipe('bboy', 'perc_wood.wav', 'perc', ['vc Woodblock'])
def _(): return src(vc('wood', 'wood_click_f_rr1.wav'))
@recipe('bboy', 'glitch_tom.wav', 'tom', ['808 LT'])
def _(): return src(s808('LT/LT50.WAV'))
@recipe('bboy', 'bass_808.wav', 'bass', ['syn 808 (root G1 = MIDI 31)'])
def _(): return bass808(31, 2.2, 2.2)

# ---- DUB OPERATORS: 140 sound-system. Deep clean sub kicks, huge snares, crisp synth hats.
@recipe('dub', 'kick_punch.wav', 'kick_long', ['syn sub kick', '808 BD/BD1050'])
def _(): return mix((kick_synth(120, 44, 0.06, 1.1, 0.42, 0.35, 0.05), 1.0), (src(s808('BD/BD1050.WAV')), 0.3))
@recipe('dub', 'kick_hard.wav', 'kick', ['bb Coding Vibes - Solid Kick', 'syn kick'])
def _(): return mix((src(bb('2023-12-06 Coding Vibes - Solid Kick')), 0.8), (kick_synth(170, 50, 0.035, 0.6, 0.24, 0.4, 0.1), 0.6))
@recipe('dub', 'kick_sub.wav', 'kick_long', ['syn sub'])
def _(): return kick_synth(90, 41, 0.08, 1.4, 0.6, 0.2, 0.0)
@recipe('dub', 'snare_crisp.wav', 'snare', ['bb Propagation - Resonant Snare', 'vc Rope-tension snare', 'syn snare'])
def _(): return mix((src(bb('2023-01-04 Propagation - Resonant Snare')), 0.75), (src(vc('rope', 'Hi/RopeSnare_hi_sn_Main_vl3_rr1.wav')), 0.5), (snare_synth(170, 0.4, 0.7, 0.14), 0.3))
@recipe('dub', 'snare_clap.wav', 'clap', ['bb Seafoam - Resonant Clap', '808 CP', 'syn snare'])
def _(): return mix((src(bb('2023-10-15 Seafoam - Resonant Clap')), 0.7), (src(s808('CP/CP.WAV')), 0.5), (snare_synth(180, 0.4, 0.4, 0.12), 0.35))
@recipe('dub', 'snare_rim.wav', 'rim', ['808 RS'])
def _(): return src(s808('RS/RS.WAV'))
@recipe('dub', 'hat_closed.wav', 'hat', ['syn 808-style hat'])
def _(): return hat_808(0.08, 0.028)
@recipe('dub', 'hat_open.wav', 'ohat', ['syn 808-style hat', '808 OH50'])
def _(): return mix((hat_808(0.7, 0.22, 1.0, (6500, 12500)), 0.8), (src(s808('OH/OH50.WAV')), 0.4))
@recipe('dub', 'hat_shaker.wav', 'shaker', ['808 MA'])
def _(): return src(s808('MA/MA.WAV'))
@recipe('dub', 'perc_claves.wav', 'perc', ['vc Claves'])
def _(): return src(vc('clv', 'Claves1_Hit_v2_rr1_Mid.wav'))
@recipe('dub', 'perc_conga.wav', 'perc', ['vc Conga'])
def _(): return src(vc('conga', 'Conga_HitN_v2_rr1_Sum.wav'))
@recipe('dub', 'perc_wood.wav', 'perc', ['vc Woodblock'])
def _(): return src(vc('wood', 'wood_click_mp.wav'))
@recipe('dub', 'glitch_tom.wav', 'tom', ['808 LT'])
def _(): return src(s808('LT/LT75.WAV'))
@recipe('dub', 'bass_808.wav', 'bass', ['syn 808 (root G1 = MIDI 31)'])
def _(): return bass808(31, 2.2, 1.2, 0.02)

# ---- ALCHEMISTS: live-room soul. Real drums, tape warmth.
@recipe('alchemist', 'kick_punch.wav', 'kick', ['bb Cafe Sunset - Chunky Kick', 'vc Bass Drum 1', 'syn sub'])
def _(): return mix((src(bb('2022-04-13 Cafe Sunset - Chunky Kick')), 0.75), (src(vc('bd1', 'BDrumNew_hit_v5_rr1_Sum.wav')), 0.55), (kick_synth(110, 50, 0.04, 0.45, 0.2, 0.0), 0.35))
@recipe('alchemist', 'kick_hard.wav', 'kick', ['vc Bass Drum 2', '808 BD5010'])
def _(): return mix((src(vc('bd2', 'bassdrum_hit_f.wav')), 0.8), (src(s808('BD/BD5010.WAV')), 0.4))
@recipe('alchemist', 'kick_sub.wav', 'kick_long', ['808 BD0050'])
def _(): return src(s808('BD/BD0050.WAV'))
@recipe('alchemist', 'snare_crisp.wav', 'snare', ['bb Cafe Sunset - Snare', 'vc Snare Modern 1'])
def _(): return punch(mix((src(bb('2022-04-13 Cafe Sunset - Snare')), 0.8), (src(vc('snare', 'Snare2_HitNS_v5_rr1_Mid.wav')), 0.6)), 0.35)
@recipe('alchemist', 'snare_clap.wav', 'clap', ['vc Claps'])
def _(): return mix((src(vc('clap', 'Clap_rr3.wav')), 0.9), (src(vc('clap', 'Clap_rr1.wav')), 0.5, 0.004))
@recipe('alchemist', 'snare_rim.wav', 'rim', ['bb Rim Snare', 'vc Claves'])
def _(): return mix((src(bb("2022-06-29 I Have Opinions About Pizza, So Let's Talk About Them For the Next Thirty Minutes - Rim Snare")), 0.85), (src(vc('clv', 'Claves2_Hit_v2_rr1_Mid.wav')), 0.3))
@recipe('alchemist', 'hat_closed.wav', 'hat', ['bb Tiny House Hands - Hat', 'vc Hi-Hat'])
def _(): return mix((filt(src(bb('2022-05-04 Tiny House Hands - Hat')), 'hp', 400), 0.6), (src(vc('hh', 'HiHat_HitC_v3_rr1_Mid.wav')), 0.6))
@recipe('alchemist', 'hat_open.wav', 'ohat', ['vc Hi-Hat'])
def _(): return src(vc('hh', 'HiHat_HitO_rr1_Mid.wav'))
@recipe('alchemist', 'hat_tamb.wav', 'shaker', ['vc Tambourine'])
def _(): return src(vc('tamb', 'Tamb1_Shake_rr1_Mid.wav'))
@recipe('alchemist', 'perc_cowbell.wav', 'perc', ['vc Cowbells'])
def _(): return src(vc('cow', 'Cowbell1_Muted_v2_rr1_Mid.wav'))
@recipe('alchemist', 'perc_conga.wav', 'perc', ['vc Conga'])
def _(): return src(vc('conga', 'Conga_HitN_v2_rr1_Sum.wav'))
@recipe('alchemist', 'perc_wood.wav', 'perc', ['vc Woodblock'])
def _(): return src(vc('wood', 'wood_click_pp_rr1.wav'))
@recipe('alchemist', 'glitch_tom.wav', 'tom', ['vc Tom 1'])
def _(): return src(vc('tom', 'Mallet/TomH_HitM_v3_rr1_Mid.wav'))

# ---- MECHA: foundry metal. Distorted kicks with a metal transient, clanging snares.
@recipe('industrial', 'kick_punch.wav', 'kick', ['syn kick', '808 BD5025', 'vc Anvil'])
def _(): return mix((kick_synth(220, 46, 0.03, 0.6, 0.24, 0.9, 0.3), 0.9), (src(s808('BD/BD5025.WAV')), 0.4), (filt(src(vc('anvil', 'Anvil_Hit1_v2_rr1_Mid.wav')), 'hp', 2000), 0.12))
@recipe('industrial', 'kick_hard.wav', 'kick', ['bb Between Snowfall and Spring - Kick Crunch', 'syn kick'])
def _(): return mix((src(bb('2022-02-23 Between Snowfall and Spring - Kick Crunch')), 0.8), (kick_synth(260, 50, 0.025, 0.5, 0.18, 0.8, 0.4), 0.6))
@recipe('industrial', 'kick_sub.wav', 'kick_long', ['syn sub kick'])
def _(): return kick_synth(140, 38, 0.06, 1.2, 0.5, 0.5, 0.2)
@recipe('industrial', 'snare_crisp.wav', 'snare', ['bb Trashland - Garbage Snare', 'vc Snare Modern 1', 'ken impactMetal_heavy'])
def _(): return punch(mix((src(bb('2022-03-31 Trashland - Garbage Snare')), 0.7), (src(vc('snare', 'Snare2_HitSN_v6_rr1_Mid.wav')), 0.55), (filt(src(ken('impactMetal_heavy_000')), 'hp', 500), 0.3)), 0.7)
@recipe('industrial', 'snare_clap.wav', 'clap', ['vc Claps', 'syn clap'])
def _(): return mix((src(vc('clap', 'Clap_rr5.wav')), 0.7), (clap_synth(0.4, 5, 0.009, 0.12, (1200, 4000)), 0.6))
@recipe('industrial', 'snare_anvil.wav', 'rim', ['vc Anvil', 'syn ring'])
def _(): return mix((src(vc('anvil', 'Anvil_Hit1_v2_rr1_Mid.wav')), 0.9), (metal_ring(0.3, (880, 1990, 3100), 0.08), 0.3))
@recipe('industrial', 'hat_closed.wav', 'hat', ['syn 808-style hat', 'vc Hi-Hat'])
def _(): return mix((hat_808(0.07, 0.022, 1.3), 0.8), (src(vc('hh', 'HiHat_HitC_v4_rr1_Mid.wav')), 0.4))
@recipe('industrial', 'hat_open.wav', 'ohat', ['vc Hi-Hat'])
def _(): return src(vc('hh', 'HiHat_HitLoose_rr1_Mid.wav'))
@recipe('industrial', 'hat_shaker.wav', 'shaker', ['vc Shaker'])
def _(): return src(vc('shk', 'Mid_ShakerDouble_Down_rr1.wav'))
@recipe('industrial', 'perc_anvil.wav', 'perc', ['vc Anvil', 'ken impactMetal_heavy', 'syn ring'])
def _(): return mix((src(vc('anvil', 'Anvil_Hit2_v3_rr1_Mid.wav')), 0.8), (src(ken('impactMetal_heavy_000')), 0.5), (metal_ring(0.6), 0.2))
@recipe('industrial', 'perc_brake.wav', 'perc', ['vc Brake Drum'])
def _(): return src(vc('brake', 'BrakeDrum1_Hammer_v3_rr1_Mid.wav'))
@recipe('industrial', 'perc_brake2.wav', 'perc', ['ken impactPlate_heavy', 'vc Brake Drum'])
def _(): return mix((src(ken('impactPlate_heavy_001')), 0.8), (src(vc('brake', 'BrakeDrum2_Hammer1_v2_rr1_Mid.wav')), 0.5))
@recipe('industrial', 'glitch_tom.wav', 'tom', ['vc Tom 1'])
def _(): return stutter(src(vc('tom', 'Stick/TomH_HitS_v4_rr1_Mid.wav')), 2, 22)
@recipe('industrial', 'fx_metal.wav', 'fx', ['ken impactBell_heavy', 'vc Anvil', 'syn ring'])
def _(): return mix((src(ken('impactBell_heavy_000')), 0.7), (src(vc('anvil', 'Anvil_Hit3_v3_rr1_Mid.wav')), 0.6), (metal_ring(2.0, (311, 743, 1301, 2213), 0.5), 0.25))

# ---- BIOMECHS: ritual hand drums with a sub underneath, glitch ratchets.
@recipe('biomech', 'kick_frame.wav', 'kick', ['vc Frame Drum', 'bb Geode - Aura Kick', 'syn sub'])
def _(): return mix((src(vc('frame', 'HDrumL_Hit_v3_rr1_Sum.wav')), 0.75), (src(bb('2022-10-08 Geode - Aura Kick')), 0.55), (kick_synth(100, 46, 0.05, 0.6, 0.26, 0.0), 0.5))
@recipe('biomech', 'kick_hard.wav', 'kick_long', ['808 BD2550', 'syn sub'])
def _(): return mix((src(s808('BD/BD2550.WAV')), 0.7), (kick_synth(120, 44, 0.05, 1.0, 0.4, 0.3), 0.6))
@recipe('biomech', 'kick_sub.wav', 'kick_long', ['808 BD0075'])
def _(): return src(s808('BD/BD0075.WAV'))
@recipe('biomech', 'snare_darbuka.wav', 'snare', ['vc Darbuka'])
def _(): return punch(src(vc('darb', 'Darbuka_1_hit_vl2_rr1.wav')), 0.4)
@recipe('biomech', 'snare_darbuka2.wav', 'snare', ['vc Darbuka', 'bb Geode - Aura Snare'])
def _(): return mix((src(vc('darb', 'Darbuka_3_hit_vl2_rr1.wav')), 0.8), (src(bb('2022-10-08 Geode - Aura Snare')), 0.5))
@recipe('biomech', 'snare_slit.wav', 'rim', ['vc Slit Drum'])
def _(): return src(vc('slit', 'LogDrumHi_MedM_v2_rr1_Sum.wav'))
@recipe('biomech', 'hat_closed.wav', 'hat', ['vc Hi-Hat'])
def _(): return src(vc('hh', 'HiHat_HitC_v2_rr1_Mid.wav'))
@recipe('biomech', 'hat_open.wav', 'ohat', ['vc Hi-Hat'])
def _(): return src(vc('hh', 'HiHat_HitO_rr2_Mid.wav'))
@recipe('biomech', 'hat_shaker.wav', 'shaker', ['vc Shaker'])
def _(): return src(vc('shk', 'Mid_ShakerLowFaster_Up_rr1.wav'))
@recipe('biomech', 'perc_cowbell.wav', 'perc', ['vc Cowbells'])
def _(): return src(vc('cow', 'Cowbell2_Muted_v3_rr1_Mid.wav'))
@recipe('biomech', 'perc_bongo.wav', 'perc', ['vc Bongos'])
def _(): return src(vc('bongo', 'BongoH_HitMuted1_v2_rr1_Mid.wav'))
@recipe('biomech', 'perc_slit.wav', 'perc', ['vc Slit Drum'])
def _(): return src(vc('slit', 'LogDrumLo_MedM_v2_rr1_Sum.wav'))
@recipe('biomech', 'glitch_tom.wav', 'tom', ['bb Mineshaft Fairies - Machine Gun Kick', 'vc Tom 1'])
def _(): return mix((src(bb('2023-08-08 Mineshaft Fairies - Machine Gun Kick')), 0.7), (stutter(src(vc('tom', 'Mallet/TomH_HitM_v4_rr1_Mid.wav')), 3, 30), 0.5))
@recipe('biomech', 'fx_gong.wav', 'gong', ['vc Gong'])
def _(): return src(vc('gong', 'gong_f.wav'))

# ------------------------------------------------------------------------------------------ melodic (OB-Xf CC0)
# id -> (obx folder, zones (MIDI roots), seconds, stereo)
MELODIC = {
    'ep': ('Keys/E_Piano_1', (48, 60, 72), 2.4, False),
    'moon': ('Keys/Moon_Piano_1', (48, 60, 72), 2.4, False),
    'lofi': ('Keys/Lo_Fi_Piano', (48, 60, 72), 2.4, False),
    'organ': ('Organs/Rotary_Organ_1', (48, 60, 72), 1.6, False),
    'obvibes': ('Mallets/Vibraphone', (48, 60, 72), 2.4, False),
    'stabs': ('Brass/Brass_Stabs', (48, 60, 72), 1.4, False),
    'horns': ('Brass/Horn_Section', (48, 60, 72), 1.6, False),
    'ebass': ('Basses/Electric_Bass_1', (36, 48), 1.8, False),
    'dubbass': ('Basses/Dubber_Bass', (36, 48), 1.8, False),
    'below': ('Basses/Below', (36, 48), 1.8, False),
    'ignitor': ('Basses/Ignitor', (36, 48), 1.6, False),
    'warmth': ('Pads/Warmth', (48, 60, 72), 3.2, True),
    'darkpad': ('Pads/Dark_Future', (48, 60, 72), 3.2, True),
    'glow': ('Pads/Morning_Glow', (48, 60, 72), 3.2, True),
    'waste': ('Pads/Wasteland_One', (48, 60, 72), 3.2, True),
    'fissures': ('Pads/Fissures', (48, 60, 72), 3.2, True),
    'formant': ('Leads/Formant_Lead', (60, 72), 2.0, False),
    'rocklead': ('Leads/Rock_Unison', (48, 60, 72), 2.0, False),
    'sawpluck': ('Plucks/Simple_Saw_Pluck', (48, 60, 72), 1.6, False),
    'supersaw': ('Leads/Super_Saw', (60, 72), 2.0, False),
}


PDS_PICKS = os.path.join(V3, 'picks.json')  # written by the fetch step: {id: {repo, zones: [[root, path]]}}
PDS = {  # id -> (pick id, seconds, label)
    'snapbass': ('jx_snapbass', 1.6), 'rounder': ('jx_rounder', 1.8), 'rave': ('jx_rave', 1.4),
    'brassy': ('jx_brassy', 1.6), 'bigjx': ('jx_big', 2.6), 'dcopiano': ('jx_piano', 2.2),
    'mg1moog': ('mg1_moog', 1.6), 'wobble': ('mg1_wobble', 1.8), 'fatbass': ('tetra_fat', 1.8), 'face': ('tetra_face', 1.8),
}


# Some patches sound an octave below their key label (16' footage); measured with HPS + YIN on the renders.
ROOT_FIX = {'bigjx': -12, 'dcopiano': -12, 'fatbass': -12, 'rave': -12}


def build_melodic(pads_dir):
    manifest_path = os.path.join(pads_dir, 'pads.json')
    manifest = json.load(open(manifest_path)) if os.path.exists(manifest_path) else {}
    credits = []
    for iid, (folder, zones, secs, stereo) in MELODIC.items():
        name = os.path.basename(folder)
        entries = []
        # one gain for the whole instrument (loudness of its middle zone) so zones stay balanced
        sr = 24000 if stereo else MEL_SR  # pads: dark, wide, long -> lower rate keeps them small
        secs = min(secs, 2.6) if stereo else secs
        loaded = {z: load(os.path.join(OBX, folder, f'{name}__{z}.flac'), sr, mono=not stereo) for z in zones}
        mid = loaded[zones[len(zones) // 2]]
        ref = np.atleast_2d(mid)[:, : int(0.6 * sr)]
        rms = np.sqrt(np.mean(ref ** 2)) or 1
        g = 10 ** (-17 / 20) / rms
        for z, x in loaded.items():
            x = np.atleast_2d(x)
            pk = np.max(np.abs(x))
            on = np.nonzero(np.max(np.abs(x), axis=0) > pk * 10 ** (-45 / 20))[0][0]
            x = x[:, max(0, on - 16): max(0, on - 16) + int(secs * sr)] * g
            f = int(0.35 * sr); x[:, -f:] *= np.linspace(1, 0, f) ** 2
            peak = np.max(np.abs(x))
            if peak > 0.95: x *= 0.95 / peak
            fn = f'obx_{iid}_{z}.wav'
            write(os.path.join(pads_dir, fn), x if stereo else x[0], sr)
            entries.append({'file': fn, 'root': z})
            credits.append(f'{fn}  <-  {folder}/{name}__{z}.flac  [obx]')
        manifest['obx_' + iid] = entries
    picks = json.load(open(PDS_PICKS)) if os.path.exists(PDS_PICKS) else {}
    for iid, (pid, secs) in PDS.items():
        if pid not in picks: print('skip', iid); continue
        repo = picks[pid]['repo']; entries = []
        loaded = {int(z): load(os.path.join(V3, repo, p), MEL_SR) for z, p in picks[pid]['zones']}
        zs = sorted(loaded); mid = loaded[zs[len(zs) // 2]]
        g = 10 ** (-17 / 20) / (np.sqrt(np.mean(mid[: int(0.6 * MEL_SR)] ** 2)) or 1)
        for z in zs:
            x = loaded[z]; pk = np.max(np.abs(x))
            on = np.nonzero(np.abs(x) > pk * 10 ** (-45 / 20))[0][0]
            x = x[max(0, on - 16): max(0, on - 16) + int(secs * MEL_SR)] * g
            f = int(0.3 * MEL_SR); x[-f:] *= np.linspace(1, 0, f) ** 2
            if np.max(np.abs(x)) > 0.95: x *= 0.95 / np.max(np.abs(x))
            fn = f'pds_{iid}_{z}.wav'
            write(os.path.join(pads_dir, fn), x, MEL_SR)
            entries.append({'file': fn, 'root': z + ROOT_FIX.get(iid, 0)})
            credits.append(f'{fn}  <-  publicsamples/{repo} {p if False else os.path.basename(dict((int(a), b) for a, b in picks[pid]["zones"])[z])}  [pds]')
        manifest['pds_' + iid] = entries
    json.dump(manifest, open(manifest_path, 'w'), indent=1)
    lic = os.path.join(pads_dir, 'LICENSE.txt')
    old = open(lic).read().split('\n\n# OB-Xf')[0] if os.path.exists(lic) else ''
    open(lic, 'w').write(old.rstrip() + '\n\n# OB-Xf melodic instruments (Sound Forge v2)\n'
                         'Source: CC0 OB-Xf multisamples, renders of CC0-declared OB-Xf patches — CC0 1.0 Universal.\n'
                         'https://github.com/User1362/cc0-obxf-multisamples (patch authors listed in its SOURCES.md)\n'
                         'Processed: onset-trimmed, shortened with fade, loudness-matched, 16-bit (32 kHz mono; pads 24 kHz stereo).\n\n'
                         '\n# Public-domain synths (Sound Forge v3)\nSource: Modular Samples, github.com/publicsamples (Roland-JX-3P, DSI-Tetra, Misc-Synth-Samples),\n'
                         'released into the public domain under the Unlicense. Processed the same way (32 kHz mono).\n\n'
                         + '\n'.join(credits) + '\n')
    return len(credits)


# ------------------------------------------------------------------------------------------ main
LIC = {'808': 'TR-808 sample set by Michael Fischer (1994, machines.hyperreal.org), distributed with no licensing restrictions; npm @fluid-music/tr-808 (ISC).',
       'vc': 'Versilian Community Sample Library (VCSL) — CC0 1.0 Universal. https://github.com/sgossner/VCSL',
       'syn': 'Synthesized by BeatBots tools/sound_forge.py — original, dedicated CC0.',
       'bb': 'Ben Burnes "2HTC Samples Vol 4" (percussion recorded by Mark Powers) — CC0 1.0 per the pack readme; via github.com/lavenderdotpet/CC0-Public-Domain-Sounds.',
       'ken': 'Kenney "Impact Sounds" (www.kenney.nl) — CC0 1.0; via github.com/lavenderdotpet/CC0-Public-Domain-Sounds.'}
NAMES = {'bboy': 'Intergalactic B-Boys — SP-grit boom-bap kit', 'dub': '140 Dub Operators — sound-system kit',
         'alchemist': 'Electro-Soul Alchemists — live-room tape kit', 'industrial': 'Industrial Mecha — foundry drive kit',
         'biomech': 'Polyrhythmic Biomechs — ritual skins + sub kit'}


def main():
    report = {}
    for clan, items in R.items():
        folder = os.path.join(OUT, clan)
        lines = []
        for fname, kind, fn, credits in items:
            x = CHAINS[clan](fn(), kind.replace('_long', ''))
            x = finish(x, MAXLEN[kind], 0.25 if kind in ('bass', 'gong', 'fx', 'kick_long') else 0.03)
            write(os.path.join(folder, fname), x)
            lines.append(f'  {fname:22s} <- ' + ' + '.join(credits))
            report[f'{clan}/{fname}'] = round(len(x) / SR, 2)
        open(os.path.join(folder, 'LICENSE.txt'), 'w').write(
            f'BeatBots kit: {NAMES[clan]} (Sound Forge v3)\n\nSources:\n' + '\n'.join(f'  [{k}] {v}' for k, v in LIC.items()) +
            '\n\nEach file is designed from layers (recorded hit + synthesized body/click) through the clan\'s\n'
            'character chain, then trimmed, faded and peak-normalised to -1 dBFS, 44.1 kHz 16-bit mono.\n\n' + '\n'.join(lines) + '\n')
    n = build_melodic(os.path.join(OUT, 'pads'))
    print(f'drums: {len(report)} files, melodic zones: {n}')


if __name__ == '__main__':
    main()
