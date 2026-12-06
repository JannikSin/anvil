// Anvil core: pure functions over the record. No DOM here, so the same file runs in the page
// and under node for the day-walk test (test/walk.js).

(function (root) {
  "use strict";

  // ---------- dates: the date is data, never the clock at write time (DOCTRINE invariant) ----------
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function dateKey(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function parseKey(k) { var p = k.split("-"); return new Date(+p[0], +p[1] - 1, +p[2], 12); }
  function addDays(k, n) { var d = parseKey(k); d.setDate(d.getDate() + n); return dateKey(d); }
  function weekday(k) { return parseKey(k).getDay(); }
  function weekStart(k) { return addDays(k, -weekday(k)); }            // weeks run Sunday to Saturday, as Block 1 does
  function daysBetween(a, b) { return Math.round((parseKey(b) - parseKey(a)) / 86400000); }
  var DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function label(k) { var d = parseKey(k); return DAYS[d.getDay()] + " " + (d.getMonth() + 1) + "/" + d.getDate(); }
  function longLabel(k) { var d = parseKey(k); return DAYS[d.getDay()] + " " + MONTHS[d.getMonth()] + " " + d.getDate(); }
  function hm(t) { // "22:45" -> "10:45 pm"
    if (!t) return "";
    var p = t.split(":"), h = +p[0], m = p[1];
    return ((h % 12) || 12) + ":" + m + (h < 12 ? " am" : " pm");
  }
  function minutesOf(t) { var p = t.split(":"); return +p[0] * 60 + +p[1]; }
  function addMinutes(t, n) { var m = minutesOf(t) + n; return pad(Math.floor(m / 60) % 24) + ":" + pad(m % 60); }

  // ---------- storage: every key anvil-prefixed (decision 0006); writes are synchronous ----------
  // "anvil.v2." keeps this record apart from the first Anvil's keys on the same origin (its
  // anvil.draft has a different shape); still anvil-prefixed, so no sibling app is touched.
  var PREFIX = "anvil.v2.";
  function makeStore(backing) {
    function get(k, dflt) {
      try { var v = backing.getItem(PREFIX + k); return v == null ? dflt : JSON.parse(v); } catch (e) { return dflt; }
    }
    function set(k, v) { backing.setItem(PREFIX + k, JSON.stringify(v)); }
    function del(k) { backing.removeItem(PREFIX + k); }
    return { get: get, set: set, del: del };
  }

  // The shared daily row is patched field by field, never rewritten (incident 2026-08).
  // A nested group (supplements, routine) is patched key by key inside it, so ticking one
  // supplement can never drop another.
  function upsertDay(store, date, patch) {
    var all = store.get("daily", {});
    var row = all[date] || {};
    Object.keys(patch).forEach(function (f) {
      var v = patch[f];
      if (v && typeof v === "object" && !Array.isArray(v)) {
        var g = Object.assign({}, row[f] || {});
        Object.keys(v).forEach(function (k) { if (v[k] === null) delete g[k]; else g[k] = v[k]; });
        row[f] = g;
      } else if (v === null) { delete row[f]; }
      else { row[f] = v; }
    });
    all[date] = row;
    store.set("daily", all);
    return row;
  }
  function day(store, date) { return store.get("daily", {})[date] || {}; }

  function uid() { return "s" + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6); }

  // ---------- profile: the code reads, the training section is the only thing it writes ----------
  function merge(a, b) {
    if (!b || typeof b !== "object" || Array.isArray(b)) return b === undefined ? a : b;
    var out = Object.assign({}, a);
    Object.keys(b).forEach(function (k) { out[k] = (a && typeof a[k] === "object" && !Array.isArray(a[k])) ? merge(a[k], b[k]) : b[k]; });
    return out;
  }
  // Three layers: the blank template shipped with the app (public, nothing measured), then the
  // person's own profile pulled from the private data repo (store key profile.mine, written only by
  // sync), then the training edits made on this phone. template stays true only while no synced
  // copy has ever arrived, and the Day tab says so.
  function profile(store, seed) {
    var mine = store.get("profile.mine", null), base = seed;
    if (mine && typeof mine === "object" && !Array.isArray(mine)) base = merge(merge(seed, mine), { template: false });
    var p = merge(base, { training: store.get("profile.training", {}) });
    return withShared(p, store.get("profile.shared", null));
  }
  // The shared profile (Mise's, mapped by sync.sharedToAnvil) wins for who the person is: body, phase,
  // goal, the milestone, and the supplement names and doses. Anvil keeps only WHEN each one is taken.
  // Without a shared copy the anvil-data base stands, so a phone that never read Mise still has a goal.
  function withShared(p, sh) {
    if (!sh || !sh.v) return p;
    var v = sh.v, out = Object.assign({}, p, { base: Object.assign({}, p.base) });   // never mutate the template
    if (v.body) out.base.body = v.body;
    if (v.phase) out.base.phase = v.phase;
    // the goal card says where it came from, so it says Mise only when Mise's copy carried the goal;
    // a milestone without a goal drops the old anvil-data goal rather than showing the same target twice
    if (v.goal || v.milestone) { out.base.goal = v.goal; out.base.milestone = v.milestone; out.base.shared = { at: sh.at }; }
    if (v.supplements && v.supplements.length) {
      var own = (p.training.supplements || []), seen = {};
      var list = own.map(function (s) {
        var m = v.supplements.filter(function (x) { return x.id === s.id; })[0];
        seen[s.id] = 1;
        return m ? Object.assign({}, s, { name: m.name, dose: m.dose || s.dose }) : s;
      });
      v.supplements.forEach(function (x) { if (!seen[x.id]) list.push({ id: x.id, name: x.name, dose: x.dose, when: whenOf(x.timing) }); });
      out.training = Object.assign({}, out.training, { supplements: list });
    }
    return out;
  }
  // a supplement Mise adds that Anvil has never seen: its time of day from Mise's own words
  function whenOf(t) { t = String(t || "").toLowerCase(); return /bed|evening|night|dinner/.test(t) ? "evening" : /noon|lunch|afternoon/.test(t) ? "noon" : "morning"; }
  function saveTraining(store, patch) { store.set("profile.training", merge(store.get("profile.training", {}), patch)); }

  // ---------- programme gate: P13 and P12, run before anything is drawn ----------
  var GROUPS = ["chest", "back", "shoulders", "arms", "quads", "hamstrings", "core"];
  var RANGE = { lo: 10, hi: 20 };   // hard sets per muscle group per week (Training-Recipe table, the Nippard range)

  function planCheck(P, perWeek) {
    var gaps = [], sets = {}, freq = {};
    var cycle = P.queue.length, scale = (perWeek || cycle) / cycle;
    P.queue.forEach(function (sid) {
      var s = P.sessions[sid];
      if (!s) { gaps.push("The queue names " + sid + ", which the programme does not hold"); return; }
      s.lifts.forEach(function (l) {
        if (!l.source || !l.source.who) gaps.push(l.name + " has no source, so it cannot enter the programme (P13)");
        if (!l.cue) gaps.push(l.name + " has no cue (P13)");
        Object.keys(l.m || {}).forEach(function (g) {
          sets[g] = (sets[g] || 0) + l.sets * l.m[g] * scale;
          (freq[g] = freq[g] || {})[sid] = 1;
        });
      });
    });
    GROUPS.forEach(function (g) {
      var n = Math.round((sets[g] || 0) * 2) / 2;
      sets[g] = n;
      if (n < RANGE.lo) gaps.push(cap(g) + ": " + n + " hard sets a week, under the " + RANGE.lo + " to " + RANGE.hi + " range");
      if (n > RANGE.hi) gaps.push(cap(g) + ": " + n + " hard sets a week, over the " + RANGE.hi + " ceiling");
      if (Object.keys(freq[g] || {}).length < 2) gaps.push(cap(g) + " is trained in fewer than two sessions");
    });
    if (!P.conditioning || P.conditioning.perWeek < 1) gaps.push("No conditioning session in the week (tenet 1)");
    if (!P.mobility || !P.mobility.days.length) gaps.push("No mobility in the week (tenet 1)");
    return { ok: gaps.length === 0, gaps: gaps, sets: sets, range: RANGE, groups: GROUPS };
  }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  // ---------- the queue: completion, never the weekday (P1, P9) ----------
  function sessions(store) { return store.get("sessions", []); }
  function filedFor(store, P) { return sessions(store).filter(function (s) { return s.programme === P.id; }); }
  function nextInQueue(store, P) {
    var n = filedFor(store, P).length;
    return P.queue[n % P.queue.length];
  }

  // ---------- progression: a pure function of the top-set record (P2, decision 0010) ----------
  function pkey(l) { return l.progressKey || l.id; }
  // P, optional: a session inside its deload week is a prescribed repeat too, so it is held
  function history(store, key, P) {
    var out = [];
    sessions(store).slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.seq || 0) - (b.seq || 0); })
      .forEach(function (s) {
        Object.keys(s.lifts || {}).forEach(function (lid) {
          var t = s.lifts[lid];
          if (t && t.key === key && t.w != null) out.push({ date: s.date, w: t.w, r: t.r, note: t.note, why: t.why, held: !!s.recover || !!(P && inDeload(s.date, P)) });
        });
      });
    return out;
  }
  // the newest note left on this lift (any day it appears), so a question or a form concern
  // written last time is on screen the next time (David, 10/16)
  function lastNote(store, key) {
    var hit = null;
    sessions(store).forEach(function (s) {
      Object.keys(s.lifts || {}).forEach(function (lid) {
        var t = s.lifts[lid];
        if (t && t.key === key && t.note && String(t.note).trim() && (!hit || s.date >= hit.date)) hit = { date: s.date, note: t.note };
      });
    });
    return hit;
  }
  // why a set fell short of the range, when it was not the weight; read by prescribe
  var WHY = { grip: "grip giving out", setup: "the machine or setup", time: "time running out" };
  // rec: recovery(store, date), optional. In a poor week nothing progresses; it never adds weight.
  // deload: true inside the deload week (inDeload). Same weight, same reps, nothing goes up.
  function prescribe(l, hist, startLoads, rec, deload) {
    var key = pkey(l);
    if (!hist.length) {
      if (l.load === "bodyweight") return { w: 0, r: l.lo, move: "First time: aim for " + l.lo + " clean reps", first: true };
      if (l.load === "added") return { w: 0, r: l.lo, move: "First time: start at bodyweight (0 lb added) unless you know your number", first: true };
      if (startLoads && startLoads[key] != null) return { w: startLoads[key], r: l.lo, move: "From your profile (now: " + startLoads[key] + "). Adjust once; after today it is your record", first: true, fromProfile: true };
      return { w: null, r: l.lo, move: "First time: set the weight once. The app will not guess it", first: true };
    }
    var last = hist[hist.length - 1];
    if (deload) return { w: last.w, r: last.r, move: "Deload week: same weight and reps as last time, half the sets", deload: true, stall: false, last: last };
    // a repeat prescribed in a poor week is not a plateau, so it never counts toward one (Tribunal 10/18)
    var stall = hist.length >= 3 && hist.slice(-3).every(function (h) { return h.w === last.w && h.r === last.r && !h.held; });
    var p;
    var poor = rec && rec.recover;
    if (poor && !(last.r < l.lo && (WHY[last.why] || (l.inc && last.w - l.inc > 0)))) {
      // a week of poor recovery: nothing goes up, the lift repeats what it did (David via kenai, 10/18:
      // these signals only hold or lower a weight, never raise it). A short lift still steps down below.
      p = { w: last.w, r: last.r, move: "Repeat " + last.w + " x " + last.r + ", recover first: " + rec.why + ". It goes up when the week is better", recover: true };
    } else if (last.r >= l.hi) {
      if (!l.inc) p = { w: last.w, r: l.hi, move: "Top of the range at bodyweight: slow the lowering or add a light DB" };
      else p = { w: last.w + l.inc, r: l.lo, move: "+" + l.inc + " lb: you hit " + last.r + " at " + last.w + " last time. Back to " + l.lo + " reps" };
    } else if (last.r < l.lo && WHY[last.why]) {
      // short for a reason that is not strength (David, 10/18: "grip strength, or my hands were just
      // sweaty"): the weight was right, so it stays, and the reps go back to the bottom of the range
      p = { w: last.w, r: l.lo, move: "Same weight: " + last.r + " last time was " + WHY[last.why] + ", not strength. " + l.lo + " reps here" };
    } else if (last.r < l.lo && l.inc && last.w - l.inc > 0) {
      // under the bottom of the range: the weight was too heavy for the prescription, so one step
      // down and back to the bottom of the range (10/17 digest: 75 x 3 used to prefill 75 x 4)
      p = { w: last.w - l.inc, r: l.lo, move: "-" + l.inc + " lb: " + last.r + " at " + last.w + " is under the " + l.lo + " to " + l.hi + " range. " + l.lo + " reps here" };
    } else {
      p = { w: last.w, r: last.r + 1, move: "Same weight, one more rep than last time (" + last.w + " x " + last.r + ")" };
    }
    if (poor && !p.recover) p.move += ". Recover first: " + rec.why;
    p.stall = stall;
    if (stall) p.stallNote = rec && rec.recover ? "Same load and reps three times in a row, and " + rec.why + ". Recover first; the weight holds"
      : "Same load and reps three times in a row. Make the reps cleaner today; if it holds again, it goes on the week-review list";
    p.last = last;
    return p;
  }

  // ---------- a lift's progression chart (David, 10/18: "after about a month show a progression chart") ----------
  // One series: the top-set weight (reps for a bodyweight lift) by date. The y-axis always starts at
  // zero (his plot rule), so a 5 lb gain looks like 5 lb, not a cliff. Drawn once the record spans
  // CHART_DAYS and holds CHART_MIN entries; until then the caller shows the dated list alone.
  var CHART_DAYS = 28, CHART_MIN = 3;
  function progressChart(hist, byReps) {
    var span = hist.length ? daysBetween(hist[0].date, hist[hist.length - 1].date) : 0;
    if (hist.length < CHART_MIN || span < CHART_DAYS) {
      return { ready: false, why: "The chart starts once this lift has " + CHART_MIN + " sessions over " + CHART_DAYS + " days (" + hist.length + " so far" + (hist.length > 1 ? ", over " + span + " days" : "") + ")." };
    }
    var v = function (e) { return byReps || !e.w ? e.r : e.w; }, unit = byReps || hist.every(function (e) { return !e.w; }) ? "reps" : "lb";
    var top = Math.max.apply(null, hist.map(v)), step = top <= 30 ? 5 : top <= 100 ? 10 : top <= 300 ? 25 : 50;
    var ymax = Math.ceil(top / step) * step || step;
    var W = 320, H = 160, L = 34, R = 12, T = 24, B = 22, pw = W - L - R, ph = H - T - B;
    var X = function (e) { return L + (span ? daysBetween(hist[0].date, e.date) / span : 0) * pw; };
    var Y = function (n) { return T + ph - n / ymax * ph; };
    var g = "";
    [0, ymax / 2, ymax].forEach(function (t) {
      g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(t) + '" y2="' + Y(t) + '" stroke="#1f2a40" stroke-width="1"/>' +
        '<text x="' + (L - 6) + '" y="' + (Y(t) + 4) + '" text-anchor="end" fill="#8b95aa" font-size="11">' + (Math.round(t * 10) / 10) + "</text>";
    });
    var first = hist[0], last = hist[hist.length - 1];
    g += '<text x="' + L + '" y="' + (H - 6) + '" fill="#8b95aa" font-size="11">' + label(first.date) + "</text>" +
      '<text x="' + (W - R) + '" y="' + (H - 6) + '" text-anchor="end" fill="#8b95aa" font-size="11">' + label(last.date) + "</text>";
    g += '<polyline fill="none" stroke="#3d74ff" stroke-width="2" stroke-linejoin="round" points="' + hist.map(function (e) { return X(e) + "," + Y(v(e)); }).join(" ") + '"/>';
    hist.forEach(function (e) {
      g += '<circle cx="' + X(e) + '" cy="' + Y(v(e)) + '" r="4.5" fill="#3d74ff" stroke="#0c111c" stroke-width="2"><title>' + label(e.date) + ": " + (e.w ? e.w + " x " : "") + e.r + "</title></circle>";
    });
    g += '<text x="' + Math.min(X(last), W - R) + '" y="' + (Y(v(last)) - 9) + '" text-anchor="end" fill="#e9edf6" font-size="12" font-weight="600">' + (e2s(last)) + "</text>";
    function e2s(e) { return (e.w && unit === "lb" ? e.w + " x " : "") + e.r; }
    return { ready: true, ymin: 0, ymax: ymax, unit: unit, svg: '<svg class="chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Top set by date, ' + unit + ', from zero">' + g + "</svg>" };
  }

  // ---------- session time, from the sets and rests actually prescribed (P12, decision 0011) ----------
  var WORK = 45; // seconds per working set, per side
  function liveSets(l, date, P) { return inDeload(date, P) ? Math.ceil(l.sets / 2) : l.sets; }
  function estimateMinutes(s, date, P) {
    var secs = 0, seenPair = {};
    s.lifts.forEach(function (l, i) {
      var n = liveSets(l, date, P), w = WORK * (l.side ? 2 : 1);
      if (i === 0) secs += (l.ramp || 2) * 60;
      if (l.pair) {
        var mates = s.lifts.filter(function (x) { return x.pair === l.pair; });
        if (seenPair[l.pair]) return;
        seenPair[l.pair] = 1;
        var rounds = Math.max.apply(null, mates.map(function (x) { return liveSets(x, date, P); }));
        mates.forEach(function (x) { secs += liveSets(x, date, P) * WORK * (x.side ? 2 : 1); });
        secs += rounds * l.rest + 60; // rest after each pair, plus setting up two stations
      } else {
        secs += n * w + n * l.rest + 30;
      }
    });
    return Math.round(secs / 60);
  }
  // ---------- the workout clock (David, 10/18: "an overall stopwatch ... I am behind in workout or ahead
  // to rest more or less"). Said as what to do, never as behind (P9). Pure: the caller passes now.
  function pace(s, draft, now, date, P, budget) {
    if (!draft || !draft.startedAt) return null;
    var el = Math.max(0, Math.floor((now - draft.startedAt) / 1000)), min = Math.floor(el / 60);
    var done = s.lifts.filter(function (l) { return draft.lifts[l.id] && draft.lifts[l.id].logged; });
    var left = s.lifts.filter(function (l) { return done.indexOf(l) === -1; });
    var clock = min + ":" + pad(el % 60);
    if (!left.length) return { clock: clock, min: min, line: "All logged. File it.", kind: "done" };
    // time on the lift in hand counts as progress, up to that lift's own estimate (Tribunal 10/18:
    // without it, minute 6 of the first lift read as running long and the line swung after every log)
    var lastAt = draft.startedAt;
    done.forEach(function (l) { var t = draft.lifts[l.id].at; if (t && t > lastAt) lastAt = t; });
    var inHand = Math.min(Math.max(0, (now - lastAt) / 60000), estimateMinutes({ lifts: [left[0]] }, date, P));
    var total = estimateMinutes(s, date, P), rest = Math.max(0, Math.round(estimateMinutes({ lifts: left }, date, P) - inHand));
    var finish = min + rest, plan = total - rest;   // where the estimate says you should be by now
    var cut = left.filter(function (l) { return l.cut; })[0];
    if (finish > budget + 5 && cut) return { clock: clock, min: min, line: "About " + finish + " min at this pace. To finish inside " + budget + ", drop " + cut.name + ".", kind: "tight" };
    if (min > plan + 5) return { clock: clock, min: min, line: "To land near " + budget + ": start each set when the rest floor is up. About " + finish + " min.", kind: "tight" };
    if (min < plan - 5) return { clock: clock, min: min, line: "Time in hand: take your full rests. About " + finish + " min.", kind: "ahead" };
    return { clock: clock, min: min, line: "On plan. About " + finish + " min.", kind: "on" };
  }
  function effort(l, date, P) { return inDeload(date, P) ? "3 to 4 RIR, deload" : (l.effortText || P.effort[l.kind]); }
  function restLabel(l) {
    var s = l.rest; var m = Math.floor(s / 60), r = s % 60;
    var t = m + ":" + pad(r);
    if (l.pair) return t + " after the pair";
    return t;
  }

  // ---------- block calendar (Training-Recipe section 6) ----------
  function inDeload(date, P) { return !!P.deload && date >= P.deload.start && date <= P.deload.end; }
  function blockWeek(date, P) {
    if (date < P.start) return null;
    if (inDeload(date, P)) return "deload";
    if (date > P.end) return "after";
    return Math.floor(daysBetween(P.start, date) / 7) + 1;
  }
  function sessionsUntil(from, to, perWeek) { var d = daysBetween(from, to); return d <= 0 ? 0 : Math.floor(d / 7 * perWeek); }

  // ---------- body weight trend: the 7-day average (Training-Recipe section 5) ----------
  function avg7(store, date) {
    var all = store.get("daily", {}), xs = [];
    for (var i = 0; i < 7; i++) { var r = all[addDays(date, -i)]; if (r && r.weight != null) xs.push(r.weight); }
    if (!xs.length) return null;
    return Math.round(xs.reduce(function (a, b) { return a + b; }, 0) / xs.length * 10) / 10;
  }
  function lastValue(store, date, field) {
    var all = store.get("daily", {});
    var keys = Object.keys(all).filter(function (k) { return k < date && all[k][field] != null; }).sort();
    return keys.length ? { date: keys[keys.length - 1], v: all[keys[keys.length - 1]][field] } : null;
  }

  // ---------- recovery: is a miss the weight, or the week? (plan Step 2A, decision 0019) ----------
  // Sleep: the check-in's hours, else the Watch's. Short when under 7 hours on 4 or more of the last
  // 7 nights, with 5 or more known. Resting HR and HRV: the last 7 days' median (one odd day cannot move
  // it) against the mean of the 28 days before them, beyond one standard deviation (RHR up, HRV down), with 5 of 7 and 14 of 28 known.
  // Meals wait for Mise's ateToPlan answer: Mise marks only dining-swipe meals eaten, so an inferred
  // "missed" would be wrong both ways (Tribunal 10/18).
  // A trend only, never one bad night; it only holds a weight, never raises one (David via kenai,
  // 10/18: the Watch's sleep is an estimate); and it never decides anything medical (DOCTRINE non-goals).
  var SHORT_SLEEP = 7;
  function recovery(store, date) {
    var all = store.get("daily", {}), vit = store.get("vitals", {});
    function val(d, f) {
      var r = all[d] || {}, v = vit[d] || {};
      var x = f === "sleep" ? (r.sleep != null ? r.sleep : v.sleepHours) : v[f];
      return typeof x === "number" && isFinite(x) ? x : null;
    }
    function span(f, from, n) { var xs = []; for (var i = from; i < from + n; i++) { var x = val(addDays(date, -i), f); if (x != null) xs.push(x); } return xs; }
    function mean(xs) { return xs.reduce(function (a, b) { return a + b; }, 0) / xs.length; }
    function median(xs) { var y = xs.slice().sort(function (a, b) { return a - b; }), h = y.length >> 1; return y.length % 2 ? y[h] : (y[h - 1] + y[h]) / 2; }
    function sd(xs) { var m = mean(xs); return Math.sqrt(mean(xs.map(function (x) { return (x - m) * (x - m); }))); }
    var why = [];
    var nights = span("sleep", 0, 7), short = nights.filter(function (h) { return h < SHORT_SLEEP; }).length;
    if (nights.length >= 5 && short >= 4) why.push("sleep was under " + SHORT_SLEEP + " hours on " + short + " of the last " + nights.length + " nights");
    [["restingHR", 1, "resting heart rate has run above your usual for a week"], ["hrvMs", -1, "HRV has run below your usual for a week"]].forEach(function (t) {
      var wk = span(t[0], 0, 7), base = span(t[0], 7, 28);
      if (wk.length < 5 || base.length < 14) return;
      if (t[1] * (median(wk) - mean(base)) > sd(base) && sd(base) > 0) why.push(t[2]);
    });
    return { recover: why.length > 0, why: why.join(", and "), sleep: nights.length >= 5 && short >= 4 };
  }

  // ---------- what was trained on a day, for Mise: minutes keyed by kind (plan Step 2B) ----------
  // {lift: 55, tennis: 60}. A session without the clock counts its planned minutes. Kinds no longer
  // there are sent as null, so the patch removes them; nothing trained removes the field.
  function trainedPatch(store, date, P) {
    var out = {}, n = 0;
    sessionFiledOn(store, date).filter(function (s) { return Object.keys(s.lifts || {}).some(function (k) { return s.lifts[k].r != null; }); }).forEach(function (s) {
      var t = P.sessions[s.template], m = s.minutes || (t ? estimateMinutes(t, date, P) : 0);
      out.lift = (out.lift || 0) + m; n++;
    });
    activities(store).filter(function (a) { return a.date === date; }).forEach(function (a) { out[a.kind] = (out[a.kind] || 0) + (+a.minutes || 0); n++; });
    if (!n) return { trained: null };
    Object.keys(day(store, date).trained || {}).forEach(function (k) { if (!(k in out)) out[k] = null; });
    return { trained: out };
  }

  // ---------- activities: everything trained is in the record (P5) ----------
  function activities(store) { return store.get("activities", []); }
  function conditioningThisWeek(store, date) {
    var ws = weekStart(date), we = addDays(ws, 6);
    return activities(store).filter(function (a) { return a.conditioning && a.date >= ws && a.date <= we; });
  }

  // ---------- the routine card, in the order the day happens (P14, decision 0003) ----------
  function wallSquatsThisWeek(store, date) {
    var all = store.get("daily", {}), ws = weekStart(date), n = 0;
    for (var i = 0; i < 7; i++) { var r = all[addDays(ws, i)]; if (r && r.routine && r.routine.wallsquat) n++; }
    return n;
  }
  function sessionFiledOn(store, date) { return sessions(store).filter(function (s) { return s.date === date; }); }

  // ---------- the wake follows the night (David, 12/3) ----------
  // "the anvil times are always the static wake up at 6:30am but that has not really been the plan"
  // (he woke at 7 and 8 the two days before). Sleep regularity predicts health and grades about as
  // well as sleep length does (Phillips 2017 Sci Rep; Windred 2024 Sleep), so the wake does not float
  // freely either: it moves inside a window, the profile's wake to its wakeLatest (one hour later when
  // unnamed). Inside the window the alarm gives the night its full sleep; past the window the window
  // wins and the fix for a short night is an earlier one, not a later morning.
  function wakeWindow(prof, date) {
    var wd = weekday(date), d = wd === 0 || wd === 6 ? prof.training.days.weekend : prof.training.days.weekday;
    return { from: d.wake, to: d.wakeLatest || addMinutes(d.wake, 60) };
  }
  // The alarm for the morning of `date`, for someone asleep by bedHM the night before. Sleep need is
  // the profile's sleepHours (7.5 h when unnamed) plus 15 min to fall asleep.
  function alarmFor(prof, date, bedHM) {
    var w = wakeWindow(prof, date), need = Math.round((prof.training.sleepHours || 7.5) * 60);
    var bed = minutesOf(bedHM); if (bed < 720) bed += 1440;          // 12:30 am is after 11 pm
    var want = bed + 15 + need - 1440, lo = minutesOf(w.from), hi = minutesOf(w.to);
    var at = Math.max(lo, Math.min(hi, want));
    return { at: addMinutes("00:00", at), want: addMinutes("00:00", Math.max(0, want)), short: want > hi,
      hours: Math.round((at + 1440 - bed - 15) / 15) / 4, from: w.from, to: w.to };
  }

  function routine(store, date, prof, P, nowHM) {
    var T = prof.training, wd = weekday(date), weekend = wd === 0 || wd === 6;
    var plan = weekend ? T.days.weekend : T.days.weekday;
    var row = day(store, date), r = row.routine || {}, sup = row.supplements || {};
    // The morning runs from the moment he is up: the "up" tick keeps its time (wakeAt), and every
    // later morning time moves by however far that landed past the planned wake. No extra tap.
    var win = wakeWindow(prof, date), upAt = r.wake && r.wakeAt ? r.wakeAt : null;
    var shift = upAt ? Math.max(0, minutesOf(upAt) - minutesOf(plan.wake)) : 0;
    function mv(t) { return t ? addMinutes(t, shift) : t; }
    var times = { wake: upAt || plan.wake, supps: mv(plan.supps), out: mv(plan.out), gym: mv(plan.gym) };
    var y = addDays(date, -1), yrow = day(store, y);
    var morning = [], dayItems = [], evening = [];
    var hasCheckin = row.weight != null || row.sleep != null || row.pushups != null;

    morning.push({ key: "wake", label: "Up, standing", time: upAt, kind: "tick", done: !!r.wake,
      detail: upAt ? "Up at " + hm(upAt) + (shift ? "; the morning below moved with you" : "") : "Alarm window " + hm(win.from) + " to " + hm(win.to) + ", set last night from your bedtime" });
    morning.push({ key: "weigh", label: "Bathroom, then weigh in", time: null, kind: "checkin", done: row.weight != null, detail: "Before water or food. Recorded by the check-in" });
    morning.push({ key: "pushups", label: T.pushups != null ? T.pushups + " push-ups" : "Push-ups", time: null, kind: "checkin", done: row.pushups != null, detail: "Recorded by the check-in" });
    morning.push({ key: "checkin", label: "Check-in: weight, sleep, push-ups", time: null, kind: "checkin", done: hasCheckin, remind: addMinutes(times.wake, 10) });
    // Lights out is a clock fact about last night, ticked this morning. It is recorded on TODAY's row
    // (routine.lightsOutLastNight): the app never writes to a past day (David, 10/13).
    var yWd = weekday(y);
    if (T.evening.rulesOn.indexOf(yWd) !== -1) {
      morning.push({ key: "lightsOutLastNight", label: "Lights out by " + hm(T.evening.lightsOut) + " last night", time: null, kind: "tick", done: !!r.lightsOutLastNight, detail: "A clock fact, ticked this morning" });
    }
    // The order the morning actually happens (10/16): supplements with breakfast at home, out the
    // door, then the gym. Nothing is taken after leaving except what goes with the noon caffeine.
    // The gym's own line (where, what after) is the profile's, not the code's.
    T.supplements.filter(function (s) { return s.when === "morning"; }).forEach(function (s, i) {
      morning.push({ key: s.id, label: s.name + " " + s.dose, time: i === 0 ? times.supps : null, kind: "supp", done: !!sup[s.id], remind: times.supps, group: "breakfast supplements" });
    });
    if (times.out) morning.push({ key: "out", label: "Out the door", time: times.out, kind: "tick", done: !!r.out });
    var filed = sessionFiledOn(store, date);
    morning.push({ key: "gym", label: T.gymLabel || "Gym", time: times.gym, kind: "session", done: filed.length > 0, remind: addMinutes(times.gym, 80), detail: filed.length ? "Filed: " + filed.map(function (s) { return P.sessions[s.template] ? P.sessions[s.template].name : s.template; }).join(", ") : "Opens the Gym tab" });

    T.supplements.filter(function (s) { return s.when === "noon"; }).forEach(function (s, i) {
      dayItems.push({ key: s.id, label: s.name + " " + s.dose, time: i === 0 ? T.noon : null, kind: "supp", done: !!sup[s.id], remind: T.noon, group: "noon caffeine", detail: s.note || null });
    });
    if (T.water) dayItems.push({ key: "water", label: "Water, " + T.water.what, time: null, kind: "tick", done: !!r.water, remind: T.water.remind });
    if (wd === P.conditioning.day) {
      var c = conditioningThisWeek(store, date);
      dayItems.push({ key: "conditioning", label: "Conditioning: " + P.conditioning.what, time: null, kind: "activity", done: c.length > 0, detail: c.length ? "Logged: " + c.map(function (a) { return a.kind + " " + a.minutes + " min, " + label(a.date); }).join("; ") : null });
    }
    if (wd === 0) dayItems.push({ key: "waist", label: "Waist, measured at the navel", time: null, kind: "number", done: row.waist != null, value: row.waist, detail: "Weekly, next to the 7-day weight average" });

    var rules = T.evening.rulesOn.indexOf(wd) !== -1, E = T.evening;
    if (rules && E.kitchen) evening.push({ key: "kitchen", label: "Last plate, kitchen closed", time: E.kitchen, kind: "tick", done: !!r.kitchen });
    var mag = T.supplements.filter(function (s) { return s.when === "evening"; });
    mag.forEach(function (s) { evening.push({ key: s.id, label: s.name + " " + s.dose, time: rules ? E.magnesium : null, kind: "supp", done: !!sup[s.id], remind: E.magnesium }); });
    if (P.mobility && P.mobility.days.indexOf(wd) !== -1 && date >= P.mobility.from) {
      evening.push({ key: "mobility", label: "Mobility, about " + Math.round(coreSteps(P, P.mobilitySession).total / 60) + " min, timed", time: null, kind: "mobility", done: !!r.mobility, detail: "Hips, ankles, upper back, serving shoulder" });
    }
    // The Core Session is a must every day (David, 10/13), so it is on the card, not behind a menu.
    var cs = coreForDate(date, P), cdone = r.core;
    evening.push({ key: "core", label: "Core Session: " + (cdone && coreById(P, cdone) ? coreById(P, cdone).name : cs.name) + ", about " + Math.round(coreSteps(P, cdone && coreById(P, cdone) ? coreById(P, cdone) : cs).total / 60) + " min", time: null, kind: "core", done: !!cdone, remind: T.core && T.core.remind, detail: cdone ? "Done" : "On the floor, no equipment. Morning or before bed" });
    evening.push({ key: "firstLine", label: E.listLabel || "Tomorrow's first line: one physical action", time: rules ? E.firstLine : null, kind: "text", done: !!(r.firstLine && r.firstLine.trim()), value: r.firstLine || "", remind: E.firstLine });
    evening.push({ key: "read", label: T.readWhat ? "Read " + T.readWhat : "Read", time: rules ? E.read : null, kind: "tick", done: !!r.read });
    if (rules) evening.push({ key: "lightsOutNote", label: "Lights out " + hm(E.lightsOut) + ". Tick it tomorrow morning", time: E.lightsOut, kind: "note", done: false });
    // Tonight's alarm, from the later of now and lights out (David, 12/3: the wake shifts with when
    // he can get to bed). Shown from 6:00 pm; a note, never a tick, so logging gains no action (P4).
    if (nowHM && (minutesOf(nowHM) >= 1080 || minutesOf(nowHM) < 240)) {
      var bedAt = nowHM;
      if (rules && E.lightsOut) { var nb = minutesOf(nowHM), lb = minutesOf(E.lightsOut); if ((nb < 720 ? nb + 1440 : nb) < (lb < 720 ? lb + 1440 : lb)) bedAt = E.lightsOut; }
      // past midnight the date has already turned, so the alarm is for this same date
      var A = alarmFor(prof, minutesOf(nowHM) < 240 ? date : addDays(date, 1), bedAt);
      // past midnight it carries no time, so the clock sort keeps it last instead of first
      evening.push({ key: "alarm", kind: "note", done: false, time: minutesOf(bedAt) < 720 ? null : bedAt,
        label: "Alarm " + hm(A.at) + (A.short ? ", the end of your window: about " + A.hours + " h of sleep. An earlier night tomorrow pays it back" : ": " + A.hours + " h of sleep if asleep by " + hm(bedAt)) });
    }
    if (T.reward) evening.push({ key: "reward", label: "Took it: " + T.reward, time: null, kind: "tick", done: !!r.reward, detail: "Earned when the spine and the day's work are done" });

    // The ramp (11/30, David: "what need to get steadily added in"): a row named in the profile's
    // training.ramp with a start date later than this day does not exist yet. Absent, not greyed
    // (habit-ramp council 8/05: "every item above the current level does not exist"). One new
    // habit a week, so a long card never greets a day that has not earned it.
    var ramp = T.ramp || {};
    function live(it) { return !ramp[it.key] || ramp[it.key] <= date; }
    morning = morning.filter(live); dayItems = dayItems.filter(live); evening = byClock(evening.filter(live));

    return {
      morning: morning, day: dayItems, evening: evening, weekend: weekend, rulesTonight: rules,
      lastFirstLine: (yrow.routine && yrow.routine.firstLine) || null
    };
  }

  // The evening in the order the clock runs (11/30: the night-before list at 10:15 pm now comes
  // before magnesium at 10:30 pm). A row with no time keeps its place after the row before it.
  function byClock(items) {
    var last = "00:00";
    return items.map(function (it, i) { if (it.time) last = it.time; return { it: it, at: it.time || last, i: i }; })
      .sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : a.i - b.i; })
      .map(function (x) { return x.it; });
  }

  // The nights the clock rules apply, read from the profile, never typed into a sentence:
  // [0,1,2,3,4] -> "Sun to Thu", [1,3] -> "Mon, Wed", [] -> "".
  function nightsLabel(days) {
    var d = (days || []).slice().sort(function (a, b) { return a - b; });
    if (!d.length) return "";
    if (d.length === 7) return "every night";
    var run = d.length >= 3 && d[d.length - 1] - d[0] === d.length - 1;
    return run ? DAYS[d[0]] + " to " + DAYS[d[d.length - 1]] : d.map(function (i) { return DAYS[i]; }).join(", ");
  }

  // ---------- Core Sessions: rotation by date, a timeline built from the data ----------
  function coreById(P, id) {
    if (P.mobilitySession && id === P.mobilitySession.id) return P.mobilitySession;
    return P.core.sessions.filter(function (x) { return x.id === id; })[0] || null;
  }
  function moveOf(P, id) { return P.core.moves[id] || (P.mobilityMoves || {})[id]; }
  function coreForDate(date, P) { var n = P.core.sessions.length, i = ((daysBetween("2026-01-04", date) % n) + n) % n; return P.core.sessions[i]; }
  // Steps: a lead-in, then each move and its rest. Durations in seconds; the clock is derived from
  // a start stamp by the page, so a backgrounded phone never drifts the session.
  function coreSteps(P, cs) {
    var steps = [{ kind: "lead", secs: P.core.leadIn, move: cs.moves[0][0] }], total = P.core.leadIn;
    cs.moves.forEach(function (m, i) {
      steps.push({ kind: "work", secs: m[1], move: m[0] }); total += m[1];
      var next = cs.moves[i + 1];
      if (next && m[2] > 0) { steps.push({ kind: "rest", secs: m[2], move: next[0] }); total += m[2]; }
    });
    var at = 0; steps.forEach(function (s) { s.from = at; at += s.secs; });
    return { steps: steps, total: total };
  }
  function coreAt(P, cs, elapsed) {
    var T = coreSteps(P, cs);
    if (elapsed >= T.total) return { done: true, total: T.total };
    for (var i = 0; i < T.steps.length; i++) {
      var s = T.steps[i];
      if (elapsed < s.from + s.secs) return { i: i, step: s, left: Math.ceil(s.from + s.secs - elapsed), next: T.steps[i + 1] || null, total: T.total, steps: T.steps };
    }
  }

  // Which items a reminder may fire for right now: due, unrecorded, today only (P15).
  // Read from the record at the moment of asking, so a recorded item can never fire.
  function dueNow(store, today, nowHM, prof, P) {
    var R = routine(store, today, prof, P), out = [];
    [].concat(R.morning, R.day, R.evening).forEach(function (it) {
      // only the items decision 0004 names carry a reminder: check-in, supplements, the session,
      // water and the evening routine. The wake line is the phone alarm's job, not a notification's.
      var at = it.remind;
      if (!at || it.done || it.kind === "note") return;
      if (minutesOf(nowHM) >= minutesOf(at)) out.push(it);
    });
    // supplements share one reminder per group
    var seen = {}, merged = [];
    out.forEach(function (it) {
      var k = it.group || it.key;
      if (seen[k]) { seen[k].names.push(it.label); return; }
      seen[k] = { key: k, label: it.group ? it.group : it.label, names: [it.label], kind: it.kind };
      merged.push(seen[k]);
    });
    return merged;
  }

  // ---------- the phone-reminder server's copy of today (decision 0004 via ntfy) ----------
  // The server cannot read the record, so the page hands it today's reminder items with their
  // recorded state every time the record changes. It fires only for what is still open.
  // atMs(date, "HH:MM") turns a profile time into an instant on this device's clock.
  function pushDay(store, date, prof, P, atMs) {
    var R = routine(store, date, prof, P), items = [];
    [].concat(R.morning, R.day, R.evening).forEach(function (it) {
      if (!it.remind || it.kind === "note") return;
      items.push({ key: it.key, label: it.label, group: it.group || null, at: atMs(date, it.remind), done: !!it.done });
    });
    var rem = prof.training.reminders;
    return { date: date, on: !!rem.on, every: rem.repeatMinutes * 60000, from: atMs(date, "00:00"), until: atMs(addDays(date, 1), "00:00"), items: items };
  }

  // A set logged with no clock running starts the clock at that set's own log time (David, 12/5: "the
  // workout clock should automatically start if I record a set ... I could start it manually before
  // then"). A manual start is never moved. Un-logging the only set takes an auto-started clock back
  // off, so a mis-tap leaves no clock running. Mutates the draft; true when it changed.
  function autoClock(draft) {
    if (!draft) return false;
    var ats = Object.keys(draft.lifts || {}).map(function (id) { return draft.lifts[id]; }).filter(function (t) { return t && t.logged && t.at; }).map(function (t) { return t.at; });
    if (!draft.startedAt && ats.length) { draft.startedAt = Math.min.apply(null, ats); draft.autoStart = true; return true; }
    if (draft.autoStart && !ats.length) { delete draft.startedAt; delete draft.autoStart; return true; }
    return false;
  }
  function liftLo(P, tid, lid) { var t = P.sessions[tid], l = t && t.lifts.filter(function (x) { return x.id === lid; })[0]; return l ? l.lo : null; }
  // ---------- filing a session: id is the merge key (decision 0007); partial counts (decision 0009) ----------
  function fileSession(store, draft, P) {
    var logged = {};
    Object.keys(draft.lifts || {}).forEach(function (lid) {
      var t = draft.lifts[lid];
      if (t.logged || (t.note && t.note.trim())) logged[lid] = { key: t.key, w: t.logged ? t.w : null, r: t.logged ? t.r : null, note: t.note || undefined, why: t.logged && WHY[t.why] && t.r != null && t.r < (liftLo(P, draft.template, lid) || Infinity) ? t.why : undefined };
    });
    var all = sessions(store);
    var seq = all.length ? Math.max.apply(null, all.map(function (s) { return s.seq || 0; })) + 1 : 1;
    var rec = { id: draft.id, programme: P.id, template: draft.template, date: draft.date, lifts: logged, seq: seq };
    // the workout clock: minutes from Start to filing; an hour past the budget-plus-margin is a clock left running, not a session
    if (draft.startedAt) { var m = Math.round((Date.now() - draft.startedAt) / 60000); if (m > 0 && m <= 240) rec.minutes = m; }
    // filed in a poor week: its repeats were prescribed, so the stall check skips them
    if (recovery(store, draft.date).recover) rec.recover = true;
    var i = all.findIndex(function (s) { return s.id === rec.id; });
    if (i >= 0) all[i] = rec; else all.push(rec);
    store.set("sessions", all);
    store.del("draft");
    return rec;
  }

  // A draft left from an earlier day: what was logged then was recorded then, so it is filed under
  // its own date and nothing is lost. Returns the filed record (the caller must queue it for sync,
  // or the next pull drops it: Tribunal 10/17), or null when the draft held no logged set. The
  // same rule as the File button: a note alone ("skipped, shoulder") is not a session and must
  // not move the queue on.
  function fileStaleDraft(store, today, P) {
    var old = store.get("draft", null);
    if (!old || old.date === today) return null;
    var kept = Object.keys(old.lifts || {}).some(function (k) { return old.lifts[k].logged; });
    if (!kept) { store.del("draft"); return null; }
    return fileSession(store, old, P);
  }

  // Secrets never leave the phone in an export, and an import never replaces them: the GitHub
  // token, and the reminder server's pairing (its url and bearer key, Tribunal 10/17).
  var SECRET = ["anvil.pat", "anvil.v2.push"];
  function portableKey(k) {
    return k.indexOf("anvil.") === 0 && !SECRET.some(function (p) { return k.indexOf(p) === 0; });
  }

  var api = {
    dateKey: dateKey, parseKey: parseKey, addDays: addDays, weekday: weekday, weekStart: weekStart, daysBetween: daysBetween,
    label: label, longLabel: longLabel, hm: hm, nightsLabel: nightsLabel, minutesOf: minutesOf, addMinutes: addMinutes, DAYS: DAYS,
    makeStore: makeStore, upsertDay: upsertDay, day: day, uid: uid,
    profile: profile, withShared: withShared, saveTraining: saveTraining,
    planCheck: planCheck, nextInQueue: nextInQueue, filedFor: filedFor, sessions: sessions,
    pkey: pkey, history: history, prescribe: prescribe, progressChart: progressChart,
    estimateMinutes: estimateMinutes, pace: pace, autoClock: autoClock, recovery: recovery, trainedPatch: trainedPatch, WHY: WHY, liveSets: liveSets, effort: effort, restLabel: restLabel,
    inDeload: inDeload, blockWeek: blockWeek, sessionsUntil: sessionsUntil,
    avg7: avg7, lastValue: lastValue, activities: activities, conditioningThisWeek: conditioningThisWeek,
    wallSquatsThisWeek: wallSquatsThisWeek, sessionFiledOn: sessionFiledOn,
    routine: routine, wakeWindow: wakeWindow, alarmFor: alarmFor, dueNow: dueNow, fileSession: fileSession, fileStaleDraft: fileStaleDraft, portableKey: portableKey, lastNote: lastNote, moveOf: moveOf,
    coreById: coreById, coreForDate: coreForDate, coreSteps: coreSteps, coreAt: coreAt, pushDay: pushDay
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.AnvilCore = api;
})(this);
