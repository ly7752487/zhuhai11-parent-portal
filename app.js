(function () {
  'use strict';

  var CFG = Object.assign({
    schoolName: '学校',
    pageTitle: '学生成长记录',
    supabaseUrl: '',
    supabaseAnonKey: '',
    authEmailDomain: 'parents.school',
    storageBucket: 'parent-files',
    demo: false
  }, window.PARENT_PORTAL_CONFIG || {});

  var SESSION_KEY = 'parent_portal_session_v2';
  var LAST_CHILD_KEY = 'parent_portal_last_child_v1';

  var KIND = {
    summary: { label: '综合情况', order: 1 },
    profile: { label: '学生档案', order: 5 },
    homework: { label: '作业', order: 10 },
    exam: { label: '考试', order: 20 },
    classroom: { label: '课堂', order: 30 },
    attendance: { label: '考勤', order: 35 },
    record: { label: '成长记录', order: 40 },
    quality: { label: '综合素养', order: 50 },
    honor: { label: '荣誉', order: 60 },
    comment: { label: '评语', order: 70 },
    report: { label: '成长报告', order: 80 },
    notice: { label: '通知', order: 90 }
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
    if (!d) return { day: '--', month: '', full: '日期未填写' };
    return {
      day: ('0' + d.getDate()).slice(-2),
      month: (d.getMonth() + 1) + '月',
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
  function kindInfo(kind) { return KIND[kind] || { label: '记录', order: 90 }; }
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
      btn.textContent = text || '请稍候';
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
      return '查询码或密码不正确';
    }
    if (status === 401) return '登录已过期，请重新登录';
    if (status === 403) return '当前账号没有查看这项内容的权限';
    if (status === 429) return '请求过于频繁，请稍后再试';
    if (status >= 500) return '服务暂时不可用，请稍后再试';
    if (/failed to fetch|networkerror|load failed/i.test(raw)) return '网络连接失败，请检查网络后重试';
    return '操作没有成功，请稍后再试';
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
      throw new PortalError('网络连接失败，请检查网络后重试');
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
      throw new PortalError('网络连接失败，请检查网络后重试');
    }
    var text = await res.text(), data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) throw new PortalError((data && data.error) || readableApiError(res.status, data), res.status);
    return data;
  };

  PortalApi.prototype.signIn = async function (code, password) {
    if (this.localPreview) {
      if (!String(code || '').trim() || !String(password || '')) throw new PortalError('请输入查询码和密码');
      var localData = await this.localJson('/api/local/login', {
        method: 'POST',
        body: { code: String(code || '').trim(), password: String(password || '') }
      });
      this.session = localData.session;
      try { localStorage.setItem(SESSION_KEY, JSON.stringify(this.session)); } catch (e) { }
      return this.session;
    }
    if (this.demo) {
      if (!String(code || '').trim() || !String(password || '')) throw new PortalError('请输入查询码和密码');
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
    if (!email) throw new PortalError('查询码格式不正确，请查看老师发放的查询码');
    var data = await this.authFetch('/auth/v1/token?grant_type=password', { email: email, password: password });
    return this.storeSession(data, email);
  };

  PortalApi.prototype.refresh = async function () {
    if (this.demo || !this.session || !this.session.refresh_token) throw new PortalError('登录已过期，请重新登录', 401);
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
    if (!this.session) throw new PortalError('请先登录', 401);
    if (this.session.expires_at && this.session.expires_at <= Math.floor(Date.now() / 1000) + 45) {
      try { await this.refresh(); } catch (e) { this.clearSession(); throw new PortalError('登录已过期，请重新登录', 401); }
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
      throw new PortalError('网络连接失败，请检查网络后重试');
    }
    var text = await res.text(), data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) {
      if (res.status === 401 && this.session.refresh_token && !options._retried) {
        try { await this.refresh(); } catch (e) { this.clearSession(); throw new PortalError('登录已过期，请重新登录', 401); }
        return this.rest(path, Object.assign({}, options, { _retried: true }));
      }
      throw new PortalError(readableApiError(res.status, data), res.status);
    }
    return data;
  };

  PortalApi.prototype.updatePassword = async function (currentPassword, newPassword) {
    if (this.demo) {
      if (!currentPassword || String(newPassword || '').length < 6) throw new PortalError('新密码至少需要 6 位');
      return true;
    }
    if (!this.session || !this.session.email) throw new PortalError('登录已过期，请重新登录', 401);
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
    if (!signed) throw new PortalError('文件地址读取失败');
    if (/^https?:\/\//i.test(signed)) return signed;
    if (signed.indexOf('/storage/v1/') === 0) return this.base + signed;
    if (signed.indexOf('/object/') === 0) return this.base + '/storage/v1' + signed;
    return this.base + '/storage/v1/' + signed.replace(/^\/+/, '');
  };

  function demoChildren() {
    return [{
      id: 'demo-student-1',
      display_name: '张明',
      class_id: 'demo-class-1',
      class_name: '初三8班',
      student_no: '12',
      relation: '家长'
    }];
  }

  function demoRecords() {
    return [
      {
        id: 'demo-hw-1', kind: 'homework', subject: '数学', teacher_name: '李老师',
        title: '周测十一', event_date: '2026-12-29', published_at: '2026-12-29T21:40:00+08:00',
        score: 51, full_score: 54, score_label: '',
        summary: '整体作答情况良好，基础题和解答题完成较稳，第 7 题内切圆半径计算有误。',
        comment: '请结合批注订正第 7 题，重新写出边心距的计算过程。',
        files: [
          { id: 'df1', file_name: '周测十一-第1页.jpg', mime: 'image/jpeg', page_no: 1, sort_order: 1, demo: true, demo_title: '周测十一', demo_page: 1 },
          { id: 'df2', file_name: '周测十一-第2页.jpg', mime: 'image/jpeg', page_no: 2, sort_order: 2, demo: true, demo_title: '周测十一', demo_page: 2 }
        ]
      },
      {
        id: 'demo-exam-1', kind: 'exam', subject: '数学', teacher_name: '李老师',
        title: '第三章单元测试', event_date: '2026-12-22', published_at: '2026-12-23T08:10:00+08:00',
        score: 88, full_score: 100, score_label: '',
        summary: '基础知识掌握较好，圆的综合证明题失分较多。',
        comment: '订正第 22、24 题，并整理两类常见辅助线。',
        files: [
          { id: 'df3', file_name: '第三章单元测试-批注.jpg', mime: 'image/jpeg', page_no: 1, sort_order: 1, demo: true, demo_title: '第三章单元测试', demo_page: 1 }
        ]
      },
      {
        id: 'demo-hw-2', kind: 'homework', subject: '英语', teacher_name: '陈老师',
        title: 'Unit 6 阅读理解练习', event_date: '2026-12-20', published_at: '2026-12-20T17:25:00+08:00',
        score: null, full_score: null, score_label: '优秀',
        summary: '阅读准确率较高，能根据上下文推断词义。',
        comment: '', files: []
      },
      {
        id: 'demo-class-1', kind: 'classroom', subject: '数学', teacher_name: '李老师',
        title: '课堂表现', event_date: '2026-12-18', published_at: '2026-12-18T16:50:00+08:00',
        score: null, full_score: null, score_label: '+2',
        summary: '课堂主动回答几何证明思路，表达清晰。',
        comment: '', files: []
      },
      {
        id: 'demo-quality-1', kind: 'quality', subject: '综合素养', teacher_name: '李老师',
        title: '十二月综合素养记录', event_date: '2026-12-15', published_at: '2026-12-15T18:00:00+08:00',
        score: null, full_score: null, score_label: '良好',
        summary: '学习态度认真，课堂纪律良好，积极参与班级事务。',
        comment: '下一阶段建议加强理科错题整理，并坚持每周复盘一次。',
        files: []
      },
      {
        id: 'demo-honor-1', kind: 'honor', subject: '荣誉', teacher_name: '李老师',
        title: '校运会先进个人', event_date: '2026-12-10', published_at: '2026-12-10T16:30:00+08:00',
        score: null, full_score: null, score_label: '',
        summary: '在校运会班级服务和集体项目中表现积极。',
        comment: '', files: []
      },
      {
        id: 'demo-exam-2', kind: 'exam', subject: '物理', teacher_name: '周老师',
        title: '期中物理测试', event_date: '2026-11-10', published_at: '2026-11-11T09:20:00+08:00',
        score: 76, full_score: 100, score_label: '',
        summary: '电学计算题步骤不完整，实验题概念掌握较好。',
        comment: '订正计算题时写清公式、代入和单位。', files: []
      },
      {
        id: 'demo-report-1', kind: 'report', subject: '成长报告', teacher_name: '李老师',
        title: '2025-2026 学年第二学期成长报告', event_date: '2026-07-05', published_at: '2026-07-05T15:00:00+08:00',
        score: null, full_score: null, score_label: '',
        summary: '本学期学习习惯稳定，作业完成质量持续提升，集体责任感较强。',
        comment: '暑假建议坚持阅读，每周整理一次错题，为新学期打好基础。',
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
    g.fillText(String(file.demo_title || '学生作业') + '  ' + (file.demo_page || 1), 66, 86);
    g.font = '18px "PingFang SC", "Microsoft YaHei", sans-serif';
    g.fillStyle = '#4d5752';
    g.fillText('班级：初三8班    姓名：张明    日期：2026-12-29', 66, 120);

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
    g.fillText('1. 正多边形的中心角为 45°，则正多边形的边数是（    ）', 66, 188);
    g.fillText('2. 填写计算结果：(-1/3)⁻³ = ______', 66, 275);
    g.fillText('3. 如图，已知四边形 ABCD 与四边形 EFGH 相似，求对应边。', 66, 362);

    g.fillStyle = '#33465e';
    g.font = '27px "Kaiti SC", "STKaiti", "KaiTi", serif';
    g.save();
    g.translate(710, 188);
    g.rotate(-0.03);
    g.fillText('C', 0, 0);
    g.restore();
    g.fillText('27', 360, 275);
    g.fillText('∵ 360° ÷ 45° = 8', 122, 510);
    g.fillText('∴ 这个正多边形是正八边形', 122, 554);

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
    g.fillText('原因：把内切圆半径误写成了边长。', 84, 676);
    g.fillText('建议：先画出边心距，再利用直角三角形求半径。', 84, 710);
    g.fillText('订正后再检查单位与结果。', 84, 744);

    g.fillStyle = '#1d7a43';
    g.font = '36px "PingFang SC", "Microsoft YaHei", sans-serif';
    g.fillText('✓', 240, 1120);

    g.fillStyle = '#777b77';
    g.font = '13px "PingFang SC", "Microsoft YaHei", sans-serif';
    g.fillText('家长端演示文件', 68, 1206);
    g.textAlign = 'right';
    g.fillText('第 ' + (file.demo_page || 1) + ' 页', 832, 1206);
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
    $('#studentAvatar').textContent = String(s.display_name || '学').slice(0, 1);
    $('#studentMeta').textContent = (s.class_name || '') + (s.student_no ? ' · 学号 ' + s.student_no : '');
    $('#studentName').textContent = s.display_name || '学生';
  }

  function renderSummary() {
    var counts = {
      all: state.records.length,
      homework: state.records.filter(function (r) { return r.kind === 'homework'; }).length,
      exam: state.records.filter(function (r) { return r.kind === 'exam'; }).length
    };
    $('#summaryStats').innerHTML =
      '<div class="summary-stat"><b>' + counts.all + '</b><span>已发布</span></div>' +
      '<div class="summary-stat"><b>' + counts.homework + '</b><span>作业</span></div>' +
      '<div class="summary-stat"><b>' + counts.exam + '</b><span>考试</span></div>';
  }

  function renderFilters() {
    var counts = {};
    state.records.forEach(function (r) { counts[r.kind] = (counts[r.kind] || 0) + 1; });
    var kinds = Object.keys(counts).sort(function (a, b) { return kindInfo(a).order - kindInfo(b).order; });
    if (state.filter !== 'all' && !counts[state.filter]) state.filter = 'all';
    var tabs = [{ key: 'all', label: '全部', count: state.records.length }];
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
      ? '共 ' + list.length + ' 条记录，按时间从近到远排列'
      : '按时间查看历史发布';
    if (!list.length) {
      box.innerHTML = '<div class="empty-state">目前还没有老师发布的记录</div>';
      return;
    }
    box.innerHTML = list.map(function (r) {
      var dp = dateParts(r.event_date || r.published_at);
      var meta = [r.subject, r.teacher_name].filter(Boolean).join(' · ');
      var score = scoreText(r);
      var summary = r.summary || r.comment || '查看本次记录详情';
      var fileCount = (r.files || []).length;
      return '<button class="record-row" type="button" data-record-id="' + esc(r.id) + '">' +
        '<div class="record-date"><b>' + esc(dp.day) + '</b><span>' + esc(dp.month) + '</span></div>' +
        '<div class="record-main"><div class="record-topline">' +
        '<span class="kind-tag ' + esc(r.kind) + '">' + esc(kindInfo(r.kind).label) + '</span>' +
        '<span class="record-meta">' + esc(meta) + '</span>' +
        (score ? '<span class="record-score">' + esc(score) + '</span>' : '') +
        '</div><h3>' + esc(r.title || kindInfo(r.kind).label) + '</h3>' +
        '<p class="record-summary">' + esc(summary) + '</p>' +
        '<div class="record-foot"><span>查看详情</span>' + (fileCount ? '<span>含 ' + fileCount + ' 页批注扫描件</span>' : '') + '</div>' +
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
      if (e && e.status === 401) { showLogin('登录已过期，请重新登录'); return; }
      $('#recordList').innerHTML = '<div class="empty-state">记录加载失败，请点击右上角“刷新”重试</div>';
      showToast((e && e.message) || '记录加载失败');
    }
  }

  async function enterPortal() {
    showScreen('portal');
    $('#studentName').textContent = '正在读取';
    $('#studentMeta').textContent = '';
    $('#summaryStats').innerHTML = '';
    $('#filterTabs').innerHTML = '';
    showRecordSkeleton();
    try {
      state.children = await api.getChildren();
      if (!state.children.length) {
        $('#studentName').textContent = '未关联学生';
        $('#recordList').innerHTML = '<div class="empty-state">当前账号还没有关联学生，请联系班主任处理。</div>';
        return;
      }
      var last = '';
      try { last = localStorage.getItem(LAST_CHILD_KEY) || ''; } catch (e) { }
      state.current = state.children.filter(function (x) { return x.id === last; })[0] || state.children[0];
      $('#studentSwitchButton').hidden = state.children.length < 2;
      renderStudent();
      await loadStudentData();
    } catch (e) {
      if (e && e.status === 401) { showLogin('登录已过期，请重新登录'); return; }
      $('#studentName').textContent = '读取失败';
      $('#recordList').innerHTML = '<div class="empty-state">' + esc((e && e.message) || '读取失败，请稍后重试') + '</div>';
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
      ['类型', kindInfo(record.kind).label],
      ['学科', record.subject || '—'],
      ['发布老师', record.teacher_name || '—'],
      ['日期', dp.full],
      score ? ['成绩 / 评价', score] : null,
      record.published_at ? ['发布时间', formatDateTime(record.published_at)] : null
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
    $('#detailFileCount').textContent = files.length ? '共 ' + files.length + ' 页' : '';
    var grid = $('#detailFiles');
    grid.innerHTML = files.map(function (f, idx) {
      return '<button class="file-tile" type="button" data-file-index="' + idx + '">' +
        '<div class="file-tile-preview" data-preview-index="' + idx + '">正在加载</div>' +
        '<div class="file-tile-caption"><span>' + esc(f.file_name || ('第 ' + (idx + 1) + ' 页')) + '</span><span>查看</span></div>' +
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
        preview.innerHTML = '<img src="' + esc(url) + '" alt="' + esc(f.file_name || ('批注扫描件第 ' + (idx + 1) + ' 页')) + '">';
      }).catch(function () {
        var preview = grid.querySelector('[data-preview-index="' + idx + '"]');
        if (preview) preview.textContent = '加载失败';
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
    loading.textContent = '正在加载';
    $('#viewerCounter').textContent = (v.index + 1) + ' / ' + v.files.length;
    $('#viewerPrevButton').disabled = v.index <= 0;
    $('#viewerNextButton').disabled = v.index >= v.files.length - 1;
    try {
      var url = await loadFileUrl(file);
      v.url = url;
      img.src = url;
      img.alt = file.file_name || ('批注扫描件第 ' + (v.index + 1) + ' 页');
      img.hidden = false;
      loading.hidden = true;
    } catch (e) {
      img.hidden = true;
      loading.hidden = false;
      loading.textContent = '文件加载失败';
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
      a.download = file.file_name || ('批注扫描件-' + (state.viewer.index + 1) + '.jpg');
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(objectUrl); }, 1500);
    } catch (e) {
      showToast('文件下载失败，请稍后重试');
    }
  }

  async function openPdfFile(file) {
    try {
      var url = await loadFileUrl(file);
      var win = window.open(url, '_blank', 'noopener');
      if (!win) showToast('浏览器拦截了新窗口，请允许打开 PDF 文件');
    } catch (e) {
      showToast('PDF 文件打开失败，请稍后重试');
    }
  }

  function openModal(title, bodyHtml, footHtml) {
    $('#modalTitle').textContent = title;
    $('#modalBody').innerHTML = bodyHtml || '';
    $('#modalFoot').innerHTML = footHtml || '<button class="button ghost" type="button" data-modal-close>关闭</button>';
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
    openModal('选择孩子', body, '');
  }

  function openAccount() {
    var email = api.session && api.session.email ? api.session.email : '';
    var body = '<p>当前账号：' + esc(email || '家长账号') + '</p>' +
      '<div class="account-actions">' +
      '<button class="button ghost wide" type="button" id="openPasswordButton">修改密码</button>' +
      '<button class="button danger wide" type="button" id="logoutButton">退出登录</button>' +
      '</div>';
    openModal('账号', body, '<button class="button ghost" type="button" data-modal-close>关闭</button>');
    $('#openPasswordButton').addEventListener('click', openPasswordModal);
    $('#logoutButton').addEventListener('click', async function () {
      await api.signOut();
      state.children = [];
      state.current = null;
      state.records = [];
      closeModal();
      showToast('已退出登录');
      showLogin();
    });
  }

  function openPasswordModal() {
    var body = '<form id="passwordForm" class="password-form" novalidate>' +
      '<div class="field"><label for="currentPassword">当前密码</label><input id="currentPassword" type="password" autocomplete="current-password"></div>' +
      '<div class="field"><label for="newPassword">新密码</label><input id="newPassword" type="password" autocomplete="new-password" placeholder="至少 6 位"></div>' +
      '<div class="field"><label for="confirmPassword">再次输入新密码</label><input id="confirmPassword" type="password" autocomplete="new-password"></div>' +
      '<div id="passwordError" class="form-error" hidden></div>' +
      '</form>';
    openModal('修改密码', body, '<button class="button ghost" type="button" data-modal-close>取消</button>' +
      '<button class="button primary" id="savePasswordButton" type="button">保存新密码</button>');
    $('#savePasswordButton').addEventListener('click', async function () {
      var error = $('#passwordError');
      var current = $('#currentPassword').value;
      var next = $('#newPassword').value;
      var confirm = $('#confirmPassword').value;
      error.hidden = true;
      if (!current || !next) { error.textContent = '请填写当前密码和新密码'; error.hidden = false; return; }
      if (next.length < 6) { error.textContent = '新密码至少需要 6 位'; error.hidden = false; return; }
      if (next !== confirm) { error.textContent = '两次输入的新密码不一致'; error.hidden = false; return; }
      setButtonBusy($('#savePasswordButton'), true, '正在保存');
      try {
        await api.updatePassword(current, next);
        closeModal();
        showToast('密码已修改');
      } catch (e) {
        error.textContent = (e && e.message) || '密码修改失败';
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
        error.textContent = '请输入查询码和密码';
        error.hidden = false;
        return;
      }
      setButtonBusy($('#loginSubmit'), true, '正在登录');
      try {
        await api.signIn(code, password);
        setButtonBusy($('#loginSubmit'), false);
        await enterPortal();
      } catch (err) {
        setButtonBusy($('#loginSubmit'), false);
        error.textContent = (err && err.message) || '登录失败，请稍后再试';
        error.hidden = false;
      }
    });
    $('#togglePassword').addEventListener('click', function () {
      var input = $('#loginPassword');
      var showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      this.textContent = showing ? '显示' : '隐藏';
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
    document.title = CFG.pageTitle + ' · 家长查询';
    $('#loginSchoolName').textContent = CFG.schoolName;
    $('#loginPageTitle').textContent = CFG.pageTitle;
    $('#topSchoolName').textContent = CFG.schoolName;
    $('#topPageTitle').textContent = CFG.pageTitle;
    if (api.localPreview) {
      $('#demoNote').hidden = false;
      api.localJson('/api/local/info').then(function (info) {
        if (info && info.hint) $('#demoNote').textContent = info.hint;
      }).catch(function () {
        $('#demoNote').textContent = '请先在学校工作台点击“发布到家长端”';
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
