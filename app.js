/* ============================================================
   Balance — To-Do TMA  (v2 — server-backed)
   All tasks stored in PostgreSQL via REST API.
   Notifications are handled automatically by the server worker.
   ============================================================ */

document.addEventListener('DOMContentLoaded', () => {

  // ── Telegram ────────────────────────────────────────────
  const tg   = window.Telegram?.WebApp;
  const inTG = !!tg?.initData;
  if (tg) {
    tg.ready();
    tg.expand();
    try { tg.setHeaderColor('secondary_bg_color'); } catch (_) {}
    try { tg.setBackgroundColor('secondary_bg_color'); } catch (_) {}
  }

  const haptic = {
    light:   () => tg?.HapticFeedback?.impactOccurred('light'),
    medium:  () => tg?.HapticFeedback?.impactOccurred('medium'),
    heavy:   () => tg?.HapticFeedback?.impactOccurred('heavy'),
    success: () => tg?.HapticFeedback?.notificationOccurred('success'),
    warning: () => tg?.HapticFeedback?.notificationOccurred('warning'),
    error:   () => tg?.HapticFeedback?.notificationOccurred('error'),
    select:  () => tg?.HapticFeedback?.selectionChanged(),
  };

  // ── API base URL ─────────────────────────────────────────
  // In production this is the same origin (Railway serves everything).
  // In local dev you can set window.API_BASE or it defaults to origin.
  const API_BASE = window.API_BASE || '';

  // ── User identity ────────────────────────────────────────
  const tgUser     = tg?.initDataUnsafe?.user;
  const TELEGRAM_ID = tgUser?.id ? String(tgUser.id) : null;
  const USER_TZ     = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Moscow';

  // ── Constants ────────────────────────────────────────────
  const CATEGORIES   = ['study','sport','games','rest','work','home','health','friends','hobby'];
  const CAT_LABELS   = { study:'Учеба', sport:'Спорт', games:'Игры', rest:'Отдых', work:'Работа', home:'Дом', health:'Здоровье', friends:'Друзья', hobby:'Хобби' };
  const CAT_EMOJI    = { study:'📚', sport:'🏋️', games:'🎮', rest:'🧘', work:'💼', home:'🏠', health:'❤️', friends:'👥', hobby:'🎨' };
  const CAT_COLORS   = { study:'#5856d6', sport:'#ff9500', games:'#af52de', rest:'#34c759', work:'#007aff', home:'#ff6b6b', health:'#ff2d55', friends:'#5ac8fa', hobby:'#ffcc00' };
  const DAY_NAMES    = ['Вс','Пн','Вт','Ср','Чт','Пт','Сб'];
  const PRIORITY_ORDER = { high:0, medium:1, low:2 };

  // XP / HP
  const XP_TASK_DONE       = 10;
  const XP_HIGH_PRIORITY   = 25;
  const XP_SUBTASK_DONE    = 5;
  const HP_OVERDUE_PENALTY = 10;
  const HP_TASK_DONE_HEAL  = 5;
  const HP_MAX             = 100;

  // Achievements
  const ACHIEVEMENTS = [
    { id:'first_step',   icon:'🌱', name:'Первый шаг',    desc:'Выполни 1 задачу',          check:(d)    => d.history.length >= 1 },
    { id:'decade',       icon:'⭐', name:'Декада',         desc:'Выполни 10 задач',           check:(d)    => d.history.length >= 10 },
    { id:'half_century', icon:'🌟', name:'Полтинник',     desc:'Выполни 50 задач',           check:(d)    => d.history.length >= 50 },
    { id:'century',      icon:'💯', name:'Сотня',          desc:'Выполни 100 задач',          check:(d)    => d.history.length >= 100 },
    { id:'fire_week',    icon:'🔥', name:'На огне',        desc:'Стрик 7 дней',               check:(_,s)  => s >= 7 },
    { id:'unbreakable',  icon:'💎', name:'Несгибаемый',    desc:'Стрик 30 дней',              check:(_,s)  => s >= 30 },
    { id:'multiquest',   icon:'⚡', name:'Мультиквест',    desc:'5 задач в один день',        check:(d)    => checkDailyDone(d) >= 5 },
    { id:'balance_ach',  icon:'⚖️', name:'Баланс',        desc:'3+ категории за день',       check:(d)    => checkDailyCategories(d) >= 3 },
    { id:'early_bird',   icon:'🐦', name:'Ранняя пташка', desc:'Выполни задачу до 9 утра',   check:(d)    => checkEarlyBird(d) },
    { id:'night_owl',    icon:'🦉', name:'Полуночник',     desc:'Выполни задачу после 23:00', check:(d)    => checkNightOwl(d) },
    { id:'level5',       icon:'🏆', name:'Опытный',        desc:'Достигни 5 уровня',          check:(d)    => calcLevel(d.gamification.xp) >= 5 },
    { id:'level10',      icon:'👑', name:'Мастер',          desc:'Достигни 10 уровня',         check:(d)    => calcLevel(d.gamification.xp) >= 10 },
  ];

  // ── App State ────────────────────────────────────────────
  // Tasks and history come from the server; gamification is kept
  // locally (CloudStorage / localStorage) as it's UI-only state.
  let data = {
    tasks:   [],   // live tasks from server
    history: [],   // completed tasks (local cache for display)
    gamification: {
      xp: 0, hp: HP_MAX,
      achievements: [], achievementsSeen: [], lastOverdueCheck: null,
    },
  };

  const GAMI_KEY    = 'balance_gami_v2';
  let selectedDate  = todayStr();
  let showingOverdue = false;
  let modalSubtasks  = [];
  let userSynced     = false;

  // ── Helpers ──────────────────────────────────────────────
  function localDateStr(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2,'0');
    const d = String(date.getDate()).padStart(2,'0');
    return `${y}-${m}-${d}`;
  }
  function todayStr()          { return localDateStr(new Date()); }
  function dateOffset(days)    { const d = new Date(); d.setDate(d.getDate() + days); return localDateStr(d); }
  function formatDateFull(iso) {
    const today = todayStr();
    if (iso === today)          return 'Сегодня';
    if (iso === dateOffset(1))  return 'Завтра';
    if (iso === dateOffset(-1)) return 'Вчера';
    return new Date(iso + 'T00:00:00').toLocaleDateString('ru-RU', { weekday:'short', day:'numeric', month:'long' });
  }
  function formatDateShort(iso) {
    return new Date(iso + 'T00:00:00').toLocaleDateString('ru-RU', { day:'numeric', month:'short' });
  }
  function formatTime(isoFull) {
    return new Date(isoFull).toLocaleTimeString('ru-RU', { hour:'2-digit', minute:'2-digit' });
  }
  function formatDeadline(isoFull) {
    if (!isoFull) return '';
    return new Date(isoFull).toLocaleString('ru-RU', {
      timeZone: USER_TZ,
      day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit',
    });
  }
  function taskDateStr(task) {
    // Derive a YYYY-MM-DD from the server deadline (UTC → local)
    if (!task.deadline) return todayStr();
    const d = new Date(task.deadline);
    return localDateStr(new Date(d.toLocaleString('en-US', { timeZone: USER_TZ })));
  }
  function isOverdue(task) {
    if (!task.deadline) return false;
    return new Date(task.deadline) < new Date();
  }
  function escHtml(s) { const d = document.createElement('div'); d.textContent = s; return d.innerHTML; }
  function uid()      { return Date.now().toString(36) + Math.random().toString(36).slice(2,7); }

  // ── API helpers ──────────────────────────────────────────
  async function apiFetch(path, options = {}) {
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (TELEGRAM_ID) headers['X-Telegram-Id'] = TELEGRAM_ID;
    const res = await fetch(API_BASE + path, { ...options, headers });
    const json = await res.json();
    if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
    return json;
  }

  // ── Sync user to server ──────────────────────────────────
  async function syncUser() {
    if (!TELEGRAM_ID) return; // running outside Telegram
    try {
      await apiFetch('/api/users/sync', {
        method: 'POST',
        body:   JSON.stringify({
          telegram_id: TELEGRAM_ID,
          first_name:  tgUser?.first_name || '',
          username:    tgUser?.username   || '',
          timezone:    USER_TZ,
        }),
      });
      userSynced = true;
    } catch (err) {
      console.warn('[App] syncUser failed:', err.message);
    }
  }

  // ── Load tasks from server ───────────────────────────────
  async function loadTasks() {
    if (!TELEGRAM_ID) return; // offline / no Telegram context
    try {
      const json = await apiFetch('/api/tasks');
      // Separate into active and done (history)
      data.tasks   = (json.tasks || []).filter(t => !t.done);
      data.history = (json.tasks || []).filter(t =>  t.done);
    } catch (err) {
      console.warn('[App] loadTasks failed:', err.message);
    }
  }

  // ── Gamification: local storage ──────────────────────────
  function saveGami() {
    try {
      const json = JSON.stringify(data.gamification);
      if (inTG && tg.CloudStorage) {
        tg.CloudStorage.setItem(GAMI_KEY, json);
      } else {
        localStorage.setItem(GAMI_KEY, json);
      }
    } catch (_) {}
  }

  function loadGami(cb) {
    const parse = (raw) => {
      if (!raw) return;
      try { Object.assign(data.gamification, JSON.parse(raw)); } catch (_) {}
    };
    if (inTG && tg.CloudStorage) {
      tg.CloudStorage.getItem(GAMI_KEY, (err, val) => { if (!err && val) parse(val); cb(); });
    } else {
      parse(localStorage.getItem(GAMI_KEY));
      cb();
    }
  }

  // ── XP / HP / Levels ────────────────────────────────────
  function calcLevel(xp)        { return Math.max(1, Math.floor(Math.sqrt(xp / 50))); }
  function xpForLevel(level)    { return level * level * 50; }
  function xpProgress() {
    const g = data.gamification;
    const level = calcLevel(g.xp);
    const cur = xpForLevel(level), nxt = xpForLevel(level + 1);
    return { level, xp: g.xp, currentLevelXp: cur, nextLevelXp: nxt,
             progress: Math.max(0, Math.min(1, (g.xp - cur) / (nxt - cur))) };
  }
  function addXP(amount) {
    const old = calcLevel(data.gamification.xp);
    data.gamification.xp += amount;
    const nw  = calcLevel(data.gamification.xp);
    renderGamification();
    if (nw > old) { haptic.heavy(); showLevelUp(nw); }
    saveGami();
  }
  function healHP(n)   { data.gamification.hp = Math.min(HP_MAX, data.gamification.hp + n); renderGamification(); saveGami(); }
  function damageHP(n) { data.gamification.hp = Math.max(0, data.gamification.hp - n);
    renderGamification(); if (data.gamification.hp <= 20) haptic.error(); saveGami(); }

  function processOverdueHP() {
    const today = todayStr();
    const g = data.gamification;
    if (g.lastOverdueCheck === today) return;
    g.lastOverdueCheck = today;
    const overdue = data.tasks.filter(t => isOverdue(t) && !t.done);
    if (overdue.length > 0) {
      const dmg = overdue.length * HP_OVERDUE_PENALTY;
      damageHP(dmg);
      showToast('💔','Потеря здоровья',`−${dmg} HP за ${overdue.length} просроч. задач`);
    }
    saveGami();
  }

  // ── Achievement helpers ──────────────────────────────────
  function checkDailyDone(d) {
    const today = todayStr();
    return d.history.filter(h => (h.done_at||'').slice(0,10) === today).length;
  }
  function checkDailyCategories(d) {
    const today = todayStr();
    const cats = new Set();
    d.history.forEach(h => { if ((h.done_at||'').slice(0,10) === today) cats.add(h.category); });
    return cats.size;
  }
  function checkEarlyBird(d) {
    return d.history.some(h => h.done_at && new Date(h.done_at).getHours() < 9);
  }
  function checkNightOwl(d) {
    return d.history.some(h => h.done_at && new Date(h.done_at).getHours() >= 23);
  }
  function checkAchievements() {
    const g = data.gamification;
    const streak = calcStreak();
    const newOnes = [];
    ACHIEVEMENTS.forEach(a => {
      if (g.achievements.includes(a.id)) return;
      if (a.check(data, streak)) { g.achievements.push(a.id); newOnes.push(a); }
    });
    newOnes.forEach((a, i) => {
      if (!g.achievementsSeen.includes(a.id)) {
        g.achievementsSeen.push(a.id);
        setTimeout(() => { showToast(a.icon,'Новое достижение!',a.name); haptic.success(); addXP(50); }, i * 800);
      }
    });
    if (newOnes.length > 0) saveGami();
  }

  // ── Gamification render ──────────────────────────────────
  function renderGamification() {
    const prog = xpProgress();
    const g    = data.gamification;
    document.getElementById('gami-level-num').textContent = prog.level;
    document.getElementById('gami-xp-fill').style.width   = `${prog.progress * 100}%`;
    document.getElementById('gami-xp-current').textContent = prog.xp - prog.currentLevelXp;
    document.getElementById('gami-xp-next').textContent    = prog.nextLevelXp - prog.currentLevelXp;
    const hpNum = document.getElementById('gami-hp-num');
    hpNum.textContent = g.hp;
    document.getElementById('gami-hp').classList.toggle('low', g.hp <= 20);
  }

  function animateXPGain() {
    const fill  = document.getElementById('gami-xp-fill');
    const glow  = document.getElementById('gami-xp-glow');
    const badge = document.getElementById('gami-level-badge');
    fill.classList.add('animating');
    glow.classList.add('active');
    badge.classList.add('pulse');
    setTimeout(() => fill.classList.remove('animating'), 1500);
    setTimeout(() => glow.classList.remove('active'), 1000);
    setTimeout(() => badge.classList.remove('pulse'), 600);
  }

  // ── Toast ────────────────────────────────────────────────
  function showToast(icon, title, subtitle) {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerHTML = `
      <span class="toast-icon">${icon}</span>
      <div class="toast-text">
        <div class="toast-title">${escHtml(title)}</div>
        ${subtitle ? `<div class="toast-subtitle">${escHtml(subtitle)}</div>` : ''}
      </div>`;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
  }

  // ── Level Up ─────────────────────────────────────────────
  function showLevelUp(level) {
    const overlay     = document.getElementById('levelup-overlay');
    const particlesEl = document.getElementById('levelup-particles');
    document.getElementById('levelup-level').textContent = `Уровень ${level}`;
    particlesEl.innerHTML = '';
    const colors = ['#667eea','#764ba2','#f093fb','#ffd700','#ff6b6b','#34c759'];
    for (let i = 0; i < 30; i++) {
      const p = document.createElement('div');
      p.className = 'levelup-particle';
      p.style.background = colors[Math.floor(Math.random() * colors.length)];
      p.style.left = '50%'; p.style.top = '50%';
      const angle    = Math.random() * 2 * Math.PI;
      const distance = 60 + Math.random() * 100;
      p.style.setProperty('--tx', `${Math.cos(angle) * distance}px`);
      p.style.setProperty('--ty', `${Math.sin(angle) * distance}px`);
      p.style.animationDelay = `${Math.random() * 0.3}s`;
      particlesEl.appendChild(p);
    }
    overlay.classList.add('open');
    document.getElementById('levelup-close').onclick = () => { overlay.classList.remove('open'); haptic.light(); };
  }

  // ── Achievements render ──────────────────────────────────
  function renderAchievements() {
    document.getElementById('stat-level').textContent  = calcLevel(data.gamification.xp);
    document.getElementById('stat-xp').textContent     = data.gamification.xp;
    document.getElementById('stat-streak').textContent = calcStreak();
    document.getElementById('stat-total').textContent  = data.history.length;

    const grid   = document.getElementById('achievements-grid');
    const streak = calcStreak();
    grid.innerHTML = '';
    ACHIEVEMENTS.forEach(a => {
      const unlocked = data.gamification.achievements.includes(a.id);
      const card = document.createElement('div');
      card.className = `achievement-card ${unlocked ? 'unlocked' : 'locked'}`;
      card.innerHTML = `
        <span class="achievement-icon">${a.icon}</span>
        <div class="achievement-name">${a.name}</div>
        <div class="achievement-desc">${a.desc}</div>`;
      grid.appendChild(card);
    });
  }

  // ── Streaks ──────────────────────────────────────────────
  function calcStreak() {
    let streak = 0;
    const d    = new Date();
    d.setDate(d.getDate() - 1);
    for (let i = 0; i < 365; i++) {
      const ds     = localDateStr(d);
      const active = data.tasks.filter(t => taskDateStr(t) === ds);
      const hist   = data.history.filter(h => taskDateStr(h) === ds);
      const total  = active.length + hist.length;
      if (total === 0) break;
      if (active.filter(t => !t.done).length > 0) break;
      if (total > 0) streak++;
      d.setDate(d.getDate() - 1);
    }
    const td = todayStr();
    const todayActive = data.tasks.filter(t => taskDateStr(t) === td);
    const todayHist   = data.history.filter(h => taskDateStr(h) === td);
    if ((todayActive.length + todayHist.length) > 0 && todayActive.filter(t => !t.done).length === 0) streak++;
    return streak;
  }

  function renderStreak() {
    const s     = calcStreak();
    const badge = document.getElementById('streak-badge');
    document.getElementById('streak-num').textContent = s;
    badge.style.display = s > 0 ? 'flex' : 'none';
  }

  // ── Week Stats ───────────────────────────────────────────
  function renderWeekStats() {
    const bars  = document.getElementById('week-bars');
    const label = document.getElementById('week-label');
    bars.innerHTML = '';
    let totalWeek = 0, doneWeek = 0;
    for (let i = -6; i <= 0; i++) {
      const ds     = dateOffset(i);
      const d      = new Date(ds + 'T00:00:00');
      const active = data.tasks.filter(t => taskDateStr(t) === ds);
      const hist   = data.history.filter(h => taskDateStr(h) === ds);
      const total  = active.length + hist.length;
      const done   = active.filter(t => t.done).length + hist.length;
      totalWeek += total; doneWeek += done;
      const pct     = total > 0 ? Math.round((done / total) * 100) : 0;
      const isToday = i === 0;
      const bar     = document.createElement('div');
      bar.className = `week-bar${isToday ? ' today' : ''}`;
      bar.style.height = '32px';
      bar.innerHTML = `
        <span class="week-bar-label">${DAY_NAMES[d.getDay()]}</span>
        <div class="week-bar-fill" style="height:${Math.max(pct, total > 0 ? 8 : 0)}%"></div>`;
      bars.appendChild(bar);
    }
    label.textContent = totalWeek === 0 ? 'Начни неделю!' : `${Math.round((doneWeek / totalWeek) * 100)}% за неделю`;
  }

  // ── Greeting ─────────────────────────────────────────────
  function updateGreeting() {
    const el   = document.getElementById('greeting');
    const hour = new Date().getHours();
    const name = tgUser?.first_name ? `, ${tgUser.first_name}` : '';
    if (hour >= 5  && hour < 12)  el.textContent = `Доброе утро${name} 👋`;
    else if (hour >= 12 && hour < 18) el.textContent = `Добрый день${name} 👋`;
    else if (hour >= 18 && hour < 23) el.textContent = `Добрый вечер${name} 👋`;
    else                              el.textContent = `Доброй ночи${name} 🌙`;
  }

  function updateTitle() {
    document.getElementById('task-date-title').textContent = formatDateFull(selectedDate);
  }

  // ── Date Strip ───────────────────────────────────────────
  function renderDateStrip() {
    const strip = document.getElementById('date-strip');
    strip.innerHTML = '';
    for (let i = -3; i <= 10; i++) {
      const ds  = dateOffset(i);
      const d   = new Date(ds + 'T00:00:00');
      const el  = document.createElement('button');
      el.className = 'date-item';
      if (ds === todayStr())    el.classList.add('today');
      if (ds === selectedDate)  el.classList.add('selected');
      const hasTasks = data.tasks.some(t => taskDateStr(t) === ds && !t.done);
      if (hasTasks) el.classList.add('has-tasks');
      if (isOverdue({ deadline: ds + 'T23:59:59Z' }) && hasTasks) el.classList.add('overdue');
      el.innerHTML = `<span class="day-name">${DAY_NAMES[d.getDay()]}</span><span class="day-num">${d.getDate()}</span>`;
      el.addEventListener('click', () => {
        selectedDate   = ds;
        showingOverdue = false;
        haptic.select();
        renderDateStrip();
        renderTasks();
        updateTitle();
      });
      strip.appendChild(el);
    }
    requestAnimationFrame(() => {
      const sel = strip.querySelector('.selected');
      if (sel) sel.scrollIntoView({ inline:'center', behavior:'smooth' });
    });
  }

  // ── Overdue Banner ────────────────────────────────────────
  function renderOverdue() {
    const banner  = document.getElementById('overdue-banner');
    const textEl  = document.getElementById('overdue-text');
    const overdue = data.tasks.filter(t => isOverdue(t) && !t.done);
    if (overdue.length > 0 && selectedDate === todayStr()) {
      banner.classList.add('visible'); banner.style.display = '';
      const n = overdue.length;
      const w = n === 1 ? 'задача' : n < 5 ? 'задачи' : 'задач';
      textEl.textContent = `${n} просроченн${n === 1 ? 'ая' : 'ых'} ${w}`;
    } else {
      banner.classList.remove('visible'); banner.style.display = 'none';
    }
  }

  // ── Task List Render ──────────────────────────────────────
  function renderTasks() {
    const container = document.getElementById('task-sections');
    const emptyEl   = document.getElementById('empty-tasks');

    let dayTasks;
    if (showingOverdue) {
      dayTasks = data.tasks.filter(t => isOverdue(t) && !t.done);
    } else {
      dayTasks = data.tasks.filter(t => taskDateStr(t) === selectedDate);
    }

    renderOverdue();

    if (dayTasks.length === 0) {
      container.innerHTML = '';
      emptyEl.style.display = 'block';
      return;
    }
    emptyEl.style.display = 'none';

    // Group by category
    const groups = {};
    CATEGORIES.forEach(c => {
      const ct = dayTasks.filter(t => t.category === c);
      if (ct.length > 0) groups[c] = ct;
    });
    // Uncategorised
    const other = dayTasks.filter(t => !CATEGORIES.includes(t.category));
    if (other.length > 0) groups['general'] = other;

    container.innerHTML = '';
    Object.entries(groups).forEach(([cat, tasks]) => {
      const section   = document.createElement('div');
      section.className = 'task-section';
      const sorted    = [...tasks].sort((a,b) => {
        if (a.done !== b.done) return a.done ? 1 : -1;
        return (PRIORITY_ORDER[a.priority]||1) - (PRIORITY_ORDER[b.priority]||1);
      });
      const remaining = sorted.filter(t => !t.done).length;
      const label     = CAT_LABELS[cat] || 'Другое';
      const color     = CAT_COLORS[cat] || '#8e8e93';

      section.innerHTML = `
        <div class="section-header">
          <div class="section-dot" style="background:${color}"></div>
          <h3>${label}</h3>
          <span class="section-count">${remaining} / ${sorted.length}</span>
        </div>`;
      sorted.forEach(task => section.appendChild(createTaskCard(task)));
      container.appendChild(section);
    });
  }

  // ── Swipe Gestures ────────────────────────────────────────
  function setupSwipe(wrapper, card, task) {
    let startX = 0, startY = 0, currentX = 0, swiping = false, locked = false;
    const THRESHOLD = 70;
    const leftBg  = wrapper.querySelector('.task-swipe-bg.left');
    const rightBg = wrapper.querySelector('.task-swipe-bg.right');

    card.addEventListener('touchstart', (e) => {
      if (task.done) return;
      startX = e.touches[0].clientX; startY = e.touches[0].clientY;
      currentX = 0; swiping = false; locked = false;
      card.classList.add('swiping');
    }, { passive:true });

    card.addEventListener('touchmove', (e) => {
      if (task.done || locked === 'vertical') return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (!swiping && !locked) {
        if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 10) { locked = 'vertical'; return; }
        if (Math.abs(dx) > 10) { locked = 'horizontal'; swiping = true; }
      }
      if (!swiping) return;
      currentX = dx;
      card.style.transform = `translateX(${dx}px)`;
      if (dx > 30)  { leftBg.classList.add('visible');  rightBg.classList.remove('visible'); if (dx > THRESHOLD) haptic.select(); }
      else if (dx < -30) { rightBg.classList.add('visible'); leftBg.classList.remove('visible'); if (dx < -THRESHOLD) haptic.select(); }
      else { leftBg.classList.remove('visible'); rightBg.classList.remove('visible'); }
    }, { passive:true });

    card.addEventListener('touchend', () => {
      if (task.done) return;
      card.classList.remove('swiping');
      if (currentX > THRESHOLD)       completeTask(task, card, wrapper);
      else if (currentX < -THRESHOLD) deleteTask(task, card);
      else {
        card.style.transform = '';
        leftBg.classList.remove('visible'); rightBg.classList.remove('visible');
      }
      currentX = 0; swiping = false; locked = false;
    }, { passive:true });
  }

  // ── Complete Task ─────────────────────────────────────────
  async function completeTask(task, card, wrapper) {
    haptic.success();
    card.classList.add('completing');

    const xpAmount = task.priority === 'high' ? XP_HIGH_PRIORITY : XP_TASK_DONE;
    const popup = document.createElement('div');
    popup.className = 'xp-popup';
    popup.textContent = `+${xpAmount} XP`;
    wrapper.appendChild(popup);

    try {
      await apiFetch(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body:   JSON.stringify({ done: true }),
      });
    } catch (err) {
      console.warn('[App] completeTask error:', err.message);
    }

    // Move to local history immediately (optimistic)
    data.tasks   = data.tasks.filter(x => x.id !== task.id);
    const doneTask = { ...task, done: true, done_at: new Date().toISOString() };
    data.history.unshift(doneTask);

    addXP(xpAmount);
    healHP(HP_TASK_DONE_HEAL);
    animateXPGain();

    setTimeout(() => {
      renderTasks();
      renderDateStrip();
      renderWeekStats();
      renderStreak();
      checkAchievements();
    }, 400);
  }

  // ── Delete Task ───────────────────────────────────────────
  async function deleteTask(task, card) {
    haptic.warning();
    card.classList.add('removing');
    try {
      await apiFetch(`/api/tasks/${task.id}`, { method: 'DELETE' });
    } catch (err) {
      console.warn('[App] deleteTask error:', err.message);
    }
    data.tasks = data.tasks.filter(x => x.id !== task.id);
    setTimeout(() => { renderTasks(); renderDateStrip(); renderWeekStats(); renderStreak(); }, 400);
  }

  // ── Task Card ─────────────────────────────────────────────
  function createTaskCard(task) {
    const wrapper = document.createElement('div');
    wrapper.className = 'task-card-wrapper';

    const leftBg = document.createElement('div');
    leftBg.className = 'task-swipe-bg left';
    leftBg.innerHTML = '<span class="swipe-icon">✓</span>';

    const rightBg = document.createElement('div');
    rightBg.className = 'task-swipe-bg right';
    rightBg.innerHTML = '<span class="swipe-icon">🗑</span>';

    wrapper.appendChild(leftBg);
    wrapper.appendChild(rightBg);

    const card = document.createElement('div');
    card.className = `task-card${task.done ? ' done' : ''}`;
    card.setAttribute('data-priority', task.priority || 'medium');

    // Checkbox
    const check = document.createElement('input');
    check.type = 'checkbox'; check.className = 'task-check'; check.checked = task.done;
    check.addEventListener('change', () => {
      if (check.checked) completeTask(task, card, wrapper);
      else { check.checked = false; }
    });

    // Body
    const body = document.createElement('div');
    body.className = 'task-body';

    const textEl = document.createElement('div');
    textEl.className = 'task-text';
    textEl.textContent = task.text;
    body.appendChild(textEl);

    if (task.notes) {
      const notes = document.createElement('div');
      notes.className = 'task-notes-preview';
      notes.textContent = task.notes;
      body.appendChild(notes);
    }

    // Meta row
    const meta = document.createElement('div');
    meta.className = 'task-meta';

    if (task.priority === 'high') {
      const tag = document.createElement('span');
      tag.className = 'task-tag priority-high'; tag.textContent = '🔴 Важно';
      meta.appendChild(tag);
    }

    if (isOverdue(task) && !task.done) {
      const tag = document.createElement('span');
      tag.className = 'task-tag overdue'; tag.textContent = `Просрочено`;
      meta.appendChild(tag);
    }

    // Deadline badge
    if (task.deadline) {
      const tag = document.createElement('span');
      tag.className = 'task-tag deadline-tag';
      tag.textContent = '⏰ ' + formatDeadline(task.deadline);
      meta.appendChild(tag);
    }

    if (meta.children.length > 0) body.appendChild(meta);

    // Subtasks (stored locally on task object if any)
    if (task._subtasks && task._subtasks.length > 0) {
      const subsEl = document.createElement('div');
      subsEl.className = 'task-subtasks'; subsEl.style.display = 'none';
      task._subtasks.forEach(st => {
        const item  = document.createElement('div');
        item.className = `subtask-item${st.done ? ' done' : ''}`;
        const stCheck = document.createElement('input');
        stCheck.type = 'checkbox'; stCheck.className = 'subtask-check'; stCheck.checked = st.done;
        const stText  = document.createElement('span');
        stText.className = 'subtask-text'; stText.textContent = st.text;
        item.appendChild(stCheck); item.appendChild(stText);
        subsEl.appendChild(item);
      });
      body.appendChild(subsEl);
      textEl.addEventListener('click', () => {
        subsEl.style.display = subsEl.style.display === 'none' ? 'block' : 'none';
      });
    }

    // Delete button
    const del = document.createElement('button');
    del.className = 'task-delete'; del.setAttribute('aria-label','Удалить');
    del.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>`;
    del.addEventListener('click', () => deleteTask(task, card));

    card.appendChild(check); card.appendChild(body); card.appendChild(del);
    wrapper.appendChild(card);
    if (!task.done) setupSwipe(wrapper, card, task);
    return wrapper;
  }

  // ── Search ────────────────────────────────────────────────
  const searchBar     = document.getElementById('search-bar');
  const searchInput   = document.getElementById('search-input');
  const searchResults = document.getElementById('search-results');

  document.getElementById('btn-search').addEventListener('click', () => {
    haptic.light();
    searchBar.classList.toggle('open');
    if (searchBar.classList.contains('open')) searchInput.focus();
    else { searchInput.value = ''; searchResults.style.display = 'none'; }
  });
  document.getElementById('btn-search-close').addEventListener('click', () => {
    searchBar.classList.remove('open'); searchInput.value = ''; searchResults.style.display = 'none';
  });
  searchInput.addEventListener('input', () => {
    const q = searchInput.value.trim().toLowerCase();
    if (q.length < 2) { searchResults.style.display = 'none'; return; }
    const results = [
      ...data.tasks.filter(t => t.text.toLowerCase().includes(q) || (t.notes||'').toLowerCase().includes(q)),
      ...data.history.filter(h => h.text.toLowerCase().includes(q)).slice(0,5),
    ];
    searchResults.style.display = 'block';
    searchResults.innerHTML = results.length === 0
      ? '<div style="padding:12px;text-align:center;color:var(--hint);font-size:0.85rem">Ничего не найдено</div>'
      : '';
    results.forEach(t => {
      const item = document.createElement('div');
      item.className = 'search-result-item';
      item.innerHTML = `
        <div class="search-result-dot" style="background:${CAT_COLORS[t.category]||'#8e8e93'}"></div>
        <span class="search-result-text${t.done ? '" style="text-decoration:line-through' : ''}">${escHtml(t.text)}</span>
        <span class="search-result-date">${t.done ? '✓ ' : ''}${t.deadline ? formatDeadline(t.deadline) : ''}</span>`;
      item.addEventListener('click', () => {
        if (!t.done) {
          selectedDate   = taskDateStr(t);
          showingOverdue = false;
          searchBar.classList.remove('open'); searchInput.value = ''; searchResults.style.display = 'none';
          haptic.light(); renderDateStrip(); renderTasks(); updateTitle();
        }
      });
      searchResults.appendChild(item);
    });
  });

  // ── History ───────────────────────────────────────────────
  function renderHistory() {
    const container = document.getElementById('history-list');
    const emptyEl   = document.getElementById('empty-history');
    const subtitle  = document.getElementById('history-subtitle');
    const statsEl   = document.getElementById('history-stats');

    if (data.history.length === 0) {
      container.innerHTML = ''; emptyEl.style.display = 'block'; statsEl.innerHTML = '';
      subtitle.textContent = 'Выполненные задачи'; return;
    }
    emptyEl.style.display = 'none';
    subtitle.textContent  = `${data.history.length} задач выполнено`;

    const catCounts = {};
    CATEGORIES.forEach(c => catCounts[c] = 0);
    data.history.forEach(h => { if (catCounts[h.category] !== undefined) catCounts[h.category]++; });
    statsEl.innerHTML = '';
    CATEGORIES.forEach(c => {
      if (catCounts[c] === 0) return;
      const card = document.createElement('div');
      card.className = 'history-stat-card';
      card.innerHTML = `
        <div class="history-stat-num" style="color:${CAT_COLORS[c]}">${catCounts[c]}</div>
        <div class="history-stat-label">${CAT_EMOJI[c]} ${CAT_LABELS[c]}</div>`;
      statsEl.appendChild(card);
    });

    const groups = {};
    data.history.forEach(h => {
      const dk = (h.done_at || h.deadline || '').slice(0,10);
      if (!groups[dk]) groups[dk] = [];
      groups[dk].push(h);
    });
    const sortedDates = Object.keys(groups).sort((a,b) => b.localeCompare(a));
    container.innerHTML = '';
    sortedDates.forEach(dk => {
      const group  = document.createElement('div');
      group.className = 'history-group';
      const header = document.createElement('div');
      header.className = 'history-date'; header.textContent = formatDateFull(dk);
      group.appendChild(header);
      groups[dk].forEach(h => {
        const item = document.createElement('div');
        item.className = 'history-item';
        item.innerHTML = `
          <div class="history-dot" style="background:${CAT_COLORS[h.category]||'#8e8e93'}"></div>
          <span class="history-item-text">${escHtml(h.text)}</span>
          <span class="history-item-time">${h.done_at ? formatTime(h.done_at) : ''}</span>`;
        group.appendChild(item);
      });
      container.appendChild(group);
    });
  }

  // ── Navigation ────────────────────────────────────────────
  document.querySelectorAll('.nav-item[data-view]').forEach(btn => {
    btn.addEventListener('click', () => {
      const viewId = btn.getAttribute('data-view');
      haptic.light();
      document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
      document.querySelectorAll('.nav-item[data-view]').forEach(n => n.classList.remove('active'));
      document.getElementById(`view-${viewId}`).classList.add('active');
      btn.classList.add('active');
      if (viewId === 'history')      renderHistory();
      if (viewId === 'achievements') renderAchievements();
    });
  });

  // ── Modal ─────────────────────────────────────────────────
  const overlay     = document.getElementById('modal-overlay');
  const inputText   = document.getElementById('input-task-text');
  const inputDate   = document.getElementById('input-task-date');
  const inputTime   = document.getElementById('input-task-time');
  const inputNotes  = document.getElementById('input-task-notes');
  const inputSubtask = document.getElementById('input-subtask');
  const modalSubtasksList = document.getElementById('modal-subtasks');

  let selCategory = 'study';
  let selPriority = 'medium';

  function openModal() {
    inputText.value = ''; inputNotes.value = '';
    inputDate.value = selectedDate;
    inputTime.value = '09:00';
    selCategory = 'study'; selPriority = 'medium';
    modalSubtasks = [];
    renderModalSubtasks(); updateAllChips();
    overlay.classList.add('open'); haptic.light();
    setTimeout(() => inputText.focus(), 350);
  }

  function closeModal() { overlay.classList.remove('open'); }

  function updateAllChips() {
    document.querySelectorAll('#chip-category .chip').forEach(c => c.classList.toggle('active', c.dataset.value === selCategory));
    document.querySelectorAll('#chip-priority .chip').forEach(c => c.classList.toggle('active', c.dataset.value === selPriority));
  }

  function setupChipGroup(groupId, setter) {
    document.getElementById(groupId).querySelectorAll('.chip').forEach(chip => {
      chip.addEventListener('click', () => { setter(chip.dataset.value); updateAllChips(); haptic.select(); });
    });
  }

  setupChipGroup('chip-category', v => selCategory = v);
  setupChipGroup('chip-priority', v => selPriority = v);

  function renderModalSubtasks() {
    modalSubtasksList.innerHTML = '';
    modalSubtasks.forEach((st, i) => {
      const item = document.createElement('div');
      item.className = 'modal-subtask-item';
      item.innerHTML = `
        <span style="flex:1">${escHtml(st)}</span>
        <button class="subtask-remove" data-idx="${i}" aria-label="Удалить">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>`;
      item.querySelector('.subtask-remove').addEventListener('click', () => {
        modalSubtasks.splice(i,1); renderModalSubtasks(); haptic.light();
      });
      modalSubtasksList.appendChild(item);
    });
  }

  document.getElementById('btn-add-subtask').addEventListener('click', () => {
    const v = inputSubtask.value.trim(); if (!v) return;
    modalSubtasks.push(v); inputSubtask.value = ''; renderModalSubtasks(); haptic.light();
  });
  inputSubtask.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); document.getElementById('btn-add-subtask').click(); }
  });

  document.getElementById('btn-add-task').addEventListener('click', openModal);
  document.getElementById('btn-add-first')?.addEventListener('click', openModal);
  document.getElementById('btn-cancel-task').addEventListener('click', () => { closeModal(); haptic.light(); });
  overlay.addEventListener('click', e => { if (e.target === overlay) closeModal(); });

  // ── Save Task ─────────────────────────────────────────────
  document.getElementById('btn-save-task').addEventListener('click', async () => {
    const text = inputText.value.trim();
    if (!text) { haptic.warning(); inputText.focus(); return; }

    const dateVal = inputDate.value || selectedDate;
    const timeVal = inputTime.value || '09:00';

    // Build UTC deadline from local date + time + user timezone
    // We convert local datetime string to UTC via Date constructor
    const localDTStr   = `${dateVal}T${timeVal}:00`;
    const localDate    = new Date(localDTStr);
    const deadlineISO  = localDate.toISOString(); // UTC

    const newTask = {
      id:       uid(),  // temporary local ID until server responds
      text,
      notes:    inputNotes.value.trim(),
      category: selCategory,
      priority: selPriority,
      deadline: deadlineISO,
      done:     false,
      _subtasks: modalSubtasks.map(s => ({ id: uid(), text: s, done: false })),
    };

    // Optimistically add to local state
    data.tasks.push(newTask);
    haptic.success();
    closeModal();
    renderTasks(); renderDateStrip(); renderWeekStats(); renderStreak();

    // Persist to server (replaces temp ID with real UUID)
    try {
      const json = await apiFetch('/api/tasks', {
        method: 'POST',
        body:   JSON.stringify({
          text:     newTask.text,
          notes:    newTask.notes,
          category: newTask.category,
          priority: newTask.priority,
          deadline: deadlineISO,
        }),
      });
      // Swap the temporary task with the real server response
      const idx = data.tasks.findIndex(t => t.id === newTask.id);
      if (idx !== -1) {
        data.tasks[idx] = { ...json.task, _subtasks: newTask._subtasks };
      }
    } catch (err) {
      console.warn('[App] saveTask error:', err.message);
      showToast('⚠️','Ошибка сети','Задача сохранена локально');
    }
  });

  // ── Overdue: show all ─────────────────────────────────────
  document.getElementById('btn-show-overdue').addEventListener('click', () => {
    showingOverdue = true; haptic.light();
    document.getElementById('task-date-title').textContent = 'Просроченные';
    document.querySelectorAll('.date-item').forEach(d => d.classList.remove('selected'));
    renderTasks();
  });

  // ── Clear History ─────────────────────────────────────────
  document.getElementById('btn-clear-history').addEventListener('click', () => {
    if (data.history.length === 0) return;
    haptic.warning();
    const doIt = () => { data.history = []; renderHistory(); renderWeekStats(); renderStreak(); haptic.success(); };
    if (tg?.showConfirm) {
      tg.showConfirm('Очистить всю историю?', ok => { if (ok) doIt(); });
    } else {
      if (confirm('Очистить всю историю?')) doIt();
    }
  });

  // ── Init ──────────────────────────────────────────────────
  updateGreeting();
  updateTitle();

  loadGami(async () => {
    renderGamification();

    // Sync user timezone to server (non-blocking)
    syncUser().catch(() => {});

    // Load tasks from server
    await loadTasks();

    processOverdueHP();
    renderDateStrip();
    renderTasks();
    renderWeekStats();
    renderStreak();
    checkAchievements();
  });

});
