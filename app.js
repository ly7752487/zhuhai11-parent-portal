(function () {
  'use strict';

  var CFG = Object.assign({
    pageTitle: 'Student Growth Portal',
    supabaseUrl: '',
    supabaseAnonKey: '',
    authEmailDomain: 'parents.school',
    storageBucket: 'parent-files',
    demo: false
  }, window.PARENT_PORTAL_CONFIG || {});

  var SESSION_KEY = 'parent_portal_session_v2';
  var LAST_CHILD_KEY = 'parent_portal_last_child_v1';

  var KIND = {
    summary: { label: 'Overview', order: 1 },
    profile: { label: 'Student Profile', order: 5 },
    homework: { label: 'Homework', order: 10 },
    exam: { label: 'Exams', order: 20 },
    classroom: { label: 'Classroom', order: 30 },
    attendance: { label: 'Attendance', order: 35 },
    record: { label: 'Growth Records', order: 40 },
    quality: { label: 'Holistic Development', order: 50 },
    honor: { label: 'Honors', order: 60 },
    comment: { label: 'Teacher Comments', order: 70 },
    report: { label: 'Growth Report', order: 80 },
    notice: { label: 'Notices', order: 90 }
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function trimNum(v) {
    var n = Number(v);
    return isFinite(n) ? String(Number(n.toFixed(1))) : String(v == null ? '' : v);
  }
  function parseDate(s) {
    if (!s) return null;
    var d = new Date(String(s).slice(0, 10) + 'T00:00:00');
    return isNaN(d.getTime()) ? null : d;
  }
  function dateParts(s) {
    var d = parseDate(s);
    if (!d) return { day: '--', month: '', full: 'Date not set' };
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return {
      day: ('0' + d.getDate()).slice(-2),
      month: months[d.getMonth()],
      full: d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2)
    };
  }
  function formatDateTime(s) {
    if (!s) return '';
    var d = new Date(s);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2) +
      ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }
  function scoreText(r) {
    if (r.score !== null && r.score !== undefined && r.score !== '') {
      return r.full_score !== null && r.full_score !== undefined && r.full_score !== ''
        ? trimNum(r.score) + ' / ' + trimNum(r.full_score)
        : trimNum(r.score);
    }
    return r.score_label || '';
  }
  function isPdfFile(file) {
    return file && (/pdf/i.test(String(file.mime || '')) || /\.pdf$/i.test(String(file.file_name || '')));
  }
  function kindInfo(kind) { return KIND[kind] || { label: 'Record', order: 90 }; }
  function showToast(text, ms) {
    var el = $('#toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(function () { el.hidden = true; }, ms || 2400);
  }
  function setButtonBusy(btn, busy, text) {
    if (!btn) return;
    if (busy) {
      btn.dataset.label = btn.textContent;
      btn.textContent = text || 'Please wait';
      btn.disabled = true;
    } else {
      btn.textContent = btn.dataset.label || btn.textContent;
      btn.disabled = false;
    }
  }

  function PortalError(message, status) {
    this.name = 'PortalError';
    this.message = message;
    this.status = status || 0;
  }
  PortalError.prototype = Object.create(Error.prototype);

  function readableApiError(status, data) {
    var raw = String((data && (data.error_description || data.msg || data.message || data.error)) || '');
    if (status === 400 && /invalid_grant|invalid login|invalid credentials|email not confirmed/i.test(raw)) {
      return 'Incorrect access code or password.';
    }
    if (status === 401) return 'Your session has expired. Please sign in again.';
    if (status === 403) return 'This account does not have permission to view this content.';
    if (status === 429) return 'Too many requests. Please try again later.';
    if (status >= 500) return 'The service is temporarily unavailable. Please try again later.';
    if (/failed to fetch|networkerror|load failed/i.test(raw)) return 'Network connection failed. Check your connection and try again.';
    return 'The operation was not successful. Please try again later.';
  }

  function PortalApi(config) {
    this.config = config;
    this.base = String(config.supabaseUrl || '').replace(/\/+$/, '');
    this.key = String(config.supabaseAnonKey || '').trim();
    this.bucket = String(config.storageBucket || 'parent-files');
    this.domain = String(config.authEmailDomain || 'parents.school').replace(/^@/, '');
    this.localPreview = !!config.localPreview;
    this.demo = !!config.demo || this.localPreview;
    this.session = null;
  }

  PortalApi.prototype.normalizeLogin = function (code) {
    var v = String(code || '').trim();
    if (v.indexOf('@') >= 0) return v.toLowerCase();
    var local = v.toLowerCase().replace(/\s+/g, '').replace(/[^a-z0-9._+-]/g, '');
    return local ? local + '@' + this.domain : '';
  };

  PortalApi.prototype.storeSession = function (data, email) {
    var expiresAt = data.expires_at || (Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600));
    this.session = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: Number(expiresAt),
      user: data.user || (this.session && this.session.user) || {},
      email: email || (this.session && this.session.email) || ''
    };
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(this.session)); } catch (e) { }
    return this.session;
  };

  PortalApi.prototype.restoreSession = async function () {
    if (this.demo) {
      try {
        var d = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
        if (d && d.demo) { this.session = d; return d; }
      } catch (e) { }
      return null;
    }
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch (e) { }
    if (!saved || !saved.refresh_token) return null;
    this.session = saved;
    if (!saved.expires_at || saved.expires_at <= Math.floor(Date.now() / 1000) + 45) {
      try { await this.refresh(); } catch (e) { this.clearSession(); return null; }
    }
    return this.session;
  };

  PortalApi.prototype.clearSession = function () {
    this.session = null;
    try { localStorage.removeItem(SESSION_KEY); } catch (e) { }
  };

  PortalApi.prototype.authFetch = async function (path, body) {
    var res;
    try {
      res = await fetch(this.base + path, {
        method: 'POST',
        headers: { 'apikey': this.key, 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {})
      });
    } catch (e) {
      throw new PortalError('Network connection failed. Check your connection and try again.');
    }
    var text = await res.text(), data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) throw new PortalError(readableApiError(res.status, data), res.status);
    return data;
  };

  PortalApi.prototype.localJson = async function (path, options) {
    options = options || {};
    var res;
    try {
      res = await fetch(path, {
        method: options.method || 'GET',
        headers: options.body !== undefined ? { 'Content-Type': 'application/json' } : {},
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined
      });
    } catch (e) {
      throw new PortalError('Network connection failed. Check your connection and try again.');
    }
    var text = await res.text(), data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) throw new PortalError((data && data.error) || readableApiError(res.status, data), res.status);
    return data;
  };

  PortalApi.prototype.signIn = async function (code, password) {
    if (this.localPreview) {
      if (!String(code || '').trim() || !String(password || '')) throw new PortalError('Enter your access code and password.');
      var localData = await this.localJson('/api/local/login', {
        method: 'POST',
        body: { code: String(code || '').trim(), password: String(password || '') }
      });
      this.session = localData.session;
      try { localStorage.setItem(SESSION_KEY, JSON.stringify(this.session)); } catch (e) { }
      return this.session;
    }
    if (this.demo) {
      if (!String(code || '').trim() || !String(password || '')) throw new PortalError('Enter your access code and password.');
      this.session = {
        demo: true,
        access_token: 'demo-token',
        refresh_token: 'demo-refresh',
        expires_at: Math.floor(Date.now() / 1000) + 86400,
        user: { id: 'demo-parent', email: 'demo@parents.school' },
        email: String(code || '').trim().toLowerCase() + '@demo'
      };
      try { localStorage.setItem(SESSION_KEY, JSON.stringify(this.session)); } catch (e) { }
      return this.session;
    }
    var email = this.normalizeLogin(code);
    if (!email) throw new PortalError('Invalid access code. Please check the code provided by the teacher.');
    var data = await this.authFetch('/auth/v1/token?grant_type=password', { email: email, password: password });
    return this.storeSession(data, email);
  };

  PortalApi.prototype.refresh = async function () {
    if (this.demo || !this.session || !this.session.refresh_token) throw new PortalError('Your session has expired. Please sign in again.', 401);
    var data = await this.authFetch('/auth/v1/token?grant_type=refresh_token', { refresh_token: this.session.refresh_token });
    return this.storeSession(data, this.session.email);
  };

  PortalApi.prototype.signOut = async function () {
    var current = this.session;
    this.clearSession();
    if (this.demo || !current) return;
    try {
      await fetch(this.base + '/auth/v1/logout', {
        method: 'POST',
        headers: { 'apikey': this.key, 'Authorization': 'Bearer ' + current.access_token }
      });
    } catch (e) { }
  };

  PortalApi.prototype.rest = async function (path, options) {
    options = options || {};
    if (!this.session) throw new PortalError('Please sign in first.', 401);
    if (this.session.expires_at && this.session.expires_at <= Math.floor(Date.now() / 1000) + 45) {
      try { await this.refresh(); } catch (e) { this.clearSession(); throw new PortalError('Your session has expired. Please sign in again.', 401); }
    }
    var headers = {
      'apikey': this.key,
      'Authorization': 'Bearer ' + this.session.access_token,
      'Accept': 'application/json'
    };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    var res;
    try {
      res = await fetch(this.base + path, {
        method: options.method || 'GET',
        headers: headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined
      });
    } catch (e) {
      throw new PortalError('Network connection failed. Check your connection and try again.');
    }
    var text = await res.text(), data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) {
      if (res.status === 401 && this.session.refresh_token && !options._retried) {
        try { await this.refresh(); } catch (e) { this.clearSession(); throw new PortalError('Your session has expired. Please sign in again.', 401); }
        return this.rest(path, Object.assign({}, options, { _retried: true }));
      }
      throw new PortalError(readableApiError(res.status, data), res.status);
    }
    return data;
  };

  PortalApi.prototype.updatePassword = async function (currentPassword, newPassword) {
    if (this.demo) {
      if (!currentPassword || String(newPassword || '').length < 6) throw new PortalError('The new password must be at least 6 characters.');
      return true;
    }
    if (!this.session || !this.session.email) throw new PortalError('Your session has expired. Please sign in again.', 401);
    var fresh = await this.authFetch('/auth/v1/token?grant_type=password', {
      email: this.session.email,
      password: currentPassword
    });
    this.storeSession(fresh, this.session.email);
    await this.rest('/auth/v1/user', { method: 'PUT', body: { password: newPassword } });
    return true;
  };

  PortalApi.prototype.query = function (table, params) {
    var qs = new URLSearchParams();
    Object.keys(params || {}).forEach(function (k) { qs.set(k, params[k]); });
    return this.rest('/rest/v1/' + table + '?' + qs.toString());
  };

  PortalApi.prototype.getChildren = async function () {
    if (this.localPreview) {
      return (await this.localJson('/api/local/children?code=' + encodeURIComponent(this.session.login_code || ''))) || [];
    }
    if (this.demo) return demoChildren();
    var rows = await this.query('guardian_links', {
      select: 'relation,student:students(id,display_name,class_id,class_name,student_no)',
      user_id: 'eq.' + this.session.user.id,
      order: 'created_at.asc'
    });
    return (rows || []).map(function (row) {
      var s = Array.isArray(row.student) ? row.student[0] : row.student;
      return s ? Object.assign({}, s, { relation: row.relation || '' }) : null;
    }).filter(Boolean);
  };

  PortalApi.prototype.getRecords = async function (studentId) {
    if (this.localPreview) {
      return (await this.localJson('/api/local/records?code=' + encodeURIComponent(this.session.login_code || '') +
        '&student_id=' + encodeURIComponent(studentId))) || [];
    }
    if (this.demo) return demoRecords();
    var rows = await this.query('parent_records', {
      select: 'id,student_id,kind,subject,teacher_name,title,event_date,published_at,score,full_score,score_label,summary,comment,version,files:parent_record_files(id,file_name,mime,storage_path,page_no,sort_order)',
      student_id: 'eq.' + studentId,
      visible: 'eq.true',
      order: 'event_date.desc,published_at.desc'
    });
    return (rows || []).map(function (row) {
      row.files = (Array.isArray(row.files) ? row.files : []).sort(function (a, b) {
        return Number(a.sort_order || a.page_no || 0) - Number(b.sort_order || b.page_no || 0);
      });
      return row;
    });
  };

  PortalApi.prototype.signFile = async function (file) {
    if (this.localPreview && file.local_url) return file.local_url;
    if (this.demo || file.demo) return demoFileUrl(file);
    var path = String(file.storage_path || '').split('/').map(encodeURIComponent).join('/');
    var data = await this.rest('/storage/v1/object/sign/' + encodeURIComponent(this.bucket) + '/' + path, {
      method: 'POST',
      body: { expiresIn: 3600 }
    });
    var signed = String(data && (data.signedURL || data.signedUrl) || '');
    if (!signed) throw new PortalError('Could not load the file URL.');
    if (/^https?:\/\//i.test(signed)) return signed;
    if (signed.indexOf('/storage/v1/') === 0) return this.base + signed;
    if (signed.indexOf('/object/') === 0) return this.base + '/storage/v1' + signed;
    return this.base + '/storage/v1/' + signed.replace(/^\/+/, '');
  };

  function demoChildren() {
    return [{
      id: 'demo-student-1',
      display_name: 'Alex Zhang',
      class_id: 'demo-class-1',
      class_name: 'Grade 9 Class 8',
      student_no: '12',
      relation: 'Parent'
    }];
  }

  function demoRecords() {
    return [
      {
        id: 'demo-hw-1', kind: 'homework', subject: 'Mathematics', teacher_name: 'Ms. Li',
        title: 'Weekly Quiz 11', event_date: '2026-12-29', published_at: '2026-12-29T21:40:00+08:00',
        score: 51, full_score: 54, score_label: '',
        summary: 'Overall performance was solid. Basic and extended-response questions were completed well. Question 7 had an error calculating the inradius.',
        comment: 'Review the annotations, correct Question 7, and rewrite the apothem calculation.',
        files: [
          { id: 'df1', file_name: 'Weekly-Quiz-11-Page-1.jpg', mime: 'image/jpeg', page_no: 1, sort_order: 1, demo: true, demo_title: 'Weekly Quiz 11', demo_page: 1 },
          { id: 'df2', file_name: 'Weekly-Quiz-11-Page-2.jpg', mime: 'image/jpeg', page_no: 2, sort_order: 2, demo: true, demo_title: 'Weekly Quiz 11', demo_page: 2 }
        ]
      },
      {
        id: 'demo-exam-1', kind: 'exam', subject: 'Mathematics', teacher_name: 'Ms. Li',
        title: 'Chapter 3 Unit Test', event_date: '2026-12-22', published_at: '2026-12-23T08:10:00+08:00',
        score: 88, full_score: 100, score_label: '',
        summary: 'Core concepts were well understood. The most points were lost on comprehensive circle proofs.',
        comment: 'Correct Questions 22 and 24, then review the two common auxiliary-line methods.',
        files: [
          { id: 'df3', file_name: 'Chapter-3-Unit-Test-Annotated.jpg', mime: 'image/jpeg', page_no: 1, sort_order: 1, demo: true, demo_title: 'Chapter 3 Unit Test', demo_page: 1 }
        ]
      },
      {
        id: 'demo-hw-2', kind: 'homework', subject: 'English', teacher_name: 'Mr. Chen',
        title: 'Unit 6 Reading Practice', event_date: '2026-12-20', published_at: '2026-12-20T17:25:00+08:00',
        score: null, full_score: null, score_label: 'Excellent',
        summary: 'Reading accuracy was high, with good use of context to infer word meaning.',
        comment: '', files: []
      },
      {
        id: 'demo-class-1', kind: 'classroom', subject: 'Mathematics', teacher_name: 'Ms. Li',
        title: 'Classroom Performance', event_date: '2026-12-18', published_at: '2026-12-18T16:50:00+08:00',
        score: null, full_score: null, score_label: '+2',
        summary: 'Actively explained a geometry proof in class with clear reasoning.',
        comment: '', files: []
      },
      {
        id: 'demo-quality-1', kind: 'quality', subject: 'Holistic Development', teacher_name: 'Ms. Li',
        title: 'December Holistic Development Record', event_date: '2026-12-15', published_at: '2026-12-15T18:00:00+08:00',
        score: null, full_score: null, score_label: 'Good',
        summary: 'Showed a serious approach to learning, good classroom conduct, and active participation in class activities.',
        comment: 'Next term: organize science mistakes more consistently and review them once a week.',
        files: []
      },
      {
        id: 'demo-honor-1', kind: 'honor', subject: 'Honors', teacher_name: 'Ms. Li',
        title: 'Outstanding Student at the School Sports Meet', event_date: '2026-12-10', published_at: '2026-12-10T16:30:00+08:00',
        score: null, full_score: null, score_label: '',
        summary: 'Contributed actively to class service and team events at the school sports meet.',
        comment: '', files: []
      },
      {
        id: 'demo-exam-2', kind: 'exam', subject: 'Physics', teacher_name: 'Mr. Zhou',
        title: 'Midterm Physics Test', event_date: '2026-11-10', published_at: '2026-11-11T09:20:00+08:00',
        score: 76, full_score: 100, score_label: '',
        summary: 'Electricity calculations need more complete steps. Experimental concepts were well understood.',
        comment: 'When correcting calculations, show the formula, substitution, and units clearly.', files: []
      },
      {
        id: 'demo-report-1', kind: 'report', subject: 'Growth Report', teacher_name: 'Ms. Li',
        title: '2025-2026 Second Semester Growth Report', event_date: '2026-07-05', published_at: '2026-07-05T15:00:00+08:00',
        score: null, full_score: null, score_label: '',
        summary: 'Study habits remained consistent this semester, homework quality improved, and a strong sense of responsibility was shown.',
        comment: 'Over the break, keep reading regularly and review mistakes once a week.',
        files: []
      }
    ];
  }

  var demoUrlCache = {};
  function demoFileUrl(file) {
    var key = String(file.id || file.storage_path || file.file_name);
    if (demoUrlCache[key]) return Promise.resolve(demoUrlCache[key]);
    demoUrlCache[key] = makeDemoPage(file);
    return Promise.resolve(demoUrlCache[key]);
  }

  function makeDemoPage(file) {
    var cv = document.createElement('canvas');
    cv.width = 900;
    cv.height = 1272;
    var g = cv.getContext('2d');
    g.fillStyle = '#f8f6f0';
    g.fillRect(0, 0, cv.width, cv.height);

    var seed = 0;
    var key = String(file.id || file.demo_title || 'demo');
    for (var i = 0; i < key.length; i++) seed = (seed * 31 + key.charCodeAt(i)) >>> 0;
    for (var n = 0; n < 90; n++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      var sx = seed % cv.width;
      seed = (seed * 1664525 + 1013904223) >>> 0;
      var sy = seed % cv.height;
      g.fillStyle = 'rgba(45,52,48,' + (0.025 + (seed % 7) * 0.004) + ')';
      g.fillRect(sx, sy, 1 + (seed % 2), 1 + (seed % 3));
    }

    g.strokeStyle = '#c7c5bd';
    g.lineWidth = 2;
    g.strokeRect(34, 34, cv.width - 68, cv.height - 68);

    g.fillStyle = '#1f2421';
    g.font = '700 28px "PingFang SC", "Microsoft YaHei", sans-serif';
    g.fillText(String(file.demo_title || 'Student Work') + '  ' + (file.demo_page || 1), 66, 86);
    g.font = '18px "PingFang SC", "Microsoft YaHei", sans-serif';
    g.fillStyle = '#4d5752';
    g.fillText('Class: Grade 9 Class 8    Name: Alex Zhang    Date: 2026-12-29', 66, 120);

    g.strokeStyle = '#d7d6cf';
    g.lineWidth = 1;
    for (var y = 156; y < 1130; y += 44) {
      g.beginPath();
      g.moveTo(66, y);
      g.lineTo(834, y);
      g.stroke();
    }

    g.fillStyle = '#222826';
    g.font = '21px "PingFang SC", "Microsoft YaHei", sans-serif';
    g.fillText('1. A regular polygon has a central angle of 45 degrees. How many sides does it have?', 66, 188);
    g.fillText('2. Calculate: (-1/3)^-3 = ______', 66, 275);
    g.fillText('3. Quadrilaterals ABCD and EFGH are similar. Find the corresponding sides.', 66, 362);

    g.fillStyle = '#33465e';
    g.font = '27px "Kaiti SC", "STKaiti", "KaiTi", serif';
    g.save();
    g.translate(710, 188);
    g.rotate(-0.03);
    g.fillText('C', 0, 0);
    g.restore();
    g.fillText('27', 360, 275);
    g.fillText('Because 360 / 45 = 8', 122, 510);
    g.fillText('Therefore, the polygon is a regular octagon', 122, 554);

    g.strokeStyle = '#c92a2a';
    g.lineWidth = 4;
    g.beginPath();
    g.ellipse(700, 178, 70, 34, -0.05, 0, Math.PI * 2);
    g.stroke();

    g.fillStyle = 'rgba(255,249,249,0.98)';
    g.fillRect(66, 638, 520, 184);
    g.strokeStyle = '#d93636';
    g.lineWidth = 2;
    g.strokeRect(66, 638, 520, 184);
    g.fillStyle = '#c92a2a';
    g.font = '21px "PingFang SC", "Microsoft YaHei", sans-serif';
    g.fillText('Reason: the inradius was mistaken for the side length.', 84, 676);
    g.fillText('Tip: draw the apothem, then use a right triangle to find the radius.', 84, 710);
    g.fillText('Check the units and calculation after correcting.', 84, 744);

    g.fillStyle = '#1d7a43';
    g.font = '36px "PingFang SC", "Microsoft YaHei", sans-serif';
    g.fillText('✓', 240, 1120);

    g.fillStyle = '#777b77';
    g.font = '13px "PingFang SC", "Microsoft YaHei", sans-serif';
    g.fillText('Parent Portal Demo File', 68, 1206);
    g.textAlign = 'right';
    g.fillText('Page ' + (file.demo_page || 1), 832, 1206);
    return cv.toDataURL('image/jpeg', 0.88);
  }

  var api = new PortalApi(CFG);
  var state = {
    children: [],
    current: null,
    records: [],
    filter: 'all',
    detailRecord: null,
    fileUrlCache: {},
    viewer: { files: [], index: 0, url: '' }
  };

  function showScreen(name) {
    $('#loginView').hidden = name !== 'login';
    $('#portalView').hidden = name !== 'portal';
    if (name !== 'portal') $('#detailView').hidden = true;
  }

  function showLogin(error) {
    $('#detailView').hidden = true;
    $('#imageViewer').hidden = true;
    closeModal();
    showScreen('login');
    $('#loginPassword').value = '';
    if (error) {
      $('#loginError').textContent = error;
      $('#loginError').hidden = false;
    } else {
      $('#loginError').hidden = true;
    }
  }

  function showRecordSkeleton() {
    $('#recordList').innerHTML =
      '<div class="record-row"><div class="record-date"><div class="skeleton-line"></div></div><div class="record-main">' +
      '<div class="skeleton-line" style="width:44%"></div><div class="skeleton-line" style="width:76%"></div>' +
      '<div class="skeleton-line" style="width:62%"></div></div></div>' +
      '<div class="record-row"><div class="record-date"><div class="skeleton-line"></div></div><div class="record-main">' +
      '<div class="skeleton-line" style="width:36%"></div><div class="skeleton-line" style="width:68%"></div></div></div>';
  }

  function renderStudent() {
    var s = state.current;
    if (!s) return;
    $('#studentAvatar').textContent = String(s.display_name || 'S').slice(0, 1);
    $('#studentMeta').textContent = (s.class_name || '') + (s.student_no ? ' · Student ID ' + s.student_no : '');
    $('#studentName').textContent = s.display_name || 'Student';
  }

  function renderSummary() {
    var counts = {
      all: state.records.length,
      homework: state.records.filter(function (r) { return r.kind === 'homework'; }).length,
      exam: state.records.filter(function (r) { return r.kind === 'exam'; }).length
    };
    $('#summaryStats').innerHTML =
      '<div class="summary-stat"><b>' + counts.all + '</b><span>Published</span></div>' +
      '<div class="summary-stat"><b>' + counts.homework + '</b><span>Homework</span></div>' +
      '<div class="summary-stat"><b>' + counts.exam + '</b><span>Exams</span></div>';
  }

  function renderFilters() {
    var counts = {};
    state.records.forEach(function (r) { counts[r.kind] = (counts[r.kind] || 0) + 1; });
    var kinds = Object.keys(counts).sort(function (a, b) { return kindInfo(a).order - kindInfo(b).order; });
    if (state.filter !== 'all' && !counts[state.filter]) state.filter = 'all';
    var tabs = [{ key: 'all', label: 'All', count: state.records.length }];
    kinds.forEach(function (k) { tabs.push({ key: k, label: kindInfo(k).label, count: counts[k] }); });
    $('#filterTabs').innerHTML = tabs.map(function (t) {
      return '<button class="filter-tab' + (state.filter === t.key ? ' active' : '') + '" type="button" role="tab" ' +
        'aria-selected="' + (state.filter === t.key ? 'true' : 'false') + '" data-filter="' + esc(t.key) + '">' +
        esc(t.label) + ' ' + t.count + '</button>';
    }).join('');
  }

  function renderRecords() {
    var box = $('#recordList');
    var list = state.records.filter(function (r) { return state.filter === 'all' || r.kind === state.filter; });
    $('#recordCountLabel').textContent = list.length
      ? list.length + (list.length === 1 ? ' record' : ' records') + ', newest first'
      : 'View published records by date';
    if (!list.length) {
      box.innerHTML = '<div class="empty-state">No records have been published yet.</div>';
      return;
    }
    box.innerHTML = list.map(function (r) {
      var dp = dateParts(r.event_date || r.published_at);
      var meta = [r.subject, r.teacher_name].filter(Boolean).join(' · ');
      var score = scoreText(r);
      var summary = r.summary || r.comment || 'View this record';
      var fileCount = (r.files || []).length;
      return '<button class="record-row" type="button" data-record-id="' + esc(r.id) + '">' +
        '<div class="record-date"><b>' + esc(dp.day) + '</b><span>' + esc(dp.month) + '</span></div>' +
        '<div class="record-main"><div class="record-topline">' +
        '<span class="kind-tag ' + esc(r.kind) + '">' + esc(kindInfo(r.kind).label) + '</span>' +
        '<span class="record-meta">' + esc(meta) + '</span>' +
        (score ? '<span class="record-score">' + esc(score) + '</span>' : '') +
        '</div><h3>' + esc(r.title || kindInfo(r.kind).label) + '</h3>' +
        '<p class="record-summary">' + esc(summary) + '</p>' +
        '<div class="record-foot"><span>View Details</span>' + (fileCount ? '<span>' + fileCount + (fileCount === 1 ? ' annotated scan' : ' annotated scans') + '</span>' : '') + '</div>' +
        '</div></button>';
    }).join('');
  }

  async function loadStudentData() {
    if (!state.current) return;
    showRecordSkeleton();
    try {
      state.records = (await api.getRecords(state.current.id)) || [];
      state.filter = 'all';
      renderSummary();
      renderFilters();
      renderRecords();
    } catch (e) {
      if (e && e.status === 401) { showLogin('Your session has expired. Please sign in again.'); return; }
      $('#recordList').innerHTML = '<div class="empty-state">Failed to load records. Select Refresh to try again.</div>';
      showToast((e && e.message) || 'Failed to load records.');
    }
  }

  async function enterPortal() {
    showScreen('portal');
    $('#studentName').textContent = 'Loading';
    $('#studentMeta').textContent = '';
    $('#summaryStats').innerHTML = '';
    $('#filterTabs').innerHTML = '';
    showRecordSkeleton();
    try {
      state.children = await api.getChildren();
      if (!state.children.length) {
        $('#studentName').textContent = 'No Student Linked';
        $('#recordList').innerHTML = '<div class="empty-state">This account is not linked to a student. Please contact the teacher.</div>';
        return;
      }
      var last = '';
      try { last = localStorage.getItem(LAST_CHILD_KEY) || ''; } catch (e) { }
      state.current = state.children.filter(function (x) { return x.id === last; })[0] || state.children[0];
      $('#studentSwitchButton').hidden = state.children.length < 2;
      renderStudent();
      await loadStudentData();
    } catch (e) {
      if (e && e.status === 401) { showLogin('Your session has expired. Please sign in again.'); return; }
      $('#studentName').textContent = 'Unable to Load';
      $('#recordList').innerHTML = '<div class="empty-state">' + esc((e && e.message) || 'Unable to load data. Please try again later.') + '</div>';
    }
  }

  function currentRecord(id) {
    return state.records.filter(function (r) { return String(r.id) === String(id); })[0] || null;
  }

  async function loadFileUrl(file) {
    var key = String(file.id || file.storage_path || file.file_name || '');
    if (key && state.fileUrlCache[key] && state.fileUrlCache[key].expires > Date.now()) {
      return state.fileUrlCache[key].url;
    }
    var url = await api.signFile(file);
    if (key) state.fileUrlCache[key] = { url: url, expires: Date.now() + 50 * 60 * 1000 };
    return url;
  }

  function openDetail(record) {
    if (!record) return;
    state.detailRecord = record;
    var dp = dateParts(record.event_date || record.published_at);
    var score = scoreText(record);
    var meta = [
      ['Type', kindInfo(record.kind).label],
      ['Subject', record.subject || '—'],
      ['Teacher', record.teacher_name || '—'],
      ['Date', dp.full],
      score ? ['Score / Rating', score] : null,
      record.published_at ? ['Published', formatDateTime(record.published_at)] : null
    ].filter(Boolean);

    $('#detailHeader').innerHTML =
      '<span class="kind-tag ' + esc(record.kind) + '">' + esc(kindInfo(record.kind).label) + '</span>' +
      '<h1>' + esc(record.title || kindInfo(record.kind).label) + '</h1>' +
      '<div class="detail-meta-grid">' + meta.map(function (x) {
        return '<div><span>' + esc(x[0]) + '</span><strong>' + esc(x[1] || '—') + '</strong></div>';
      }).join('') + '</div>';

    var textParts = [];
    if (record.summary) textParts.push(record.summary);
    if (record.comment && record.comment !== record.summary) textParts.push(record.comment);
    $('#detailTextSection').hidden = !textParts.length;
    $('#detailText').textContent = textParts.join('\n\n');

    var files = record.files || [];
    $('#detailFilesSection').hidden = !files.length;
    $('#detailFileCount').textContent = files.length ? files.length + (files.length === 1 ? ' page' : ' pages') : '';
    var grid = $('#detailFiles');
    grid.innerHTML = files.map(function (f, idx) {
      return '<button class="file-tile" type="button" data-file-index="' + idx + '">' +
        '<div class="file-tile-preview" data-preview-index="' + idx + '">Loading</div>' +
        '<div class="file-tile-caption"><span>' + esc(f.file_name || ('Page ' + (idx + 1))) + '</span><span>View</span></div>' +
        '</button>';
    }).join('');

    $('#detailView').hidden = false;
    $('#detailView').scrollTop = 0;
    document.body.style.overflow = 'hidden';

    files.forEach(function (f, idx) {
      if (isPdfFile(f)) {
        var pdfPreview = grid.querySelector('[data-preview-index="' + idx + '"]');
        if (pdfPreview) pdfPreview.innerHTML = '<span class="file-pdf-mark">PDF</span>';
        return;
      }
      loadFileUrl(f).then(function (url) {
        var preview = grid.querySelector('[data-preview-index="' + idx + '"]');
        if (!preview) return;
        preview.innerHTML = '<img src="' + esc(url) + '" alt="' + esc(f.file_name || ('Annotated scan page ' + (idx + 1))) + '">';
      }).catch(function () {
        var preview = grid.querySelector('[data-preview-index="' + idx + '"]');
        if (preview) preview.textContent = 'Failed to load';
      });
    });
  }

  function closeDetail() {
    $('#detailView').hidden = true;
    $('#imageViewer').hidden = true;
    document.body.style.overflow = '';
    state.detailRecord = null;
  }

  async function showViewerFile() {
    var v = state.viewer;
    var file = v.files[v.index];
    if (!file) return;
    var img = $('#viewerImage'), loading = $('#viewerLoading');
    img.hidden = true;
    loading.hidden = false;
    loading.textContent = 'Loading';
    $('#viewerCounter').textContent = (v.index + 1) + ' / ' + v.files.length;
    $('#viewerPrevButton').disabled = v.index <= 0;
    $('#viewerNextButton').disabled = v.index >= v.files.length - 1;
    try {
      var url = await loadFileUrl(file);
      v.url = url;
      img.src = url;
      img.alt = file.file_name || ('Annotated scan page ' + (v.index + 1));
      img.hidden = false;
      loading.hidden = true;
    } catch (e) {
      img.hidden = true;
      loading.hidden = false;
      loading.textContent = 'Failed to load file';
    }
  }

  function openViewer(files, index) {
    if (!files || !files.length) return;
    state.viewer.files = files;
    state.viewer.index = Math.max(0, Math.min(index || 0, files.length - 1));
    state.viewer.url = '';
    $('#imageViewer').hidden = false;
    showViewerFile();
  }

  function closeViewer() {
    $('#imageViewer').hidden = true;
    $('#viewerImage').removeAttribute('src');
    state.viewer.files = [];
    state.viewer.url = '';
  }

  async function downloadViewerFile() {
    var file = state.viewer.files[state.viewer.index];
    if (!file) return;
    var url = state.viewer.url || await loadFileUrl(file);
    try {
      var res = await fetch(url);
      if (!res.ok) throw new Error('download failed');
      var blob = await res.blob();
      var objectUrl = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = objectUrl;
      a.download = file.file_name || ('annotated-scan-' + (state.viewer.index + 1) + '.jpg');
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(objectUrl); }, 1500);
    } catch (e) {
      showToast('Download failed. Please try again later.');
    }
  }

  async function openPdfFile(file) {
    try {
      var url = await loadFileUrl(file);
      var win = window.open(url, '_blank', 'noopener');
      if (!win) showToast('The browser blocked the new window. Allow pop-ups to open PDF files.');
    } catch (e) {
      showToast('Could not open the PDF file. Please try again later.');
    }
  }

  function openModal(title, bodyHtml, footHtml) {
    $('#modalTitle').textContent = title;
    $('#modalBody').innerHTML = bodyHtml || '';
    $('#modalFoot').innerHTML = footHtml || '<button class="button ghost" type="button" data-modal-close>Close</button>';
    $('#modal').hidden = false;
  }
  function closeModal() {
    $('#modal').hidden = true;
    $('#modalBody').innerHTML = '';
    $('#modalFoot').innerHTML = '';
  }

  function openChildSwitch() {
    if (state.children.length < 2) return;
    var body = '<div class="child-list">' + state.children.map(function (c) {
      return '<button class="child-option' + (state.current && c.id === state.current.id ? ' active' : '') +
        '" type="button" data-child-id="' + esc(c.id) + '">' +
        '<strong>' + esc(c.display_name) + '</strong><span>' + esc(c.class_name || '') + '</span></button>';
    }).join('') + '</div>';
    openModal('Select Student', body, '');
  }

  function openAccount() {
    var email = api.session && api.session.email ? api.session.email : '';
    var body = '<p>Current account: ' + esc(email || 'Parent Account') + '</p>' +
      '<div class="account-actions">' +
      '<button class="button ghost wide" type="button" id="openPasswordButton">Change Password</button>' +
      '<button class="button danger wide" type="button" id="logoutButton">Sign Out</button>' +
      '</div>';
    openModal('Account', body, '<button class="button ghost" type="button" data-modal-close>Close</button>');
    $('#openPasswordButton').addEventListener('click', openPasswordModal);
    $('#logoutButton').addEventListener('click', async function () {
      await api.signOut();
      state.children = [];
      state.current = null;
      state.records = [];
      closeModal();
      showToast('Signed out.');
      showLogin();
    });
  }

  function openPasswordModal() {
    var body = '<form id="passwordForm" class="password-form" novalidate>' +
      '<div class="field"><label for="currentPassword">Current password</label><input id="currentPassword" type="password" autocomplete="current-password"></div>' +
      '<div class="field"><label for="newPassword">New password</label><input id="newPassword" type="password" autocomplete="new-password" placeholder="At least 6 characters"></div>' +
      '<div class="field"><label for="confirmPassword">Confirm new password</label><input id="confirmPassword" type="password" autocomplete="new-password"></div>' +
      '<div id="passwordError" class="form-error" hidden></div>' +
      '</form>';
    openModal('Change Password', body, '<button class="button ghost" type="button" data-modal-close>Cancel</button>' +
      '<button class="button primary" id="savePasswordButton" type="button">Save New Password</button>');
    $('#savePasswordButton').addEventListener('click', async function () {
      var error = $('#passwordError');
      var current = $('#currentPassword').value;
      var next = $('#newPassword').value;
      var confirm = $('#confirmPassword').value;
      error.hidden = true;
      if (!current || !next) { error.textContent = 'Enter your current password and new password.'; error.hidden = false; return; }
      if (next.length < 6) { error.textContent = 'The new password must be at least 6 characters.'; error.hidden = false; return; }
      if (next !== confirm) { error.textContent = 'The two new passwords do not match.'; error.hidden = false; return; }
      setButtonBusy($('#savePasswordButton'), true, 'Saving');
      try {
        await api.updatePassword(current, next);
        closeModal();
        showToast('Password updated.');
      } catch (e) {
        error.textContent = (e && e.message) || 'Password update failed.';
        error.hidden = false;
        setButtonBusy($('#savePasswordButton'), false);
      }
    });
  }

  function bindEvents() {
    $('#loginForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var code = $('#loginCode').value.trim();
      var password = $('#loginPassword').value;
      var error = $('#loginError');
      error.hidden = true;
      if (!code || !password) {
        error.textContent = 'Enter your access code and password.';
        error.hidden = false;
        return;
      }
      setButtonBusy($('#loginSubmit'), true, 'Signing In');
      try {
        await api.signIn(code, password);
        setButtonBusy($('#loginSubmit'), false);
        await enterPortal();
      } catch (err) {
        setButtonBusy($('#loginSubmit'), false);
        error.textContent = (err && err.message) || 'Sign-in failed. Please try again later.';
        error.hidden = false;
      }
    });
    $('#togglePassword').addEventListener('click', function () {
      var input = $('#loginPassword');
      var showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      this.textContent = showing ? 'Show' : 'Hide';
    });
    $('#filterTabs').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-filter]');
      if (!btn) return;
      state.filter = btn.getAttribute('data-filter');
      renderFilters();
      renderRecords();
    });
    $('#recordList').addEventListener('click', function (e) {
      var row = e.target.closest('[data-record-id]');
      if (!row) return;
      openDetail(currentRecord(row.getAttribute('data-record-id')));
    });
    $('#detailBackButton').addEventListener('click', closeDetail);
    $('#detailFiles').addEventListener('click', function (e) {
      var tile = e.target.closest('[data-file-index]');
      if (!tile || !state.detailRecord) return;
      var files = state.detailRecord.files || [];
      var index = Number(tile.getAttribute('data-file-index'));
      if (isPdfFile(files[index])) openPdfFile(files[index]);
      else openViewer(files, index);
    });
    $('#viewerCloseButton').addEventListener('click', closeViewer);
    $('#viewerPrevButton').addEventListener('click', function () {
      if (state.viewer.index > 0) { state.viewer.index--; showViewerFile(); }
    });
    $('#viewerNextButton').addEventListener('click', function () {
      if (state.viewer.index < state.viewer.files.length - 1) { state.viewer.index++; showViewerFile(); }
    });
    $('#viewerDownloadButton').addEventListener('click', downloadViewerFile);
    $('#accountButton').addEventListener('click', openAccount);
    $('#studentSwitchButton').addEventListener('click', openChildSwitch);
    $('#refreshButton').addEventListener('click', loadStudentData);
    $('#modalCloseButton').addEventListener('click', closeModal);
    $('#modal').addEventListener('click', function (e) {
      if (e.target === this || e.target.closest('[data-modal-close]')) closeModal();
    });
    $('#modalBody').addEventListener('click', function (e) {
      var childBtn = e.target.closest('[data-child-id]');
      if (!childBtn) return;
      var id = childBtn.getAttribute('data-child-id');
      var child = state.children.filter(function (x) { return String(x.id) === String(id); })[0];
      if (!child) return;
      state.current = child;
      try { localStorage.setItem(LAST_CHILD_KEY, child.id); } catch (e) { }
      closeModal();
      renderStudent();
      loadStudentData();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (!$('#imageViewer').hidden) closeViewer();
        else if (!$('#modal').hidden) closeModal();
        else if (!$('#detailView').hidden) closeDetail();
      } else if (!$('#imageViewer').hidden && e.key === 'ArrowLeft') {
        if (state.viewer.index > 0) { state.viewer.index--; showViewerFile(); }
      } else if (!$('#imageViewer').hidden && e.key === 'ArrowRight') {
        if (state.viewer.index < state.viewer.files.length - 1) { state.viewer.index++; showViewerFile(); }
      }
    });
  }

  async function init() {
    document.title = CFG.pageTitle + ' · Parent Access';
    $('#loginPageTitle').textContent = CFG.pageTitle;
    $('#topPageTitle').textContent = CFG.pageTitle;
    if (api.localPreview) {
      $('#demoNote').hidden = false;
      api.localJson('/api/local/info').then(function (info) {
        if (info && info.hint) $('#demoNote').textContent = info.hint;
      }).catch(function () {
        $('#demoNote').textContent = 'Publish content from the school workbench first.';
      });
    } else {
      $('#demoNote').hidden = !api.demo;
    }
    bindEvents();
    if (!api.localPreview && api.demo && new URLSearchParams(location.search).get('preview') === 'portal') {
      await api.signIn('c812001', 'demo');
      await enterPortal();
      return;
    }
    var restored = null;
    try { restored = await api.restoreSession(); } catch (e) { restored = null; }
    if (restored) await enterPortal();
    else showScreen('login');
  }

  init();
})();
