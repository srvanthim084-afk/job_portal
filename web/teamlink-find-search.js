/*
 * Find Candidates: the keyword boxes are answered by the server (GET /api/candidates/find-match), which also reads resume
 * text, education, the applied job and the mobile number, understands AND / OR / NOT / "exact phrase", and says why each
 * person matched. Every other filter stays where it was. With "Search in" set to title or skills only, nothing changes.
 */
(function () {
  'use strict';
  var prev = window.getFilteredCandidates;
  if (typeof prev !== 'function') return;
  var cache = {};          /* query -> { id: match } once it has arrived; null while on the way */

  function quote(t) { return /\s/.test(t) ? '"' + t.replace(/"/g, '') + '"' : t; }
  function list(v) { return String(v || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }

  /* one query out of the boxes: the main box as typed, "all" words one by one, "any" words as OR, excluded ones as -word */
  function queryOf(b, a) {
    var out = [];
    if (String(b.keyword || '').trim()) out.push(String(b.keyword).trim());
    list(b.allKeywords).forEach(function (t) { out.push(quote(t)); });
    if (list(b.anyKeywords).length) out.push(list(b.anyKeywords).map(quote).join(' OR '));
    list(a.resumeKeywords).forEach(function (t) { out.push(quote(t)); });
    list(b.excludeKeywords).forEach(function (t) { out.push('-' + quote(t)); });
    return out.join(' ');
  }

  function redraw() {
    var el = document.activeElement;
    if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) { if (typeof window.renderCandidateSearchResults === 'function') window.renderCandidateSearchResults(); return; }
    if (typeof window.render === 'function') window.render();
  }

  window.getFilteredCandidates = function (cands) {
    var s = typeof STATE !== 'undefined' && STATE.candidateSearch;
    var b = s && s.basic, a = (s && s.additional) || {};
    cands.forEach(function (c) {
      c.searchScore = 0; c.searchWhy = null;
      if (!c.previousCompany && c.previousCompanies) c.previousCompany = c.previousCompanies.join(' ');
    });
    var q = b && (!b.searchIn || b.searchIn === 'full') ? queryOf(b, a) : '';
    if (!q) return prev(cands);

    var saved = { keyword: b.keyword, allKeywords: b.allKeywords, anyKeywords: b.anyKeywords, excludeKeywords: b.excludeKeywords };
    var savedResume = a.resumeKeywords;
    b.keyword = ''; b.allKeywords = ''; b.anyKeywords = ''; b.excludeKeywords = ''; a.resumeKeywords = '';
    var rest;
    try { rest = prev(cands); } finally {
      Object.keys(saved).forEach(function (k) { b[k] = saved[k]; });
      a.resumeKeywords = savedResume;
    }

    if (cache[q] === undefined) {
      cache[q] = null;
      TL.api.get('/candidates/find-match?q=' + encodeURIComponent(q)).then(function (r) {
        var byId = {};
        (r.matches || []).forEach(function (m) { byId[m.id] = m; });
        cache[q] = byId;
        redraw();
      }, function () { delete cache[q]; });
    }
    var hit = cache[q];
    if (!hit) return [];
    return rest.filter(function (c) {
      var m = hit[c.id];
      if (!m) return false;
      c.searchScore = m.pct || 0;
      c.searchWhy = m;
      return true;
    });
  };
}());

/*
 * Keyword suggestions (founder 2026-12-28): under Any / All / Exclude keywords and Designation. While typing: the skills and
 * designations that candidates and jobs actually have, most common first. After a comma (or in an empty box): words that
 * go with the ones already chosen ("java" -> "spring boot"). Picking one puts it in the box and searches.
 */
(function () {
  'use strict';
  var FIELD = /updateCandidateSearch\('(basic|additional|employment)','(anyKeywords|allKeywords|excludeKeywords|resumeKeywords|designation)'/;
  var index = null, stamp = '', dd = null, box = null, items = [], at = -1;

  function key(t) { return String(t).toLowerCase().replace(/\s+/g, ' ').trim(); }
  function build() {
    var d = typeof DATA !== 'undefined' ? DATA : {};
    var cands = d.candidates || [], jobs = d.jobs || [], now = cands.length + ':' + jobs.length;
    if (index && stamp === now) return index;
    var terms = {}, rows = [];
    function row(skills, titles) {
      var seen = {};
      [[skills, 'skill'], [titles, 'title']].forEach(function (g) {
        (g[0] || []).forEach(function (raw) {
          var k = key(raw || '');
          if (k.length < 2 || k.length > 40 || /@|^[\d\W]+$/.test(k) || seen[k]) return;
          seen[k] = 1;
          var t = terms[k] || (terms[k] = { k: k, label: String(raw).replace(/\s+/g, ' ').trim(), n: 0, title: g[1] === 'title' });
          t.n++;
        });
      });
      var keys = Object.keys(seen);
      if (keys.length > 1) rows.push(keys);
    }
    cands.forEach(function (c) { if (c) row(c.skills, [c.title, c.preferredRole]); });
    jobs.forEach(function (j) { if (j) row(j.skills, [j.title]); });
    stamp = now;
    return (index = { terms: terms, rows: rows });
  }

  function find(typed, chosen, designationOnly) {
    var ix = build(), q = key(typed), skip = {};
    chosen.forEach(function (c) { skip[key(c)] = 1; });
    var list = Object.keys(ix.terms).map(function (k) { return ix.terms[k]; })
      .filter(function (t) { return !skip[t.k] && (!designationOnly || t.title); });
    if (q) {
      var starts = [], inside = [];
      list.forEach(function (t) {
        if (t.k.indexOf(q) === 0 || t.k.indexOf(' ' + q) > 0) starts.push(t);
        else if (q.length > 2 && t.k.indexOf(q) > 0) inside.push(t);
      });
      var by = function (a, b) { return b.n - a.n; };
      return starts.sort(by).concat(inside.sort(by)).filter(function (t) { return t.k !== q; }).slice(0, 8);
    }
    var want = chosen.map(key).filter(function (k) { return ix.terms[k]; });
    if (want.length) {
      var score = {};
      ix.rows.forEach(function (r) {
        if (!want.some(function (w) { return r.indexOf(w) >= 0; })) return;
        r.forEach(function (k) { if (!skip[k]) score[k] = (score[k] || 0) + 1; });
      });
      var related = list.filter(function (t) { return score[t.k]; }).sort(function (a, b) { return score[b.k] - score[a.k]; }).slice(0, 8);
      if (related.length) return related;
    }
    return list.sort(function (a, b) { return b.n - a.n; }).slice(0, 8);
  }

  function isBox(el) { return el && el.tagName === 'INPUT' && FIELD.test(el.getAttribute('oninput') || ''); }
  function close() { if (dd) dd.remove(); dd = null; box = null; items = []; at = -1; }
  function parts() { var v = box.value.split(','); var typed = v.pop(); return { chosen: v.map(function (x) { return x.trim(); }).filter(Boolean), typed: typed.trim() }; }

  function paint() {
    Array.prototype.forEach.call(dd.querySelectorAll('[data-i]'), function (el) { el.style.background = +el.getAttribute('data-i') === at ? '#eef0ff' : ''; });
  }
  function pick(i) {
    var el = box, p = parts(), t = items[i];
    if (!el || !t) return;
    var designation = /'designation'/.test(el.getAttribute('oninput'));
    el.value = designation ? t.label : p.chosen.concat([t.label]).join(', ') + ', ';
    el.focus();
    el.dispatchEvent(new Event('input', { bubbles: true }));
    if (designation) close();
  }

  function open(el) {
    box = el;
    var p = parts();
    items = find(p.typed, p.chosen, /'designation'/.test(el.getAttribute('oninput')));
    at = -1;
    if (!items.length) { if (dd) dd.remove(); dd = null; return; }
    if (!dd) {
      dd = document.createElement('div');
      dd.id = 'tlKwSuggest';
      dd.style.cssText = 'position:absolute;z-index:9999;background:#fff;border:1px solid #d0d5dd;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.14);padding:4px;max-height:280px;overflow:auto;font-size:13px';
      dd.addEventListener('mousedown', function (e) {
        e.preventDefault();
        var r = e.target.closest('[data-i]');
        if (r) pick(+r.getAttribute('data-i'));
      });
      document.body.appendChild(dd);
    }
    var head = p.typed ? 'Suggestions' : (p.chosen.length ? 'Related keywords' : 'Popular keywords');
    var safe = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); };
    dd.innerHTML = '<div style="padding:4px 10px;font-size:11px;color:#667085">' + head + '</div>' + items.map(function (t, i) {
      return '<div data-i="' + i + '" style="display:flex;justify-content:space-between;gap:12px;padding:7px 10px;border-radius:7px;cursor:pointer"><span>' + safe(t.label) + '</span><span style="color:#98a2b3;font-size:11.5px">' + t.n + '</span></div>';
    }).join('');
    var r = el.getBoundingClientRect();
    dd.style.left = (r.left + window.scrollX) + 'px';
    dd.style.top = (r.bottom + window.scrollY + 4) + 'px';
    dd.style.minWidth = Math.max(220, r.width) + 'px';
  }

  document.addEventListener('input', function (e) { if (isBox(e.target)) { e.target.setAttribute('autocomplete', 'off'); open(e.target); } });
  document.addEventListener('click', function (e) { if (isBox(e.target) && !dd) open(e.target); });
  document.addEventListener('focusin', function (e) { if (isBox(e.target)) { e.target.setAttribute('autocomplete', 'off'); open(e.target); } });
  document.addEventListener('focusout', function (e) { if (e.target === box) setTimeout(function () { if (document.activeElement !== box) close(); }, 150); });
  document.addEventListener('keydown', function (e) {
    if (!dd || e.target !== box) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : (at < 0 ? 0 : -1)) + items.length) % items.length; paint(); }
    else if (e.key === 'Enter' && at >= 0) { e.preventDefault(); e.stopPropagation(); pick(at); }
    else if (e.key === 'Escape') close();
  }, true);
  window.addEventListener('hashchange', close);
})();
