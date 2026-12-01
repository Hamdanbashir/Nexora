'use strict';
(() => {
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const BUILDINGS = ['AUSOM', 'AD', 'B2', 'Labs'];
const $ = id => document.getElementById(id);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const normalize = value => String(value ?? '').trim().toLowerCase();
const nameKey = value => normalize(value).replace(/[.'’-]/g, '').replace(/\s+/g, ' ');

function pstParts() {
  return Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi', weekday: 'long', year: 'numeric', month: 'short', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date()).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
}
function toMinutes(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value));
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
}
function fmt(value) {
  const minutes = toMinutes(value);
  if (!Number.isFinite(minutes)) return value;
  const hour = Math.floor(minutes / 60);
  return `${String(hour % 12 || 12).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')} ${hour >= 12 ? 'PM' : 'AM'}`;
}
function floorName(floor, building) {
  if (Number(floor) === 0) return building === 'AUSOM' ? 'Ground Floor' : 'Basement';
  const suffix = floor === 1 ? 'st' : floor === 2 ? 'nd' : floor === 3 ? 'rd' : 'th';
  return `${floor}${suffix} Floor`;
}
function buildingName(building) {
  if (building === 'AUSOM') return 'AUSOM Block';
  if (building === 'Labs') return 'Laboratories';
  return `${building} Block`;
}
function initials(name) {
  const parts = String(name).split(/\s+/).filter(part => part && !/^(dr|mr|ms|mrs|prof)\.?$/i.test(part));
  return (parts.slice(0, 2).map(part => part[0]).join('') || '?').toUpperCase();
}
function fingerprint(record) {
  return [record.building, record.floor, normalize(record.room), record.day, record.start, record.end, normalize(record.subject), normalize(record.teacher), normalize(record.section)].join('||');
}

const sourceData = Array.isArray(window.UNI_TIMETABLE) ? window.UNI_TIMETABLE : [];
const sourceTeachers = Array.isArray(window.UNI_TEACHERS) ? window.UNI_TEACHERS : [];
let overrides = [];
let imported = null;
let suppressed = new Set();
let dismissed = new Set();
let favorites = [];
let recent = [];
let records = [];
let rooms = [];
let roomByKey = new Map();
let teachers = [];
let subjects = [];
let currentView = 'dashboard';
let building = 'AUSOM';
let floor = 4;
let selected = '';
let dayChoice = 'live';
let scheduleMode = 'day';
let lastMinute = '';
let editingFp = '';
let conflictLimit = 40;
let prefs = { theme: 'light', density: 'comfortable' };
const statMemory = {};

function validateRecord(record) {
  return record && BUILDINGS.includes(record.building) && Number.isInteger(Number(record.floor)) && Number(record.floor) >= 0 && record.room && DAYS.includes(record.day) && Number.isFinite(toMinutes(record.start)) && Number.isFinite(toMinutes(record.end)) && toMinutes(record.start) < toMinutes(record.end) && record.subject && record.teacher && record.section;
}
function cleanRecord(record) {
  return {
    room: String(record.room).trim(),
    building: record.building,
    floor: Number(record.floor),
    day: record.day,
    start: record.start,
    end: record.end,
    subject: String(record.subject).trim(),
    teacher: String(record.teacher).trim(),
    section: String(record.section).trim(),
    sources: Array.isArray(record.sources) ? record.sources.map(String) : [String(record.source || 'Imported')],
    sourcePage: record.sourcePage ?? null,
    local: !!record.local
  };
}
function readList(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value.map(String) : [];
  } catch (error) {
    return [];
  }
}
function readStorage() {
  try {
    const storedOverrides = JSON.parse(localStorage.getItem('au_local_sessions') || '[]');
    overrides = Array.isArray(storedOverrides) ? storedOverrides.filter(validateRecord).map(cleanRecord) : [];
    const storedImport = JSON.parse(localStorage.getItem('au_imported_schedule') || 'null');
    imported = Array.isArray(storedImport) && storedImport.every(validateRecord) ? storedImport.map(cleanRecord) : null;
    suppressed = new Set(readList('au_suppressed'));
    dismissed = new Set(readList('au_dismissed_conflicts'));
    favorites = readList('au_favorites');
    recent = readList('au_recent').slice(0, 8);
    prefs = { theme: 'light', density: 'comfortable', ...JSON.parse(localStorage.getItem('au_prefs') || '{}') };
  } catch (error) {
    overrides = [];
    imported = null;
    showError('Saved browser changes could not be read. Using the packaged timetable.');
  }
}
function saveStorage() {
  try {
    localStorage.setItem('au_local_sessions', JSON.stringify(overrides));
    if (imported) localStorage.setItem('au_imported_schedule', JSON.stringify(imported));
    else localStorage.removeItem('au_imported_schedule');
    localStorage.setItem('au_suppressed', JSON.stringify([...suppressed]));
    localStorage.setItem('au_dismissed_conflicts', JSON.stringify([...dismissed]));
    localStorage.setItem('au_favorites', JSON.stringify(favorites));
    localStorage.setItem('au_recent', JSON.stringify(recent));
    localStorage.setItem('au_prefs', JSON.stringify(prefs));
  } catch (error) {
    showError('Browser storage is unavailable. Changes will last only until this page closes.');
  }
}
function applyPrefs() {
  document.documentElement.dataset.theme = prefs.theme === 'dark' ? 'dark' : '';
  if (prefs.theme !== 'dark') delete document.documentElement.dataset.theme;
  document.documentElement.dataset.density = prefs.density === 'compact' ? 'compact' : '';
  if (prefs.density !== 'compact') delete document.documentElement.dataset.density;
  $('themeToggle').setAttribute('aria-pressed', prefs.theme === 'dark' ? 'true' : 'false');
  $('densityToggle').setAttribute('aria-pressed', prefs.density === 'compact' ? 'true' : 'false');
}
function showError(message) {
  $('errorBanner').textContent = message;
  $('errorBanner').hidden = false;
}
function updateData() {
  const base = (imported || sourceData).filter(validateRecord).map(cleanRecord).filter(record => !suppressed.has(fingerprint(record)));
  records = [...base, ...overrides];
  roomByKey = new Map();
  for (const record of records) {
    const key = `${record.building}|${record.floor}|${record.room}`;
    if (!roomByKey.has(key)) roomByKey.set(key, { key, room: record.room, building: record.building, floor: record.floor, schedule: [] });
    roomByKey.get(key).schedule.push(record);
  }
  rooms = [...roomByKey.values()].sort((a, b) => a.building.localeCompare(b.building) || a.floor - b.floor || a.room.localeCompare(b.room, undefined, { numeric: true }));
  buildDirectory();
  updateBanner();
}
function buildDirectory() {
  const map = new Map();
  function add(name, department, subject) {
    name = String(name || '').trim();
    if (!name || /^not specified|unknown$/i.test(name)) return null;
    const key = nameKey(name);
    if (!map.has(key)) map.set(key, { name, aliases: new Set(), department: department || 'Not specified', subjects: new Set(), sessions: 0 });
    const teacher = map.get(key);
    teacher.aliases.add(name);
    if (name.length > teacher.name.length) teacher.name = name;
    if (department && department !== 'Timetable record' && teacher.department === 'Not specified') teacher.department = department;
    if (subject) teacher.subjects.add(String(subject).trim());
    return teacher;
  }
  for (const teacher of sourceTeachers) {
    const name = teacher['Teacher Name'] || teacher.name;
    const department = teacher.Department || teacher.department || 'Not specified';
    const subjectsValue = teacher['Subject(s)'] || teacher.subjects || '';
    const values = Array.isArray(subjectsValue) ? subjectsValue : String(subjectsValue).split(/\s*;\s*|\s*\|\s*/).filter(Boolean);
    if (!values.length) add(name, department, '');
    for (const subject of values) add(name, department, subject);
  }
  for (const record of records) {
    const teacher = add(record.teacher, 'Timetable record', record.subject);
    if (teacher) teacher.sessions += 1;
  }
  teachers = [...map.values()].map(teacher => ({
    ...teacher,
    aliases: [...teacher.aliases].filter(alias => alias !== teacher.name),
    subjects: [...teacher.subjects].filter(Boolean).sort()
  })).sort((a, b) => a.name.localeCompare(b.name));
  const subjectMap = new Map();
  for (const teacher of teachers) {
    for (const subject of teacher.subjects) {
      const key = normalize(subject);
      if (!subjectMap.has(key)) subjectMap.set(key, { name: subject, teachers: new Set() });
      subjectMap.get(key).teachers.add(teacher.name);
    }
  }
  subjects = [...subjectMap.values()].map(subject => ({ name: subject.name, teachers: [...subject.teachers] })).sort((a, b) => a.name.localeCompare(b.name));
}
function currentDay() {
  return dayChoice === 'live' ? pstParts().weekday : dayChoice;
}
function currentTime() {
  const parts = pstParts();
  return Number(parts.hour) * 60 + Number(parts.minute);
}
function clockApplies() {
  const today = pstParts().weekday;
  return dayChoice === 'live' || dayChoice === today;
}
function status(room, day = currentDay(), now = currentTime()) {
  const today = room.schedule.filter(session => session.day === day).sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
  if (!clockApplies()) return { kind: 'free', label: today.length ? 'Scheduled' : 'No classes', session: null, countdown: today.length ? `${today.length} classes on this day` : 'Nothing scheduled' };
  const active = today.find(session => toMinutes(session.start) <= now && now < toMinutes(session.end));
  if (active) return { kind: 'active-room', label: 'In class', session: active, countdown: `Ends in ${toMinutes(active.end) - now} min` };
  const next = today.find(session => toMinutes(session.start) > now);
  if (next && toMinutes(next.start) - now <= 80) return { kind: 'upcoming', label: 'Upcoming', session: next, countdown: `Starts in ${toMinutes(next.start) - now} min` };
  return { kind: 'free', label: 'Free', session: next || null, countdown: next ? `Next ${fmt(next.start)}` : 'Free for the rest of the day' };
}
function fillSelect(element, items, value) {
  element.innerHTML = items.map(([itemValue, label]) => `<option value="${escapeHTML(itemValue)}" ${String(itemValue) === String(value) ? 'selected' : ''}>${escapeHTML(label)}</option>`).join('');
}
function floorList(name) {
  if (name === 'AUSOM') return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  return [...new Set(rooms.filter(room => room.building === name).map(room => room.floor))].sort((a, b) => a - b);
}
function ensureSelection() {
  const available = rooms.filter(room => room.building === building && room.floor === floor);
  if (!available.some(room => room.key === selected)) selected = available[0]?.key || '';
}
function setStat(id, value) {
  const element = $(id);
  const from = Number(statMemory[id] ?? value);
  statMemory[id] = value;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || from === value) {
    element.textContent = value;
    return;
  }
  const started = performance.now();
  function frame(now) {
    const progress = Math.min(1, (now - started) / 420);
    element.textContent = Math.round(from + (value - from) * progress);
    if (progress < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
function roomButton(room, day, now, list) {
  const state = status(room, day, now);
  const line = state.kind === 'free' && !state.session ? 'Free' : (state.session?.subject || 'Free');
  const teacher = state.session && state.kind !== 'free' ? state.session.teacher : (state.kind === 'free' ? '' : '');
  const detail = state.countdown || state.label;
  if (list) {
    return `<button class="room-row ${state.kind} ${room.key === selected ? 'selected' : ''}" data-key="${escapeHTML(room.key)}"><span class="grow"><strong>${escapeHTML(room.room)}</strong><small>${escapeHTML(line)}${teacher ? ' · ' + escapeHTML(teacher) : ''}</small></span><span class="eta">${escapeHTML(detail)}</span></button>`;
  }
  return `<button class="room ${state.kind} ${room.key === selected ? 'selected' : ''}" data-key="${escapeHTML(room.key)}" aria-label="${escapeHTML(room.room)} ${escapeHTML(state.label)}"><strong>${escapeHTML(room.room)}</strong><small>${escapeHTML(line)}</small><small>${escapeHTML(state.kind === 'free' ? '' : state.session?.teacher || '')}</small><span class="eta">${escapeHTML(detail)}</span></button>`;
}
function renderFavorites() {
  const known = favorites.filter(key => roomByKey.has(key));
  $('favoriteList').innerHTML = known.length
    ? known.map(key => {
      const room = roomByKey.get(key);
      return `<button type="button" data-pin="${escapeHTML(key)}"><span>${escapeHTML(room.room)}</span><small>${escapeHTML(room.building)}</small></button>`;
    }).join('')
    : '<div class="empty-pin">Pin a room from its details.</div>';
}
function renderDashboard() {
  if (currentView !== 'dashboard') return;
  ensureSelection();
  fillSelect($('buildingSelect'), BUILDINGS.map(item => [item, buildingName(item)]), building);
  fillSelect($('daySelect'), [['live', 'Live · today'], ...DAYS.map(day => [day, day])], dayChoice);
  const floors = floorList(building);
  $('floorTabs').innerHTML = floors.map(level => `<button class="floor-tab ${level === floor ? 'active' : ''}" data-floor="${level}" aria-pressed="${level === floor}">${escapeHTML(floorName(level, building).replace(' Floor', ''))}</button>`).join('');
  $('mapTitle').textContent = floorName(floor, building);
  document.querySelectorAll('[data-building]').forEach(button => button.classList.toggle('selected', button.dataset.building === building));
  const floorRooms = rooms.filter(room => room.building === building && room.floor === floor);
  const now = currentTime();
  const day = currentDay();
  const query = normalize($('roomSearch').value);
  const matches = floorRooms.filter(room => !query || [room.room, ...room.schedule.flatMap(session => [session.teacher, session.subject, session.section])].some(value => normalize(value).includes(query)));
  $('roomResultCount').textContent = `${matches.length} room${matches.length === 1 ? '' : 's'}`;
  const states = floorRooms.map(room => status(room, day, now));
  const live = clockApplies();
  $('labelActive').textContent = live ? 'In class' : 'With classes';
  $('labelFree').textContent = live ? 'Free' : 'Empty';
  $('labelUpcoming').textContent = live ? 'Upcoming' : 'Later today';
  setStat('statTotal', floorRooms.length);
  setStat('statActive', live ? states.filter(state => state.kind === 'active-room').length : floorRooms.filter(room => room.schedule.some(session => session.day === day)).length);
  setStat('statFree', live ? states.filter(state => state.kind === 'free').length : floorRooms.filter(room => !room.schedule.some(session => session.day === day)).length);
  setStat('statUpcoming', live ? states.filter(state => state.kind === 'upcoming').length : 0);
  if (!matches.length) {
    const message = floorRooms.length ? 'Nothing on this floor matches that filter.' : 'This floor has no rooms in the timetable.';
    $('floorplan').innerHTML = `<div class="empty-floor">${message}</div>`;
    $('roomList').innerHTML = `<div class="empty-floor">${message}</div>`;
  } else {
    $('floorplan').innerHTML = matches.map(room => roomButton(room, day, now, false)).join('');
    $('roomList').innerHTML = matches.map(room => roomButton(room, day, now, true)).join('');
  }
  const recentRooms = recent.map(key => roomByKey.get(key)).filter(Boolean);
  $('recentRow').hidden = !recentRooms.length;
  $('recentRow').innerHTML = recentRooms.length ? `<span class="small-muted">Recent</span>${recentRooms.map(room => `<button class="chip" type="button" data-key="${escapeHTML(room.key)}">${escapeHTML(room.room)}</button>`).join('')}` : '';
  renderDetails(day, now);
  renderFavorites();
  writeHash();
}
function renderDetails(day = currentDay(), now = currentTime()) {
  const room = roomByKey.get(selected);
  const band = $('statusBand');
  $('favBtn').setAttribute('aria-pressed', favorites.includes(selected) ? 'true' : 'false');
  if (!room || room.building !== building || room.floor !== floor) {
    $('detailRoom').textContent = 'No room on this floor';
    $('detailStatus').textContent = 'Unmapped';
    $('detailStatus').className = 'pill';
    band.className = 'status-band';
    $('detailEta').textContent = '';
    $('detailLocation').textContent = `${buildingName(building)} · ${floorName(floor, building)}`;
    $('detailSubject').textContent = 'No timetable data for this floor';
    $('detailTeacher').textContent = '—';
    $('detailTime').textContent = '—';
    $('detailSection').textContent = '—';
    $('detailDayTitle').textContent = `${DAYS.includes(day) ? day : 'Today'} schedule`;
    $('scheduleList').innerHTML = '<div class="empty-note">Choose a floor that has rooms.</div>';
    return;
  }
  const state = status(room, day, now);
  $('detailRoom').textContent = room.room;
  $('detailStatus').textContent = state.kind === 'active-room' ? 'In class' : state.kind === 'upcoming' ? 'Upcoming' : (state.label === 'Scheduled' ? 'Has classes' : 'Free');
  $('detailStatus').className = `pill ${state.kind}`;
  band.className = `status-band ${state.kind}`;
  $('detailEta').textContent = state.countdown || '';
  $('detailLocation').textContent = `${buildingName(room.building)} · ${floorName(room.floor, room.building)}`;
  $('detailSubject').textContent = state.session?.subject || 'No class at this time';
  $('detailTeacher').textContent = state.session?.teacher || '—';
  $('detailTime').textContent = state.session ? `${fmt(state.session.start)} – ${fmt(state.session.end)}` : '—';
  $('detailSection').textContent = state.session?.section || '—';
  $('detailDayTitle').textContent = `${DAYS.includes(day) ? day : 'This weekday'} · ${room.room}`;
  const entries = room.schedule.filter(session => session.day === day).sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
  $('scheduleList').innerHTML = entries.length ? entries.map(session => {
    const active = clockApplies() && toMinutes(session.start) <= now && now < toMinutes(session.end);
    const upcoming = clockApplies() && toMinutes(session.start) > now;
    return `<div class="daily-item ${active ? 'is-now' : ''}"><time>${fmt(session.start)} – ${fmt(session.end)}</time><div><strong>${escapeHTML(session.subject)}</strong><small>${escapeHTML(session.teacher)} · ${escapeHTML(session.section)}</small></div><span class="session-tag ${active ? 'now' : upcoming ? 'next' : 'done'}">${active ? 'Now' : upcoming ? 'Later' : 'Done'}</span></div>`;
  }).join('') : '<div class="empty-note">No classes on this day.</div>';
}
function remember(key) {
  if (!key) return;
  recent = [key, ...recent.filter(item => item !== key)].slice(0, 8);
  saveStorage();
}
function goToRoom(key, day) {
  const room = roomByKey.get(key);
  if (!room) return;
  building = room.building;
  floor = room.floor;
  selected = room.key;
  if (day && (day === 'live' || DAYS.includes(day))) dayChoice = day;
  remember(room.key);
  switchView('dashboard');
}
function timeBounds(sessions) {
  let min = 8 * 60;
  let max = 17 * 60;
  for (const session of sessions) {
    min = Math.min(min, toMinutes(session.start));
    max = Math.max(max, toMinutes(session.end));
  }
  min = Math.floor(min / 60) * 60;
  max = Math.ceil(max / 60) * 60;
  if (max <= min) max = min + 60;
  return { min, max };
}
function layoutDay(sessions) {
  const items = sessions.map(session => ({ session, start: toMinutes(session.start), end: toMinutes(session.end), lane: 0 })).sort((a, b) => a.start - b.start);
  const laneEnds = [];
  for (const item of items) {
    let lane = laneEnds.findIndex(end => end <= item.start);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(item.end);
    } else laneEnds[lane] = item.end;
    item.lane = lane;
  }
  return { items, lanes: Math.max(1, laneEnds.length) };
}
function clockLabel(minutes) {
  return fmt(`${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`);
}
function weekMarkup(sessions, labelFor) {
  const bounds = timeBounds(sessions);
  const hours = [];
  for (let minute = bounds.min; minute < bounds.max; minute += 60) hours.push(minute);
  const span = bounds.max - bounds.min;
  const hourPx = 68;
  const height = Math.max(hourPx, hours.length * hourPx);
  const hourHtml = hours.map(minute => `<span class="hour-label" style="top:${((minute - bounds.min) / span) * 100}%">${clockLabel(minute)}</span>`).join('');
  const columns = DAYS.map(day => {
    const laid = layoutDay(sessions.filter(session => session.day === day));
    const blocks = laid.items.map(item => {
      const top = ((item.start - bounds.min) / span) * 100;
      const blockHeight = Math.max(6, ((item.end - item.start) / span) * 100);
      const width = 100 / laid.lanes;
      return `<div class="block" style="top:${top}%;height:${blockHeight}%;left:calc(${item.lane * width}% + 3px);width:calc(${width}% - 6px)"><strong>${escapeHTML(item.session.subject)}</strong><small>${escapeHTML(labelFor(item.session))}</small></div>`;
    }).join('');
    return `<div class="week-col" style="height:${height}px;--hour:${hourPx}px">${blocks}</div>`;
  }).join('');
  return `<div class="week-wrap"><div class="week-grid"><div class="week-corner"></div>${DAYS.map(day => `<div class="week-head">${day.slice(0, 3)}</div>`).join('')}<div class="week-hours" style="height:${height}px">${hourHtml}</div>${columns}</div></div>`;
}
function renderSchedule() {
  const options = rooms.map(room => [room.key, `${room.building} · ${floorName(room.floor, room.building)} · ${room.room}`]);
  fillSelect($('scheduleRoom'), options, selected);
  if (!options.some(([value]) => value === selected)) {
    selected = options[0]?.[0] || '';
    $('scheduleRoom').value = selected;
  }
  const day = DAYS.includes(dayChoice) ? dayChoice : (DAYS.includes(currentDay()) ? currentDay() : 'Monday');
  fillSelect($('scheduleDay'), DAYS.map(item => [item, item]), day);
  $('scheduleDayLabel').hidden = scheduleMode === 'week';
  $('modeDay').classList.toggle('active', scheduleMode === 'day');
  $('modeWeek').classList.toggle('active', scheduleMode === 'week');
  renderScheduleBody();
}
function renderScheduleBody() {
  const room = roomByKey.get($('scheduleRoom').value);
  if (!room) {
    $('scheduleTable').innerHTML = '<p class="empty-note">No rooms loaded.</p>';
    return;
  }
  if (scheduleMode === 'week') {
    $('scheduleTable').innerHTML = weekMarkup(room.schedule, session => `${fmt(session.start)} · ${session.section}`);
    return;
  }
  const day = $('scheduleDay').value;
  const rows = room.schedule.filter(session => session.day === day).sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
  $('scheduleTable').innerHTML = rows.length
    ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Time</th><th>Subject</th><th>Teacher</th><th>Section</th><th>Source</th></tr></thead><tbody>${rows.map(session => `<tr><td>${fmt(session.start)} – ${fmt(session.end)}</td><td>${escapeHTML(session.subject)}</td><td>${escapeHTML(session.teacher)}</td><td>${escapeHTML(session.section)}</td><td>${escapeHTML(session.sources.join(', '))}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="empty-note">No classes for this room on the selected day.</p>';
}
function renderTeachers() {
  const departments = [...new Set(teachers.map(teacher => teacher.department))].sort();
  const previous = $('departmentFilter').value;
  fillSelect($('departmentFilter'), [['', 'All departments'], ...departments.map(department => [department, department])], previous);
  const query = normalize($('teacherSearch').value);
  const department = $('departmentFilter').value;
  const items = teachers.filter(teacher => (!department || teacher.department === department) && [teacher.name, teacher.department, ...teacher.aliases, ...teacher.subjects].some(value => normalize(value).includes(query)));
  $('teacherCount').textContent = `${items.length} / ${teachers.length} teachers`;
  $('teacherCards').innerHTML = items.map(teacher => `<article class="directory-item"><div class="person"><span class="avatar">${escapeHTML(initials(teacher.name))}</span><div><strong>${escapeHTML(teacher.name)}</strong><p>${escapeHTML(teacher.department)}</p></div></div><p><b>Subjects</b><br>${escapeHTML(teacher.subjects.join(' · ') || 'Not listed')}</p><p><b>${teacher.sessions}</b> scheduled entries${teacher.aliases.length ? `<br>Also written as ${escapeHTML(teacher.aliases.join(', '))}` : ''}</p><button class="card-link" type="button" data-teacher="${escapeHTML(teacher.name)}">View this week</button></article>`).join('') || '<p class="empty-note">No matching teachers.</p>';
}
function openTeacher(name) {
  const teacher = teachers.find(item => item.name === name);
  if (!teacher) return;
  const sessions = records.filter(record => nameKey(record.teacher) === nameKey(name));
  $('teacherDrawerName').textContent = teacher.name;
  $('teacherDrawerMeta').textContent = `${teacher.department} · ${teacher.subjects.join(' · ') || 'No listed subjects'}`;
  $('teacherWeek').innerHTML = sessions.length ? weekMarkup(sessions, session => `${session.room} · ${fmt(session.start)}`) : '<p class="empty-note">No scheduled sessions for this teacher.</p>';
  $('teacherDrawer').hidden = false;
}
function renderSubjects() {
  const query = normalize($('subjectSearch').value);
  const items = subjects.filter(subject => normalize(subject.name).includes(query) || subject.teachers.some(teacher => normalize(teacher).includes(query)));
  $('subjectCount').textContent = `${items.length} / ${subjects.length} subjects`;
  $('subjectCards').innerHTML = items.map(subject => `<article class="directory-item"><strong>${escapeHTML(subject.name)}</strong><p><b>Teachers</b><br>${escapeHTML(subject.teachers.join(' · '))}</p><button class="card-link" type="button" data-find="${escapeHTML(subject.name)}">Show classes</button></article>`).join('') || '<p class="empty-note">No matching subjects.</p>';
}
function overlaps(a, b) {
  return toMinutes(a.start) < toMinutes(b.end) && toMinutes(b.start) < toMinutes(a.end);
}
function pairSig(a, b) {
  return [fingerprint(a), fingerprint(b)].sort().join('##');
}
function getConflicts() {
  const output = [];
  const seen = new Set();
  function add(kind, a, b) {
    if (fingerprint(a) === fingerprint(b) || !overlaps(a, b)) return;
    const signature = `${kind}|${pairSig(a, b)}`;
    if (seen.has(signature) || dismissed.has(signature)) return;
    seen.add(signature);
    output.push({ kind, a, b, signature });
  }
  const roomGroups = new Map();
  const teacherGroups = new Map();
  for (const record of records) {
    const roomKey = `${record.building}|${record.floor}|${normalize(record.room)}|${record.day}`;
    const teacherKey = `${nameKey(record.teacher)}|${record.day}`;
    if (!roomGroups.has(roomKey)) roomGroups.set(roomKey, []);
    roomGroups.get(roomKey).push(record);
    if (record.teacher && !/^not specified|unknown$/i.test(record.teacher)) {
      if (!teacherGroups.has(teacherKey)) teacherGroups.set(teacherKey, []);
      teacherGroups.get(teacherKey).push(record);
    }
  }
  for (const entries of roomGroups.values()) {
    entries.sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
    for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += 1) {
        if (toMinutes(entries[j].start) >= toMinutes(entries[i].end)) break;
        add('Room overlap', entries[i], entries[j]);
      }
    }
  }
  for (const entries of teacherGroups.values()) {
    entries.sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
    for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += 1) {
        if (toMinutes(entries[j].start) >= toMinutes(entries[i].end)) break;
        if (`${entries[i].building}|${entries[i].floor}|${normalize(entries[i].room)}` === `${entries[j].building}|${entries[j].floor}|${normalize(entries[j].room)}`) continue;
        add('Teacher double-booked', entries[i], entries[j]);
      }
    }
  }
  return output;
}
function renderAnalytics() {
  const conflicts = getConflicts();
  const data = [['Class entries', records.length], ['Mapped rooms', rooms.length], ['Teachers', teachers.length], ['Open conflicts', conflicts.length]];
  $('analyticsSummary').innerHTML = data.map(([name, value]) => `<div class="stat"><span>${escapeHTML(name)}</span><strong>${value}</strong></div>`).join('');
  const shown = conflicts.slice(0, conflictLimit);
  $('showAllConflicts').hidden = conflicts.length <= conflictLimit;
  $('conflictList').innerHTML = shown.map(conflict => `<article class="conflict-item"><strong>${escapeHTML(conflict.kind)} · ${escapeHTML(conflict.a.day)} · ${fmt(conflict.a.start)}–${fmt(conflict.a.end)}</strong><small>${escapeHTML(conflict.a.building)} ${escapeHTML(conflict.a.room)} · ${escapeHTML(conflict.a.section)}: ${escapeHTML(conflict.a.subject)} (${escapeHTML(conflict.a.teacher)})</small><br><small>${escapeHTML(conflict.b.building)} ${escapeHTML(conflict.b.room)} · ${escapeHTML(conflict.b.section)}: ${escapeHTML(conflict.b.subject)} (${escapeHTML(conflict.b.teacher)})</small><div class="conflict-actions"><button type="button" data-open="${escapeHTML(`${conflict.a.building}|${conflict.a.floor}|${conflict.a.room}`)}" data-day="${escapeHTML(conflict.a.day)}">Open first room</button><button type="button" data-drop="${escapeHTML(fingerprint(conflict.b))}">Keep first</button><button type="button" data-drop="${escapeHTML(fingerprint(conflict.a))}">Keep second</button><button type="button" data-dismiss="${escapeHTML(conflict.signature)}">Dismiss</button></div></article>`).join('') || '<div class="empty-note">No overlapping assignments in the current timetable.</div>';
  if (conflicts.length > shown.length) $('conflictList').insertAdjacentHTML('beforeend', `<p class="small-muted">Showing ${shown.length} of ${conflicts.length}.</p>`);
}
function sessionRows() {
  const query = normalize($('sessionFilter').value);
  return records.filter(record => !query || [record.room, record.teacher, record.subject, record.section, record.building, record.day].some(value => normalize(value).includes(query)));
}
function renderSessionTable() {
  const rows = sessionRows();
  $('sessionCount').textContent = `${Math.min(rows.length, 120)} shown · ${rows.length} match · ${records.length} active`;
  $('sessionTable').innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr><th>When</th><th>Room</th><th>Class</th><th></th></tr></thead><tbody>${rows.slice(0, 120).map(record => {
    const id = fingerprint(record);
    return `<tr><td>${escapeHTML(record.day)}<br>${fmt(record.start)} – ${fmt(record.end)}</td><td>${escapeHTML(record.building)} ${escapeHTML(record.room)}<br>Floor ${record.floor}</td><td>${escapeHTML(record.subject)}<br>${escapeHTML(record.teacher)} · ${escapeHTML(record.section)}</td><td class="row-actions"><button type="button" data-edit="${escapeHTML(id)}">Edit</button><button type="button" data-delete="${escapeHTML(id)}">Remove</button></td></tr>`;
  }).join('')}</tbody></table></div>`;
}
function renderAdmin() {
  if (!editingFp) {
    fillSelect($('adminBuilding'), BUILDINGS.map(item => [item, item]), building);
    fillSelect($('adminDay'), DAYS.map(day => [day, day]), DAYS.includes(currentDay()) ? currentDay() : 'Monday');
  }
  const counts = {};
  for (const record of records) for (const source of record.sources || []) counts[source] = (counts[source] || 0) + 1;
  $('sourceSummary').innerHTML = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([source, count]) => `<div>${escapeHTML(source)} — ${count}</div>`).join('') + `<div>Browser-added or edited — ${overrides.length}</div><div>Hidden packaged rows — ${suppressed.size}</div>`;
  renderSessionTable();
}
function startEdit(id) {
  const record = records.find(item => fingerprint(item) === id);
  if (!record) return;
  editingFp = id;
  const form = $('addClassForm');
  form.building.value = record.building;
  form.room.value = record.room;
  form.floor.value = record.floor;
  form.day.value = record.day;
  form.start.value = record.start;
  form.end.value = record.end;
  form.subject.value = record.subject;
  form.teacher.value = record.teacher;
  form.section.value = record.section;
  $('formTitle').textContent = 'Edit this session';
  $('saveSessionBtn').textContent = 'Save changes';
  $('cancelEdit').hidden = false;
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function cancelEdit() {
  editingFp = '';
  $('addClassForm').reset();
  $('formTitle').textContent = 'Add a class session';
  $('saveSessionBtn').textContent = 'Add session';
  $('cancelEdit').hidden = true;
}
function removeSession(id) {
  const index = overrides.findIndex(record => fingerprint(record) === id);
  if (index >= 0) overrides.splice(index, 1);
  else suppressed.add(id);
  saveStorage();
  updateData();
  renderAdmin();
  $('adminMessage').textContent = 'That session is hidden in this browser.';
}
function renderFinder() {
  fillSelect($('finderBuilding'), [['all', 'All buildings'], ...BUILDINGS.map(item => [item, buildingName(item)])], $('finderBuilding').value || building);
  const day = DAYS.includes($('finderDay').value) ? $('finderDay').value : (DAYS.includes(currentDay()) ? currentDay() : 'Monday');
  fillSelect($('finderDay'), DAYS.map(item => [item, item]), day);
}
function runFinder(event) {
  if (event) event.preventDefault();
  const start = toMinutes($('finderStart').value);
  const end = toMinutes($('finderEnd').value);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
    $('finderSummary').textContent = 'Choose an end time later than the start time.';
    return;
  }
  const day = $('finderDay').value;
  const which = $('finderBuilding').value;
  const free = rooms.filter(room => (which === 'all' || room.building === which) && !room.schedule.some(session => session.day === day && toMinutes(session.start) < end && start < toMinutes(session.end)));
  $('finderSummary').textContent = `${free.length} room${free.length === 1 ? '' : 's'} free on ${day} from ${fmt($('finderStart').value)} to ${fmt($('finderEnd').value)}.`;
  $('freeResults').innerHTML = free.map(room => `<button class="directory-item" type="button" data-key="${escapeHTML(room.key)}" data-day="${escapeHTML(day)}"><strong>${escapeHTML(room.room)}</strong><p>${escapeHTML(buildingName(room.building))} · ${escapeHTML(floorName(room.floor, room.building))}</p></button>`).join('') || '<p class="empty-note">Every mapped room is busy in that window.</p>';
}
function searchCampus(query) {
  const box = $('searchResults');
  const text = normalize(query);
  if (text.length < 2) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  const hits = [];
  for (const room of rooms) {
    if (normalize(room.room).includes(text)) hits.push({ title: room.room, meta: `${buildingName(room.building)} · ${floorName(room.floor, room.building)}`, key: room.key });
    if (hits.length >= 12) break;
  }
  const seen = new Set();
  for (const record of records) {
    if (hits.length >= 14) break;
    const hay = [record.section, record.subject, record.teacher].map(normalize).join(' ');
    if (!hay.includes(text)) continue;
    const id = `${record.section}|${record.subject}|${record.room}|${record.day}|${record.start}`;
    if (seen.has(id)) continue;
    seen.add(id);
    hits.push({ title: `${record.section} · ${record.subject}`, meta: `${record.teacher} · ${record.room} · ${record.day} ${fmt(record.start)}`, key: `${record.building}|${record.floor}|${record.room}`, day: record.day });
  }
  box.hidden = !hits.length;
  box.innerHTML = hits.length ? hits.map((hit, index) => `<button class="search-hit" type="button" data-index="${index}"><strong>${escapeHTML(hit.title)}</strong><small>${escapeHTML(hit.meta)}</small></button>`).join('') : '';
  box._hits = hits;
}
function updateBanner() {
  const conflicts = getConflicts().length;
  $('footerMeta').textContent = `${records.length.toLocaleString()} entries · ${rooms.length} rooms · ${teachers.length} teachers · ${conflicts} conflicts · ${imported ? 'Imported timetable' : 'Fall 2026 bundle'} · Asia/Karachi`;
}
function download(name, body, mime) {
  const blob = new Blob([body], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportCSV() {
  const headers = ['building', 'floor', 'room', 'day', 'start', 'end', 'subject', 'teacher', 'section', 'sources'];
  const cell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const lines = [headers.map(cell).join(',')];
  for (const record of records) lines.push(headers.map(key => cell(key === 'sources' ? record.sources.join('; ') : record[key])).join(','));
  download('air-university-timetable.csv', lines.join('\r\n'), 'text/csv;charset=utf-8');
}
function addClass(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const record = cleanRecord({
    building: form.get('building'),
    floor: Number(form.get('floor')),
    room: String(form.get('room')).trim(),
    day: form.get('day'),
    start: form.get('start'),
    end: form.get('end'),
    subject: String(form.get('subject')).trim(),
    teacher: String(form.get('teacher')).trim(),
    section: String(form.get('section')).trim(),
    sources: ['Browser admin'],
    local: true
  });
  if (!validateRecord(record)) {
    $('adminMessage').textContent = 'Check the fields. The end time has to be later than the start.';
    return;
  }
  const ignore = editingFp;
  const clash = records.some(item => fingerprint(item) !== ignore && item.building === record.building && item.floor === record.floor && normalize(item.room) === normalize(record.room) && item.day === record.day && overlaps(item, record));
  if (clash && !confirm('This overlaps another class in the same room. Save it anyway?')) return;
  if (editingFp) {
    const index = overrides.findIndex(item => fingerprint(item) === editingFp);
    if (index >= 0) overrides.splice(index, 1);
    else suppressed.add(editingFp);
  }
  overrides.push(record);
  saveStorage();
  updateData();
  cancelEdit();
  renderAdmin();
  $('adminMessage').textContent = 'Saved in this browser.';
}
function importJSON(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  file.text().then(text => {
    const parsed = JSON.parse(text);
    const rows = Array.isArray(parsed) ? parsed : parsed.records;
    if (!Array.isArray(rows) || !rows.length || !rows.every(validateRecord)) throw new Error('The file needs timetable records with room, building, floor, day, times, subject, teacher, and section.');
    if (!confirm(`Replace the timetable in this browser with ${rows.length} records?`)) return;
    imported = rows.map(cleanRecord);
    overrides = [];
    suppressed = new Set();
    saveStorage();
    updateData();
    switchView('dashboard');
  }).catch(error => showError(`Import failed: ${error.message}`)).finally(() => { event.target.value = ''; });
}
function writeHash() {
  const params = new URLSearchParams();
  params.set('view', currentView);
  params.set('building', building);
  params.set('floor', String(floor));
  if (selected) params.set('room', selected);
  params.set('day', dayChoice);
  history.replaceState(null, '', `#${params.toString()}`);
}
function readHash() {
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  const nextBuilding = params.get('building');
  if (BUILDINGS.includes(nextBuilding)) building = nextBuilding;
  const nextFloor = Number(params.get('floor'));
  if (Number.isInteger(nextFloor) && nextFloor >= 0) floor = nextFloor;
  const room = params.get('room');
  if (room && roomByKey.has(room)) selected = room;
  else if (room) {
    const found = rooms.find(item => normalize(item.room) === normalize(room) && item.building === building) || rooms.find(item => normalize(item.room) === normalize(room));
    if (found) {
      selected = found.key;
      building = found.building;
      floor = found.floor;
    }
  }
  const day = params.get('day');
  if (day === 'live' || DAYS.includes(day)) dayChoice = day;
  const view = params.get('view');
  if (['dashboard', 'finder', 'schedule', 'teachers', 'subjects', 'analytics', 'admin'].includes(view)) currentView = view;
}
function printTable(title, subtitle, rows) {
  $('printSheet').innerHTML = `<h1>${escapeHTML(title)}</h1><p>${escapeHTML(subtitle)}</p><table><thead><tr><th>Day</th><th>Time</th><th>Room</th><th>Subject</th><th>Teacher</th><th>Section</th></tr></thead><tbody>${rows.map(record => `<tr><td>${escapeHTML(record.day)}</td><td>${fmt(record.start)} – ${fmt(record.end)}</td><td>${escapeHTML(record.room)}</td><td>${escapeHTML(record.subject)}</td><td>${escapeHTML(record.teacher)}</td><td>${escapeHTML(record.section)}</td></tr>`).join('')}</tbody></table>`;
  window.print();
}
function switchView(view) {
  currentView = view;
  document.querySelectorAll('.view').forEach(section => section.classList.toggle('active', section.id === `view-${view}`));
  document.querySelectorAll('.nav-item').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  $('navigation').closest('.sidebar').classList.remove('open');
  if (view === 'dashboard') renderDashboard();
  if (view === 'finder') { renderFinder(); runFinder(); }
  if (view === 'schedule') renderSchedule();
  if (view === 'teachers') renderTeachers();
  if (view === 'subjects') renderSubjects();
  if (view === 'analytics') renderAnalytics();
  if (view === 'admin') renderAdmin();
  writeHash();
}
function renderClock() {
  const parts = pstParts();
  $('clock').textContent = `${parts.hour}:${parts.minute}:${parts.second}`;
  $('today').textContent = `${parts.weekday}, ${parts.day} ${parts.month}`;
  const marker = `${parts.weekday}|${parts.hour}:${parts.minute}`;
  if (marker !== lastMinute) {
    lastMinute = marker;
    if (dayChoice === 'live' && currentView === 'dashboard') renderDashboard();
    if (currentView === 'analytics') renderAnalytics();
  }
}
function refresh() {
  if (currentView === 'dashboard') renderDashboard();
  else if (currentView === 'schedule') renderSchedule();
  else if (currentView === 'teachers') renderTeachers();
  else if (currentView === 'subjects') renderSubjects();
  else if (currentView === 'analytics') renderAnalytics();
  else if (currentView === 'admin') renderAdmin();
  else if (currentView === 'finder') runFinder();
}
function init() {
  if (!sourceData.length) {
    showError('Timetable data did not load. Keep this file beside the data folder and reload.');
    $('footerMeta').textContent = 'Timetable unavailable';
    return;
  }
  readStorage();
  applyPrefs();
  updateData();
  const initial = rooms.find(room => room.building === 'AUSOM' && room.floor === 4) || rooms.find(room => room.building === 'AUSOM') || rooms[0];
  if (initial) {
    building = initial.building;
    floor = initial.floor;
    selected = initial.key;
  }
  readHash();
  document.querySelectorAll('.nav-item').forEach(button => button.addEventListener('click', () => switchView(button.dataset.view)));
  $('mobileMenu').addEventListener('click', () => $('navigation').closest('.sidebar').classList.toggle('open'));
  $('buildingSelect').addEventListener('change', event => {
    building = event.target.value;
    const floors = floorList(building);
    floor = building === 'AUSOM' && floors.includes(4) ? 4 : (floors[0] ?? 0);
    selected = '';
    renderDashboard();
  });
  $('daySelect').addEventListener('change', event => { dayChoice = event.target.value; renderDashboard(); });
  $('floorTabs').addEventListener('click', event => {
    const button = event.target.closest('[data-floor]');
    if (!button) return;
    floor = Number(button.dataset.floor);
    selected = '';
    renderDashboard();
  });
  document.querySelectorAll('[data-building]').forEach(button => button.addEventListener('click', () => {
    building = button.dataset.building;
    const floors = floorList(building);
    floor = building === 'AUSOM' && floors.includes(4) ? 4 : (floors[0] ?? 0);
    selected = '';
    switchView('dashboard');
  }));
  function pickRoom(event) {
    const button = event.target.closest('[data-key]');
    if (!button || !roomByKey.has(button.dataset.key)) return;
    if (button.dataset.day && currentView === 'finder') {
      goToRoom(button.dataset.key, button.dataset.day);
      return;
    }
    selected = button.dataset.key;
    const room = roomByKey.get(selected);
    if (room && (room.building !== building || room.floor !== floor)) {
      building = room.building;
      floor = room.floor;
    }
    remember(selected);
    if (currentView !== 'dashboard') switchView('dashboard');
    else renderDashboard();
  }
  $('floorplan').addEventListener('click', pickRoom);
  $('roomList').addEventListener('click', pickRoom);
  $('recentRow').addEventListener('click', pickRoom);
  $('freeResults').addEventListener('click', pickRoom);
  $('roomSearch').addEventListener('input', renderDashboard);
  $('favBtn').addEventListener('click', () => {
    if (!selected) return;
    favorites = favorites.includes(selected) ? favorites.filter(key => key !== selected) : [selected, ...favorites];
    saveStorage();
    renderFavorites();
    renderDetails();
  });
  $('favoriteList').addEventListener('click', event => {
    const button = event.target.closest('[data-pin]');
    if (button) goToRoom(button.dataset.pin);
  });
  $('openFullSchedule').addEventListener('click', () => { scheduleMode = 'week'; switchView('schedule'); });
  $('scheduleRoom').addEventListener('change', event => { selected = event.target.value; renderScheduleBody(); writeHash(); });
  $('scheduleDay').addEventListener('change', () => { dayChoice = $('scheduleDay').value; renderScheduleBody(); });
  $('modeDay').addEventListener('click', () => { scheduleMode = 'day'; renderSchedule(); });
  $('modeWeek').addEventListener('click', () => { scheduleMode = 'week'; renderSchedule(); });
  $('teacherSearch').addEventListener('input', renderTeachers);
  $('departmentFilter').addEventListener('change', renderTeachers);
  $('teacherCards').addEventListener('click', event => {
    const button = event.target.closest('[data-teacher]');
    if (button) openTeacher(button.dataset.teacher);
  });
  $('closeTeacher').addEventListener('click', () => { $('teacherDrawer').hidden = true; });
  $('teacherDrawer').addEventListener('click', event => { if (event.target === $('teacherDrawer')) $('teacherDrawer').hidden = true; });
  $('subjectSearch').addEventListener('input', renderSubjects);
  $('subjectCards').addEventListener('click', event => {
    const button = event.target.closest('[data-find]');
    if (!button) return;
    $('globalSearch').value = button.dataset.find;
    searchCampus(button.dataset.find);
    $('globalSearch').focus();
  });
  $('globalSearch').addEventListener('input', event => searchCampus(event.target.value));
  $('searchResults').addEventListener('click', event => {
    const button = event.target.closest('[data-index]');
    if (!button) return;
    const hit = $('searchResults')._hits?.[Number(button.dataset.index)];
    $('searchResults').hidden = true;
    if (hit) goToRoom(hit.key, hit.day || dayChoice);
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('.global-search')) $('searchResults').hidden = true;
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      $('teacherDrawer').hidden = true;
      $('searchResults').hidden = true;
      $('navigation').closest('.sidebar').classList.remove('open');
    }
    if (event.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'SELECT' && document.activeElement.tagName !== 'TEXTAREA') {
      event.preventDefault();
      $('globalSearch').focus();
    }
  });
  $('exportCsv').addEventListener('click', exportCSV);
  $('addClassForm').addEventListener('submit', addClass);
  $('cancelEdit').addEventListener('click', cancelEdit);
  $('sessionFilter').addEventListener('input', renderSessionTable);
  $('sessionTable').addEventListener('click', event => {
    const edit = event.target.closest('[data-edit]');
    const remove = event.target.closest('[data-delete]');
    if (edit) startEdit(edit.dataset.edit);
    if (remove && confirm('Hide this session in this browser?')) removeSession(remove.dataset.delete);
  });
  $('resetEdits').addEventListener('click', () => {
    if (!confirm('Remove browser edits, hidden rows, and any imported timetable?')) return;
    overrides = [];
    imported = null;
    suppressed = new Set();
    dismissed = new Set();
    saveStorage();
    updateData();
    cancelEdit();
    switchView('dashboard');
  });
  $('downloadJson').addEventListener('click', () => download('air-university-timetable.json', JSON.stringify(records, null, 2), 'application/json'));
  $('importJson').addEventListener('change', importJSON);
  $('finderForm').addEventListener('submit', runFinder);
  $('conflictList').addEventListener('click', event => {
    const open = event.target.closest('[data-open]');
    const drop = event.target.closest('[data-drop]');
    const dismiss = event.target.closest('[data-dismiss]');
    if (open) goToRoom(open.dataset.open, open.dataset.day);
    if (drop) {
      suppressed.add(drop.dataset.drop);
      saveStorage();
      updateData();
      renderAnalytics();
    }
    if (dismiss) {
      dismissed.add(dismiss.dataset.dismiss);
      saveStorage();
      renderAnalytics();
    }
  });
  $('showAllConflicts').addEventListener('click', () => { conflictLimit = 10000; renderAnalytics(); });
  $('shareRoom').addEventListener('click', async () => {
    writeHash();
    try {
      await navigator.clipboard.writeText(location.href);
      $('detailEta').textContent = 'Link copied.';
    } catch (error) {
      window.prompt('Copy this link', location.href);
    }
  });
  $('printRoom').addEventListener('click', () => {
    const room = roomByKey.get(selected);
    if (!room) return;
    const day = DAYS.includes(currentDay()) ? currentDay() : 'Monday';
    printTable(`${room.room} · ${day}`, `${buildingName(room.building)} · ${floorName(room.floor, room.building)}`, room.schedule.filter(session => session.day === day));
  });
  $('printFloor').addEventListener('click', () => {
    const day = DAYS.includes(currentDay()) ? currentDay() : 'Monday';
    const rows = records.filter(record => record.building === building && record.floor === floor && record.day === day).sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }) || toMinutes(a.start) - toMinutes(b.start));
    printTable(`${buildingName(building)} · ${floorName(floor, building)}`, day, rows);
  });
  $('themeToggle').addEventListener('click', () => {
    prefs.theme = prefs.theme === 'dark' ? 'light' : 'dark';
    saveStorage();
    applyPrefs();
  });
  $('densityToggle').addEventListener('click', () => {
    prefs.density = prefs.density === 'compact' ? 'comfortable' : 'compact';
    saveStorage();
    applyPrefs();
  });
  $('manageLink').addEventListener('click', () => switchView('admin'));
  switchView(currentView);
  renderClock();
  setInterval(renderClock, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) renderClock(); });
}
init();
})();
