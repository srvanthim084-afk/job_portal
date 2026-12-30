/* TEAMLINK - Admin -> Webmail Resume Import (0188): company (cPanel) mailboxes, interested candidates with a resume only. */
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.__tlWebmailImport) return;
  window.__tlWebmailImport = true;

  var SECTION = 'webmail-import';
  var S = { data: null, error: '', msg: '', busy: false, form: {}, poll: null };
  function h(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(id) { return document.getElementById(id); }
  function api() { return window.TL && window.TL.api; }
  function onPage() { return /^#\/admin\/webmail-import/.test(location.hash || ''); }
  function when(v) { var d = v ? new Date(v) : null; return d && !isNaN(d) ? d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'; }

  function keep() {
    ['recruiterId', 'address', 'password', 'host', 'port'].forEach(function (k) { var el = $('tlwm_' + k); if (el) S.form[k] = el.value; });
  }
  function load() {
    if (!api() || !onPage()) return;
    api().get('/intake/webmail-import').then(function (r) {
      S.data = r; S.error = ''; paint();
      clearTimeout(S.poll);
      if ((r.mailboxes || []).some(function (m) { return m.status === 'processing'; })) S.poll = setTimeout(load, 3000);
    }, function (e) { S.error = (e && e.message) || 'Could not load.'; paint(); });
  }

  function input(k, label, type, ph) {
    return '<label class="tlwm-f"><span>' + label + '</span><input id="tlwm_' + k + '" type="' + type + '" placeholder="' + h(ph || '') + '" value="' + h(S.form[k] || '') + '" autocomplete="off"></label>';
  }
  function body() {
    if (S.error) return '<p class="tlwm-msg bad">' + h(S.error) + '</p>';
    var d = S.data;
    if (!d) return '<p>Loading…</p>';
    var s = d.stats || {};
    var tiles = [['Emails checked', s.checked], ['Interested candidates', s.interested], ['Resumes imported', s.imported],
      ['Emails skipped', s.skipped], ['Duplicates skipped', s.duplicates], ['Failed imports', s.failed]]
      .map(function (t) { return '<div class="tlwm-tile"><b>' + (t[1] || 0) + '</b><span>' + t[0] + '</span></div>'; }).join('');
    var recs = '<label class="tlwm-f"><span>Recruiter</span><select id="tlwm_recruiterId"><option value="">Select recruiter…</option>'
      + d.recruiters.map(function (r) { return '<option value="' + h(r.id) + '"' + (S.form.recruiterId === r.id ? ' selected' : '') + '>' + h(r.name) + '</option>'; }).join('') + '</select></label>';
    var boxes = d.mailboxes.length ? '<table class="table"><thead><tr><th>Mailbox</th><th>Recruiter</th><th>Status</th><th>Last sync</th><th></th></tr></thead><tbody>'
      + d.mailboxes.map(function (m) {
        return '<tr><td>' + h(m.address) + '</td><td>' + h(m.recruiterName || '—') + '</td><td>' + h(m.status) + (m.lastError ? '<br><small>' + h(m.lastError) + '</small>' : '')
          + '</td><td>' + when(m.lastSyncAt) + '</td><td><button class="btn btn-ghost btn-sm" onclick="tlwmSync()">Sync now</button> '
          + '<button class="btn btn-ghost btn-sm" data-id="' + h(m.id) + '" onclick="tlwmDisconnect(this.dataset.id)">Disconnect</button></td></tr>';
      }).join('') + '</tbody></table>' : '<p>No company mailbox connected yet.</p>';
    var recent = d.recent.length ? '<table class="table"><thead><tr><th>Received</th><th>From</th><th>Subject</th><th>Result</th></tr></thead><tbody>'
      + d.recent.map(function (m) {
        return '<tr><td>' + when(m.receivedAt) + '</td><td>' + h(m.from) + '</td><td>' + h(m.subject) + '</td><td><b>' + h(m.status === 'ignored' ? 'Skipped' : m.status) + '</b><br><small>' + h(m.reason || '') + '</small></td></tr>';
      }).join('') + '</tbody></table>' : '<p>No emails checked yet.</p>';
    return '<p>An email is imported only when the sender says they are interested or applying <b>and</b> attaches a resume (PDF, DOC, DOCX).</p>'
      + '<div class="tlwm-tiles">' + tiles + '</div>'
      + '<div class="tlwm-card"><h3>Connect cPanel Webmail (IMAP SSL)</h3>'
      + (d.canStoreCredentials ? '' : '<p class="tlwm-msg bad">The server cannot store passwords yet (INTEGRATION_SECRET_KEY is not set).</p>')
      + '<div class="tlwm-grid">' + recs + input('address', 'Email address', 'email', 'careers@yourcompany.com') + input('password', 'Mailbox password', 'password')
      + input('host', 'IMAP server', 'text', 'mail.yourcompany.com') + input('port', 'Port', 'number', '993') + '</div>'
      + (S.msg ? '<p class="tlwm-msg">' + h(S.msg) + '</p>' : '')
      + '<button class="btn btn-primary" onclick="tlwmConnect()"' + (S.busy ? ' disabled' : '') + '>' + (S.busy ? 'Checking…' : 'Test and connect') + '</button></div>'
      + '<div class="tlwm-card"><h3>Mailboxes</h3>' + boxes + '</div>'
      + '<div class="tlwm-card" style="overflow:auto"><h3>Last emails checked</h3>' + recent + '</div>';
  }
  function paint() { var root = $('tlwmRoot'); if (!root || !onPage()) return; keep(); root.innerHTML = body(); }

  window.tlwmConnect = function () {
    keep();
    S.busy = true; S.msg = ''; paint();
    api().post('/intake/webmail-connections', { recruiterId: S.form.recruiterId || '', address: S.form.address || '', password: S.form.password || '',
      host: S.form.host || undefined, port: S.form.port || undefined }).then(function (r) {
      S.busy = false; S.form = {}; var p = $('tlwm_password'); if (p) p.value = ''; S.msg = r.message; load();
    }, function (e) {
      var d = e && (e.details || (e.body && e.body.error && e.body.error.details));
      S.busy = false; S.msg = (e && e.message || 'Could not connect.') + (d ? ' ' + Object.keys(d).map(function (k) { return d[k]; }).join(' ') : ''); paint();
    });
  };
  window.tlwmSync = function () {
    S.msg = 'Syncing…'; paint();
    api().post('/intake/sync', {}).then(function () { S.msg = 'Sync finished.'; load(); }, function (e) { S.msg = (e && e.message) || 'Sync failed.'; load(); });
  };
  window.tlwmDisconnect = function (id) {
    if (!window.confirm('Disconnect this mailbox? Its emails are no longer read.')) return;
    api().post('/intake/mailboxes/' + encodeURIComponent(id) + '/disconnect', {}).then(load, function (e) { S.msg = (e && e.message) || 'Could not disconnect.'; paint(); });
  };

  function install() {
    if (typeof window.pageAdminDash !== 'function' || typeof window.dashShell !== 'function') return false;
    var st = document.createElement('style');
    st.textContent = '.tlwm-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:12px 0}'
      + '.tlwm-tile,.tlwm-card{background:var(--card,#fff);border:1px solid var(--line,#e3e8ef);border-radius:12px;padding:14px}.tlwm-card{margin:0 0 16px}'
      + '.tlwm-tile b{display:block;font-size:24px}.tlwm-tile span{font-size:12px;color:#5f7183}'
      + '.tlwm-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin:8px 0}'
      + '.tlwm-f{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700}.tlwm-f input,.tlwm-f select{border:1px solid #d7dfea;border-radius:8px;padding:8px 10px;font:inherit}'
      + '.tlwm-msg{font-size:13px;font-weight:600}.tlwm-msg.bad{color:#b42318}';
    document.head.appendChild(st);
    try {
      var nav = (typeof NAV_CONFIG !== 'undefined' && NAV_CONFIG.admin) || null;
      if (nav && !nav.some(function (n) { return n[0] === SECTION; })) nav.push([SECTION, 'Webmail Resume Import', '📨']);
    } catch (e) { /* reachable by URL */ }
    var prev = window.pageAdminDash;
    window.pageAdminDash = function (section) {
      if (section !== SECTION) return prev.apply(this, arguments);
      keep();
      setTimeout(function () { if (S.data) paint(); load(); }, 0);
      return window.dashShell('admin', SECTION, 'Webmail Resume Import', 'Admin · Integrations', '<div id="tlwmRoot">Loading…</div>');
    };
    if (onPage() && window.STATE && STATE.session && STATE.session.role === 'admin' && typeof window.render === 'function') window.render();
    return true;
  }
  var tries = 0;
  function boot() { if (!install() && tries++ < 40) setTimeout(boot, 250); }
  if (document.readyState === 'complete') setTimeout(boot, 0);
  else window.addEventListener('load', function () { setTimeout(boot, 0); });
})();
