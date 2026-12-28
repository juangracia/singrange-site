(function () {
  'use strict';
  var stage = document.getElementById('stage');
  if (!stage) return;
  var still = window.matchMedia('(prefers-reduced-motion: reduce)');
  var NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  function noteName(m) { return NOTES[m % 12] + (Math.floor(m / 12) - 1); }

  /* The stage: five example songs against one voice. */
  var songs = [].slice.call(stage.querySelectorAll('.song')).map(function (el) {
    return { el: el, pill: el.querySelector('.pill'), lo: +el.dataset.lo, hi: +el.dataset.hi, shift: 0 };
  });
  var voices = [].slice.call(stage.querySelectorAll('[data-voice]'));
  var keyButtons = [].slice.call(stage.querySelectorAll('[data-key]'));
  var say = document.getElementById('say');
  var bandLabel = document.getElementById('band-label');
  var copy = stage.dataset;
  var band = { lo: 45, hi: 69 };
  var target = { lo: 45, hi: 69 };
  var voiceName = copy.voice;
  var inKey = false;
  var frame = 0;
  var touched = false;

  function wantedShift(s) {
    return inKey ? (target.lo + target.hi - s.lo - s.hi) / 2 : 0;
  }
  function paint() {
    stage.style.setProperty('--bl', band.lo);
    stage.style.setProperty('--bh', band.hi);
    songs.forEach(function (s) { s.pill.style.setProperty('--sh', s.shift); });
  }
  function glide() {
    cancelAnimationFrame(frame);
    var from = { lo: band.lo, hi: band.hi, shifts: songs.map(function (s) { return s.shift; }) };
    var start = null;
    function step(now) {
      if (start === null) start = now;
      var done = true;
      function at(delay) {
        var t = still.matches ? 1 : Math.min(1, Math.max(0, (now - start - delay) / 700));
        if (t < 1) done = false;
        return 1 - Math.pow(1 - t, 4);
      }
      var b = at(0);
      band.lo = from.lo + (target.lo - from.lo) * b;
      band.hi = from.hi + (target.hi - from.hi) * b;
      songs.forEach(function (s, i) {
        s.shift = from.shifts[i] + (wantedShift(s) - from.shifts[i]) * at(i * 90);
      });
      paint();
      if (!done) frame = requestAnimationFrame(step);
    }
    frame = requestAnimationFrame(step);
  }
  function describe() {
    var fits = songs.filter(function (s) {
      var d = wantedShift(s);
      return s.lo + d >= target.lo && s.hi + d <= target.hi;
    }).length;
    say.textContent = (inKey ? copy.sayKey : copy.sayFit).replace('{n}', fits);
    bandLabel.textContent = voiceName + ', ' + copy.sayRange.replace('{lo}', noteName(target.lo)).replace('{hi}', noteName(target.hi));
    keyButtons.forEach(function (b) { b.setAttribute('aria-pressed', String((b.dataset.key === 'yours') === inKey)); });
    voices.forEach(function (b) { b.setAttribute('aria-pressed', String(b.textContent === voiceName)); });
  }
  function update() { describe(); glide(); }
  function touch() {
    if (!touched) say.setAttribute('aria-live', 'polite');
    touched = true;
  }

  keyButtons.forEach(function (b) {
    b.addEventListener('click', function () { touch(); inKey = b.dataset.key === 'yours'; update(); });
  });
  voices.forEach(function (b) {
    b.addEventListener('click', function () {
      touch();
      voiceName = b.textContent;
      target = { lo: +b.dataset.voice, hi: +b.dataset.voice + 24 };
      update();
    });
  });

  /* Sound: made in the page, started only by a tap, never the microphone. */
  var ctx = null;
  var playing = null;
  function audio() {
    try {
      var Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      if (!ctx) ctx = new Ctor();
      // Lets a tapped note sound on an iPhone with the silent switch on.
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
      if (ctx.state !== 'running') ctx.resume();
      return ctx;
    } catch (e) { return null; }
  }
  function tone(ac, midi, at, length) {
    var f = 440 * Math.pow(2, (midi - 69) / 12);
    var out = ac.createGain();
    var filter = ac.createBiquadFilter();
    var wobble = ac.createOscillator();
    var depth = ac.createGain();
    filter.type = 'lowpass';
    filter.frequency.value = 1900;
    wobble.frequency.value = 5.2;
    depth.gain.setValueAtTime(0, at + 0.2);
    depth.gain.linearRampToValueAtTime(f * 0.006, at + 0.5);
    wobble.connect(depth);
    out.gain.setValueAtTime(0, at);
    out.gain.linearRampToValueAtTime(0.22, at + 0.05);
    out.gain.setValueAtTime(0.22, at + length - 0.12);
    out.gain.linearRampToValueAtTime(0, at + length);
    var parts = [['triangle', 0.7], ['sawtooth', 0.32]].map(function (p) {
      var o = ac.createOscillator();
      var g = ac.createGain();
      o.type = p[0];
      o.frequency.value = f;
      depth.connect(o.frequency);
      g.gain.value = p[1];
      o.connect(g);
      g.connect(filter);
      return o;
    });
    filter.connect(out);
    out.connect(ac.destination);
    parts.concat(wobble).forEach(function (o) { o.start(at); o.stop(at + length + 0.02); });
    return { out: out, nodes: parts.concat(wobble) };
  }
  function stop() {
    if (!playing) return;
    playing.timers.forEach(clearTimeout);
    playing.tones.forEach(function (t) {
      try {
        t.out.gain.cancelScheduledValues(0);
        t.out.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
        t.nodes.forEach(function (o) { o.stop(ctx.currentTime + 0.12); });
      } catch (e) { /* already stopped */ }
    });
    delete playing.el.dataset.note;
    playing = null;
  }
  function sing(el, lo, hi) {
    stop();
    var ac = audio();
    if (!ac) return;
    var t = ac.currentTime + 0.05;
    playing = { el: el, tones: [tone(ac, lo, t, 0.85), tone(ac, hi, t + 0.95, 1.05)], timers: [
      setTimeout(function () { el.dataset.note = 'hi'; }, 1000),
      setTimeout(stop, 2100)
    ] };
    el.dataset.note = 'lo';
  }

  songs.forEach(function (s) {
    s.el.addEventListener('click', function () {
      touch();
      var d = Math.round(wantedShift(s));
      sing(s.el, s.lo + d, s.hi + d);
      say.textContent = copy.sayNotes.replace('{name}', s.el.querySelector('.name').textContent)
        .replace('{lo}', noteName(s.lo + d)).replace('{hi}', noteName(s.hi + d));
    });
  });
  [].forEach.call(document.querySelectorAll('.voice'), function (el) {
    el.addEventListener('click', function () { touch(); sing(el, +el.dataset.lo, +el.dataset.lo + 24); });
  });

  describe();
  paint();
  /* The one moment that plays by itself: the songs drop into the voice. */
  if (!still.matches) {
    setTimeout(function () {
      if (touched) return;
      inKey = true;
      update();
    }, 1700);
  }
})();
