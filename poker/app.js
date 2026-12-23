{
// Refuse to run inside someone else's page (click-jacking).
if (window.top !== window.self) { document.body.textContent = 'Hãy mở game trực tiếp trên trình duyệt.'; throw new Error('framed'); }
// Where the game server runs. On the Spy Studio site the page talks to the Cloudflare Worker.
const WORKER_URL = 'https://spy-poker.spy-poker.workers.dev';
const SERVER = /github\.io$/.test(location.hostname) || location.protocol === 'file:' ? WORKER_URL : location.origin;
const WS_BASE = SERVER.replace(/^http/, 'ws');
const TOKEN_KEY = 'spypoker_token';
const EMOTES = ['Chơi hay!', 'Ván đẹp', 'Nhanh lên nào', 'Hên quá!', 'Chào cả nhà', 'Tạm biệt'];
const NAME_RE = /^[\p{L}\p{N} ._-]{3,16}$/u;

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Math.floor(+n || 0).toLocaleString('vi-VN');
const RK = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SU = ['\u2660\uFE0E', '\u2665\uFE0E', '\u2666\uFE0E', '\u2663\uFE0E'];
const cardHTML = (c, cls = '', sty = '') => c == null ? `<div class="card back ${cls}" style="${sty}"></div>` :
  `<div class="card ${(c & 3) === 1 || (c & 3) === 2 ? 'r' : ''} ${cls}" style="${sty}" aria-label="${RK[c >> 2]} ${['bích', 'cơ', 'rô', 'chuồn'][c & 3]}"><span class="k">${RK[c >> 2]}</span><span class="s">${SU[c & 3]}</span></div>`;

let token = null, me = null, ws = null, tid = null, st = null, offset = 0, wantTable = false, retry = 0, pingT = null, lastTurnNo = '', raiseOpen = false, raiseVal = 0;
try { token = localStorage.getItem(TOKEN_KEY); } catch (e) {}

let tt; function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2800); }
function show(id) { document.querySelectorAll('.scr').forEach(s => s.classList.toggle('on', s.id === id)); }
function modal(html, bind) { $('#mBody').innerHTML = html; $('#modal').classList.add('on'); bind && bind(); const f = $('#mBody').querySelector('input,button'); f && f.focus(); }
function closeModal() { $('#modal').classList.remove('on'); }
$('#modal').addEventListener('click', e => { if ($('#modal').dataset.lock) return; if (e.target.id === 'modal' || e.target.closest('[data-x]')) closeModal(); });

let AC = null;
function beep(f = 660, d = .12) { try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); const o = AC.createOscillator(), g = AC.createGain(); o.frequency.value = f; g.gain.setValueAtTime(.06, AC.currentTime); g.gain.exponentialRampToValueAtTime(.0001, AC.currentTime + d); o.connect(g).connect(AC.destination); o.start(); o.stop(AC.currentTime + d); } catch (e) {} }

async function api(path, opt = {}) {
  const r = await fetch(SERVER + path, { method: opt.body ? 'POST' : (opt.method || 'GET'), headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: opt.body ? JSON.stringify(opt.body) : undefined });
  const j = await r.json().catch(() => ({ error: 'Máy chủ không phản hồi' }));
  if (j.error === 'auth') { logout(); throw new Error('Phiên đăng nhập không hợp lệ'); }
  return j;
}
function logout(tell) { if (tell && token) fetch(SERVER + '/api/logout', { method: 'POST', headers: { authorization: 'Bearer ' + token } }).catch(() => {}); const old = token; token = null; me = null;
  // Another tab may already hold a newer session: only remove our own.
  try { if (localStorage.getItem(TOKEN_KEY) === old) localStorage.removeItem(TOKEN_KEY); } catch (e) {} show('reg'); }

/* ---------- registration ---------- */
const NOTES = {
  signup: 'Chip là chip ảo, tặng miễn phí: không nạp tiền, không rút, không đổi ra tiền hay quà. Không cần email hay số điện thoại. Đừng dùng lại mật khẩu của email hoặc ngân hàng.',
  login: 'Đăng nhập được trên nhiều máy, chip và thứ hạng giữ nguyên.',
  guest: 'Vào chơi ngay, không cần mật khẩu. Sau này tạo tài khoản trong mục Tài khoản để không mất chip khi đổi máy.',
  reset: 'Nhập mã khôi phục bạn đã cất khi tạo tài khoản. Đổi xong, các máy khác sẽ bị đăng xuất và bạn nhận mã mới.' };
const GO = { signup: 'Tạo tài khoản', login: 'Đăng nhập', guest: 'Chơi nhanh', reset: 'Đặt mật khẩu mới' };
let mode = 'signup';
function setMode(m) {
  mode = m;
  document.querySelectorAll('#reg [data-in]').forEach(e => e.hidden = !e.dataset.in.split(' ').includes(m));
  document.querySelectorAll('#reg [data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  $('#pass').autocomplete = m === 'login' ? 'current-password' : 'new-password';
  $('#passL').textContent = m === 'reset' ? 'Mật khẩu mới (ít nhất 8 ký tự)' : m === 'signup' ? 'Mật khẩu (ít nhất 8 ký tự)' : 'Mật khẩu';
  $('#pass').value = $('#pass2').value = ''; $('#regErr').textContent = ''; $('#regGo').textContent = GO[m]; $('#regNote').textContent = NOTES[m];
}
document.querySelectorAll('#reg [data-mode]').forEach(b => b.onclick = () => setMode(b.dataset.mode));
$('#forgot').onclick = () => setMode('reset');
setMode('signup');
const USER_RE = /^[a-z0-9._]{4,20}$/;
const checkUser = u => USER_RE.test(u) ? '' : 'Tên đăng nhập 4–20 ký tự: chữ không dấu, số, dấu . và _';
const checkPass = (p, p2) => p.length < 8 ? 'Mật khẩu cần ít nhất 8 ký tự.' : p !== p2 ? 'Hai lần nhập mật khẩu không giống nhau.' : '';
function signedIn(j) { token = j.token; me = j.me; try { localStorage.setItem(TOKEN_KEY, token); } catch (e) {} }
function showRecovery(code) {
  modal(`<h2>Cất mã khôi phục</h2><p class="note">Quên mật khẩu thì chỉ mã này lấy lại được tài khoản. Hãy chụp màn hình hoặc chép ra giấy. Mã chỉ hiện một lần.</p><div class="code" style="font-size:22px;text-align:center">${esc(code)}</div><button class="btn" id="recCopy">Sao chép mã</button><button class="btn pri" data-ok>Tôi đã cất mã</button>`,
    () => { $('#recCopy').onclick = async () => { try { await navigator.clipboard.writeText(code); toast('Đã sao chép mã'); } catch (e) { toast('Hãy chép mã thủ công'); } }; $('#mBody [data-ok]').onclick = () => { $('#modal').dataset.lock = ''; closeModal(); }; });
  $('#modal').dataset.lock = '1'; // a stray tap outside must not lose the code
}
$('#regForm').onsubmit = async ev => {
  ev.preventDefault();
  const E = m => { $('#regErr').textContent = m; };
  const m = mode, name = $('#nick').value.normalize('NFC').trim().replace(/\s+/g, ' '), user = $('#user').value.trim().toLowerCase(), pass = $('#pass').value;
  E('');
  if ((m === 'signup' || m === 'guest') && !NAME_RE.test(name)) return E('Biệt danh 3–16 ký tự: chữ, số, khoảng trắng và . _ -');
  if (m !== 'guest' && checkUser(user)) return E(checkUser(user));
  if (m === 'login' && !pass) return E('Bạn chưa nhập mật khẩu.');
  if ((m === 'signup' || m === 'reset') && checkPass(pass, $('#pass2').value)) return E(checkPass(pass, $('#pass2').value));
  if ((m === 'signup' || m === 'guest') && !$('#age').checked) return E('Bạn cần xác nhận đủ 18 tuổi.');
  $('#regGo').disabled = true;
  try {
    const [path, body] = { signup: ['/api/signup', { name, user, pass, age: true }], login: ['/api/login', { user, pass }], reset: ['/api/reset', { user, pass, code: $('#recIn').value }], guest: ['/api/register', { name, age: true }] }[m];
    const j = await api(path, { body });
    if (j.error) return E(j.error);
    signedIn(j); $('#pass').value = $('#pass2').value = $('#recIn').value = '';
    enterLobby(); toast('Chào mật thám ' + me.name + '! Bạn có ' + fmt(me.chips) + ' chip.');
    if (j.recovery) showRecovery(j.recovery);
  } catch (e) { E('Không kết nối được máy chủ.'); }
  finally { $('#regGo').disabled = false; }
};
$('#codeGo').onclick = async () => {
  const c = $('#codeIn').value.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(c)) return $('#regErr').textContent = 'Mã đăng nhập gồm 64 ký tự 0–9, a–f.';
  token = c;
  try { const j = await api('/api/me'); me = j.me; try { localStorage.setItem(TOKEN_KEY, token); } catch (e) {} enterLobby(); }
  catch (e) { $('#regErr').textContent = 'Mã không đúng.'; }
};

/* ---------- lobby ---------- */
let tab = 'tables';
document.querySelectorAll('#lobby .tabs button').forEach(b => b.onclick = () => { tab = b.dataset.tab; document.querySelectorAll('#lobby .tabs button').forEach(x => x.classList.toggle('on', x === b)); renderLobby(); });
function paintMe() { if (!me) return; $('#wallet').textContent = fmt(me.chips); $('#hello').textContent = 'Chào ' + me.name + (me.inplay ? ' · ' + fmt(me.inplay) + ' chip đang trên bàn' : ''); const b = $('#bonus'); const ready = !(me.bonusIn > 0); b.disabled = !ready; b.textContent = ready ? 'Rương chip' : 'Rương ' + Math.ceil(me.bonusIn / 6e4) + ' phút'; }
async function refreshMe() { try { const j = await api('/api/me'); if (j.me) { me = j.me; paintMe(); } } catch (e) {} }
async function enterLobby() { show('lobby'); paintMe(); await refreshMe(); renderLobby(); }
$('#bonus').onclick = async () => {
  try { const j = await api('/api/bonus', { body: {} }); if (j.me) me = j.me; paintMe(); toast(j.error ? j.error : '+' + fmt(j.added) + ' chip vào ví!'); if (!j.error) beep(880, .2); } catch (e) { toast('Không kết nối được máy chủ'); }
};
async function renderLobby() {
  const box = $('#lobBody');
  if (tab === 'tables') {
    box.innerHTML = '<p class="note">Đang tải danh sách bàn…</p>';
    try {
      const j = await api('/api/lobby');
      if (tab !== 'tables') return;
      box.innerHTML = `<div class="tlist">${j.tables.map(t => `<div class="tcard"><div class="mini">${[...Array(6)].map((_, i) => `<i class="${i < t.players ? 'on' : ''}" style="left:${50 + 44 * Math.cos(i * 1.047 + .5) - 4}%;top:${50 + 50 * Math.sin(i * 1.047 + .5) - 9}%"></i>`).join('')}</div>
        <div><b>${esc(t.name)}</b><span>Mù ${fmt(t.sb)}/${fmt(t.bb)} · mua vào ${fmt(t.min)}–${fmt(t.max)}</span><span>${t.players}/${t.seats} người</span></div>
        <button class="btn grn" data-t="${esc(t.id)}">Vào</button></div>`).join('')}</div>
        <p class="note" style="margin-top:12px">Mỗi bàn 6 ghế. Vào bàn để xem, chọn ghế trống để ngồi. Mỗi lượt có 25 giây suy nghĩ; hết giờ hai lần bạn sẽ tạm nghỉ.</p>`;
      box.querySelectorAll('[data-t]').forEach(b => b.onclick = () => openTable(b.dataset.t));
    } catch (e) { box.innerHTML = '<p class="err">Không tải được danh sách bàn. Kiểm tra mạng rồi thử lại.</p>'; }
  } else if (tab === 'top') {
    box.innerHTML = '<p class="note">Đang tải bảng xếp hạng…</p>';
    try {
      const j = await api('/api/top');
      if (tab !== 'top') return;
      box.innerHTML = `<table><tbody>${j.top.map((r, i) => `<tr class="${me && r.name === me.name ? 'me' : ''}"><td class="r">${i + 1}</td><td>${esc(r.name)}</td><td class="n">${fmt(r.total)}</td></tr>`).join('') || '<tr><td>Chưa có ai.</td></tr>'}</tbody></table><p class="note" style="margin-top:10px">${fmt(j.players)} mật thám đã tham gia. Xếp theo tổng chip (ví + trên bàn).</p>`;
    } catch (e) { box.innerHTML = '<p class="err">Không tải được bảng xếp hạng.</p>'; }
  } else {
    box.innerHTML = `<div class="acct">
      ${me && me.user ? `<div class="panel"><b>Tài khoản: ${esc(me.user)}</b><p class="note">Dùng tên này và mật khẩu để vào chơi trên máy khác.</p><button class="btn" id="pwBtn">Đổi mật khẩu</button></div>`
      : `<div class="panel"><b>Bạn đang chơi nhanh</b><p class="note">Tạo tài khoản để không mất chip khi đổi máy. Chip và biệt danh giữ nguyên.</p><button class="btn pri" id="linkBtn">Tạo tài khoản</button></div>
      <div class="panel"><b>Mã đăng nhập</b><p class="note">Mã để vào lại khi chưa có tài khoản. Không đưa mã cho ai: có mã là dùng được chip của bạn.</p>
        <button class="btn" id="showCode">Hiện mã</button><div class="code" id="codeBox" hidden></div><button class="btn" id="copyCode" hidden>Sao chép mã</button></div>`}
      <div class="panel"><b>Bảng xếp hạng</b><p class="note">Bạn đang ${me && me.hidden ? 'ẩn' : 'hiện'} trên bảng xếp hạng.</p><button class="btn" id="hideBtn">${me && me.hidden ? 'Hiện tên tôi' : 'Ẩn tên tôi'}</button></div>
      <div class="panel"><b>Quyền riêng tư</b><p class="note">Máy chủ lưu: biệt danh, tên đăng nhập, số chip, thời gian nhận rương, và kết quả thắng thua từng ván trong 30 ngày để phát hiện gian lận. Mật khẩu, mã khôi phục và mã đăng nhập chỉ lưu ở dạng băm, không ai đọc lại được. Địa chỉ IP chỉ dùng dạng băm trong một ngày để chặn tạo tài khoản hàng loạt. Không thu thập email, số điện thoại, vị trí hay danh bạ. Chip ảo không có giá trị quy đổi.</p>
        <button class="btn red" id="delBtn">Xóa tài khoản của tôi</button></div>
      <button class="btn" id="outBtn">Đăng xuất khỏi máy này</button></div>`;
    if ($('#pwBtn')) $('#pwBtn').onclick = () => passForm(false);
    if ($('#linkBtn')) $('#linkBtn').onclick = () => passForm(true);
    if ($('#showCode')) $('#showCode').onclick = () => { $('#codeBox').textContent = token; $('#codeBox').hidden = false; $('#copyCode').hidden = false; };
    if ($('#copyCode')) $('#copyCode').onclick = async () => { try { await navigator.clipboard.writeText(token); toast('Đã sao chép mã'); } catch (e) { toast('Hãy chọn và sao chép mã thủ công'); } };
    $('#hideBtn').onclick = async () => { const j = await api('/api/hide', { body: { hidden: !(me && me.hidden) } }); if (j.me) me = j.me; renderLobby(); };
    let armed = false;
    $('#delBtn').onclick = async e => {
      if (!armed) { armed = true; e.target.textContent = 'Nhấn lần nữa để xóa vĩnh viễn'; return; }
      const j = await api('/api/delete', { body: {} });
      if (j.error) return toast(j.error);
      logout(); toast('Đã xóa tài khoản');
    };
    let sure = !!(me && me.user);
    $('#outBtn').onclick = e => {
      if (!sure) { sure = true; e.target.textContent = 'Chưa cất mã sẽ mất chip. Nhấn lần nữa'; return; }
      const acc = me && me.user; logout(true); setMode(acc ? 'login' : 'guest'); toast('Đã đăng xuất');
    };
  }
}

function passForm(link) {
  modal(`<h2>${link ? 'Tạo tài khoản' : 'Đổi mật khẩu'}</h2><form id="pf" novalidate>
    ${link ? '<label for="pfU"><b>Tên đăng nhập</b></label><input class="field" id="pfU" maxlength="20" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="Chữ không dấu, số, . và _">' : '<label for="pfO"><b>Mật khẩu hiện tại</b></label><input class="field" type="password" id="pfO" maxlength="100" autocomplete="current-password">'}
    <label for="pf1"><b>Mật khẩu${link ? '' : ' mới'} (ít nhất 8 ký tự)</b></label><input class="field" type="password" id="pf1" maxlength="100" autocomplete="new-password">
    <label for="pf2"><b>Nhập lại mật khẩu</b></label><input class="field" type="password" id="pf2" maxlength="100" autocomplete="new-password">
    <div class="err" id="pfE" role="alert"></div>
    <div class="row"><button type="button" class="btn" data-x>Hủy</button><button class="btn pri" id="pfGo">${link ? 'Tạo tài khoản' : 'Đổi mật khẩu'}</button></div></form>`, () => {
    $('#pf').onsubmit = async ev => {
      ev.preventDefault();
      const E = m => { if ($('#pfE')) $('#pfE').textContent = m; }, pass = $('#pf1').value, user = link ? $('#pfU').value.trim().toLowerCase() : '';
      const bad = (link && checkUser(user)) || checkPass(pass, $('#pf2').value);
      if (bad) return E(bad);
      $('#pfGo').disabled = true;
      try {
        const j = await api(link ? '/api/link' : '/api/passwd', { body: link ? { user, pass } : { old: $('#pfO').value, pass } });
        if (j.error) return E(j.error);
        signedIn(j); closeModal(); paintMe(); renderLobby();
        if (j.recovery) showRecovery(j.recovery); else toast('Đã đổi mật khẩu. Các máy khác đã bị đăng xuất.');
      } catch (e) { E('Không kết nối được máy chủ.'); }
      finally { if ($('#pfGo')) $('#pfGo').disabled = false; }
    };
  });
}

/* ---------- table connection ---------- */
function openTable(id) { tid = id; st = null; fx = null; clearTimeout(fxT); wantTable = true; retry = 0; show('tbl'); $('#tName').textContent = 'Đang vào bàn…'; $('#tInfo').textContent = ''; $('#seats').innerHTML = ''; $('#board').innerHTML = ''; $('#act').innerHTML = ''; connect(); }
function connect() {
  if (!wantTable) return;
  try { ws && ws.close(); } catch (e) {}
  const sock = new WebSocket(WS_BASE + '/ws/' + encodeURIComponent(tid));
  ws = sock;
  $('#conn').textContent = 'Đang kết nối…';
  sock.onopen = () => { retry = 0; $('#conn').textContent = ''; sock.send(JSON.stringify({ t: 'auth', token })); clearInterval(pingT); pingT = setInterval(() => sock.readyState === 1 && sock.send('{"t":"ping"}'), 25000); };
  sock.onmessage = ev => {
    let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.t === 'state') { offset = m.now - Date.now(); st = m; render(); }
    else if (m.t === 'err') { if (m.m === 'auth') { wantTable = false; clearInterval(pingT); logout(); setMode('login'); toast('Phiên đăng nhập đã kết thúc. Hãy đăng nhập lại.'); } else toast(m.m); }
    else if (m.t === 'emote') showEmote(m.seat, m.i);
  };
  sock.onclose = () => {
    if (ws !== sock || !wantTable) return;
    clearInterval(pingT);
    const d = Math.min(10000, 800 * 2 ** retry++);
    $('#conn').textContent = 'Mất kết nối, thử lại sau ' + Math.ceil(d / 1000) + ' giây…';
    setTimeout(connect, d);
  };
}
const send = o => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); else toast('Đang kết nối lại…'); };
$('#back').onclick = () => {
  if (st && st.me >= 0) send({ t: 'leave' });
  wantTable = false; clearInterval(pingT);
  setTimeout(() => { try { ws && ws.close(); } catch (e) {} }, 300);
  enterLobby(); setTimeout(refreshMe, 1500);
};
$('#emoBtn').onclick = () => {
  if (!st || st.me < 0) return toast('Ngồi vào bàn để gửi lời chào');
  modal(`<h2>Gửi lời chào</h2><div class="emotes">${EMOTES.map((e, i) => `<button class="btn" data-e="${i}">${esc(e)}</button>`).join('')}</div><button class="btn" data-x>Đóng</button>`,
    () => $('#mBody').querySelectorAll('[data-e]').forEach(b => b.onclick = () => { send({ t: 'emote', i: +b.dataset.e }); closeModal(); }));
};

/* ---------- table rendering ---------- */
const POS_TALL = [[50, 84], [15, 64], [15, 28], [50, 9], [85, 28], [85, 64]];
const POS_WIDE = [[50, 87], [15, 76], [15, 24], [50, 12], [85, 24], [85, 76]];
const hue = s => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.codePointAt(0)) % 360; return h; };
function slot(i) { return st.me >= 0 ? (i - st.me + 6) % 6 : i; }
function posOf(i) { const wide = $('#stage').classList.contains('wide'); return (wide ? POS_WIDE : POS_TALL)[slot(i)]; }
const roStage = new ResizeObserver(() => { const s = $('#stage'); s.classList.toggle('wide', s.clientWidth > s.clientHeight * 1.15); if (st) render(); });
roStage.observe($('#stage'));

/* ---------- deal, flip and compare effects ----------
   render() rebuilds the table on every message, so each card remembers when its move starts;
   a redraw in the middle passes a negative delay and the move carries on instead of restarting. */
const FLY = 380, FLIP = 500, calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
let fx = null, fxT = null;
function planFx(now) {
  const add = (key, o) => { if (!fx.at.has(key)) fx.at.set(key, fx.quiet || calm ? null : o); };
  const vec = i => { const S = $('#stage'), [x, y] = posOf(i); return `--fx:${Math.round((50 - x) / 100 * S.clientWidth)}px;--fy:${Math.round((44 - y) / 100 * S.clientHeight)}px`; };
  // Two rounds, clockwise from the seat after the dealer.
  const order = [...Array(6)].map((_, k) => (st.dealer + 1 + k) % 6).filter(i => st.seats[i] && st.seats[i].inHand);
  const dealt = order.length * 2 * 90 + FLY;
  order.forEach((i, n) => { for (const k of [0, 1]) {
    const fly = now + (k * order.length + n) * 90;
    if (i === st.me) add('s' + i + ':' + k, { fly, flip: now + dealt + k * 120, v: vec(i) });
    else add('b' + i + ':' + k, { fly, v: vec(i) });
  } });
  const R = st.result, fresh = st.board.map((_, k) => k).filter(k => !fx.at.has('t' + k));
  let t = now;
  const showing = R && !fx.res && R.reveal.length > 0;
  if (showing) { // opponents turn their cards over first
    R.reveal.filter(i => i !== st.me).forEach((i, n) => { for (const k of [0, 1]) add('s' + i + ':' + k, { flip: now + 200 + n * 300 + k * 100 }); t = now + 200 + n * 300 + 100 + FLIP; });
    if (fresh.length) t += 150;
  }
  let end = t;
  fresh.forEach((k, n) => { // flop together, then turn and river one by one
    if (n) t += k >= 3 ? 900 : 160;
    add('t' + k, { fly: t, flip: t + FLY - 80, v: '--fx:0px;--fy:-70px' }); end = t + FLY - 80 + FLIP;
  });
  if (R && !fx.res) {
    fx.res = true;
    if (showing && !calm && !fx.quiet) { fx.cmpAt = end + 100; fx.winAt = fx.cmpAt + 1100; }
  }
  fx.quiet = false;
  clearTimeout(fxT);
  const next = [fx.cmpAt, fx.winAt].filter(x => x > now);
  if (R && next.length) fxT = setTimeout(() => { if (st && st.result && wantTable) { if (Date.now() >= fx.winAt - 20 && st.result.winners.some(w => w.seat === st.me)) beep(990, .25); render(); } }, Math.min(...next) - now + 15);
}
function fxOf(key, now) { // [classes, style]
  const o = fx.at.get(key);
  if (!o) return ['', ''];
  let c = '', s = '';
  if (o.fly && now < o.fly + FLY) { c += ' fly'; s += `--d1:${o.fly - now}ms;${o.v};`; }
  if (o.flip && now < o.flip + FLIP) { c += ' flip'; s += `--d2:${o.flip - now}ms;`; }
  return [c, s];
}
function render() {
  if (!st) return;
  const hk = st.table.id + ':' + st.handNo;
  const now = Date.now(), joined = !fx || fx.table !== st.table.id;
  if (joined || fx.hk !== hk) fx = { hk, table: st.table.id, at: new Map(), cmpAt: 0, winAt: 0, res: false };
  if (joined) { fx.quiet = true; fx.res = !!st.result; } // walking in mid-hand: nothing replays
  planFx(now);
  const comparing = st.result && now < fx.winAt, handsOn = st.result && now >= fx.cmpAt;
  const T = st.table;
  $('#tName').textContent = T.name || 'Bàn';
  $('#tInfo').textContent = `Mù ${fmt(T.sb)}/${fmt(T.bb)} · ván #${st.handNo}`;
  const winners = new Set((st.result && !comparing ? st.result.winners : []).map(w => w.seat));
  const wonBy = Object.fromEntries((st.result && !comparing ? st.result.winners : []).map(w => [w.seat, w]));
  const held = Object.fromEntries((comparing ? st.result.winners : []).map(w => [w.seat, w.amount]));
  const R = st.result, best = R && R.best && !comparing ? new Set(R.winners.flatMap(w => R.best[w.seat] || [])) : null;
  const mark = c => best ? (best.has(c) ? 'win' : 'dim') : '';
  const card = (c, key, cls = '') => { const f = fxOf(key, now); return cardHTML(c, cls + f[0], f[1]); };
  let html = '';
  st.seats.forEach((s, i) => {
    const [x, y] = posOf(i);
    if (!s) {
      if (st.me < 0) html += `<button class="empty" style="left:${x}%;top:${y}%" data-sit="${i}" aria-label="Ngồi ghế ${i + 1}">Ngồi</button>`;
      return;
    }
    const mine = i === st.me, turn = i === st.toAct;
    const cls = ['seat', mine ? 'me' : '', turn ? 'turn' : '', s.folded ? 'fold' : '', (!s.conn || s.sitOut) ? 'off' : '', winners.has(i) ? 'winner' : ''].join(' ');
    const cards = s.cards ? s.cards.map((c, k) => card(c, 's' + i + ':' + k, mark(c))).join('') : (s.hasCards ? card(null, 'b' + i + ':0') + card(null, 'b' + i + ':1') : '');
    const w = wonBy[i];
    const tag = w ? `<span class="tag w">+${fmt(w.amount)}${w.hand ? ' · ' + esc(w.hand) : ''}</span>` : (handsOn && st.result.hands && st.result.hands[i] ? `<span class="tag">${esc(st.result.hands[i])}</span>` : (s.last ? `<span class="tag">${esc(s.last)}</span>` : ''));
    const status = !s.conn ? 'Mất kết nối' : s.sitOut ? 'Tạm nghỉ' : s.leaving ? 'Sắp rời' : '';
    const left = turn && st.deadline ? Math.max(0, (st.deadline - (Date.now() + offset)) / 25000) : 0;
    html += `<div class="${cls}" style="left:${x}%;top:${y}%" data-seat="${i}">
      <div class="hand ${s.cards ? 'open' : ''}">${cards}</div>
      <div class="plate">${tag}<span class="av" style="background:hsl(${hue(s.name)} 60% 62%)">${esc([...s.name][0].toUpperCase())}</span>
        <div class="nm">${esc(s.name)}</div><div class="st">${s.stack - (held[i] || 0) === 0 && s.allin ? 'All-in' : fmt(s.stack - (held[i] || 0))}</div>
        ${status ? `<div class="note" style="font-size:13px">${status}</div>` : ''}
        ${turn ? `<div class="timer"><i style="transform:scaleX(${left.toFixed(3)});transition:transform ${Math.round(left * 25)}s linear" data-run></i></div>` : ''}
      </div></div>`;
    if (s.bet > 0) { const bx = x + (50 - x) * .36, by = y + (44 - y) * .36; html += `<div class="bet" style="left:${bx}%;top:${by}%"><i></i>${fmt(s.bet)}</div>`; }
    if (i === st.dealer && st.street >= 0) { const dx = x + (50 - x) * .2 + (slot(i) === 0 ? 17 : x <= 50 ? 7 : -7), dy = y + (44 - y) * .2; html += `<div class="dbtn" style="left:${dx}%;top:${dy}%" aria-label="Nhà cái">D</div>`; }
  });
  $('#seats').innerHTML = html;
  requestAnimationFrame(() => document.querySelectorAll('[data-run]').forEach(e => e.style.transform = 'scaleX(0)'));
  document.querySelectorAll('[data-sit]').forEach(b => b.onclick = () => askSit(+b.dataset.sit));
  $('#board').innerHTML = st.board.map((c, k) => card(c, 't' + k, mark(c))).join('');
  const bets = st.seats.reduce((a, s) => a + (s ? s.bet : 0), 0);
  $('#pot').textContent = 'Pot ' + fmt(st.street >= 0 ? st.pot : 0);
  $('#pot').style.visibility = st.street >= 0 ? 'visible' : 'hidden';
  const seated = st.seats.filter(Boolean).length;
  let msg = '';
  $('#msg').classList.toggle('cmp', !!comparing);
  if (comparing) msg = handsOn ? 'So bài…' : 'Lật bài…';
  else if (st.result) msg = st.result.winners.map(w => `${st.seats[w.seat] ? st.seats[w.seat].name : 'Người chơi'} thắng ${fmt(w.amount)}${w.hand ? ' với ' + w.hand : ''}`).join(' · ');
  else if (st.street < 0) msg = seated < 2 ? 'Đang chờ thêm người chơi…' : (st.nextAt ? 'Ván mới sắp bắt đầu…' : 'Đang chờ người chơi sẵn sàng…');
  else if (st.toAct >= 0 && st.seats[st.toAct]) msg = st.toAct === st.me ? 'Tới lượt bạn' : 'Đợi ' + st.seats[st.toAct].name;
  $('#msg').textContent = msg;
  renderActions(bets);
}

function renderActions() {
  const box = $('#act');
  if (st.me < 0) { box.innerHTML = `<p class="note" style="text-align:center">Bạn đang xem bàn. Chọn ghế trống có chữ "Ngồi" để tham gia.</p>`; return; }
  const s = st.seats[st.me], my = st.my;
  const key = st.handNo + ':' + st.street + ':' + st.toAct;
  if (my && key !== lastTurnNo) { lastTurnNo = key; raiseOpen = false; raiseVal = 0; beep(720, .15); if (navigator.vibrate) navigator.vibrate(60); }
  if (my) {
    const callLbl = my.canCheck ? 'Xem bài' : (my.toCall >= s.stack ? 'All-in ' + fmt(my.toCall) : 'Theo ' + fmt(my.toCall));
    box.innerHTML = `<div class="raise" id="rz" ${raiseOpen ? '' : 'hidden'}>
        <div class="pre"><button class="btn" data-p="min">Tối thiểu</button><button class="btn" data-p="half">½ Pot</button><button class="btn" data-p="pot">Pot</button><button class="btn" data-p="all">All-in</button></div>
        <div class="amt"><button class="btn" id="rzDn" aria-label="Giảm">−</button><input type="range" id="rzR" min="${my.minTo}" max="${my.maxTo}" step="1" value="${my.minTo}" aria-label="Mức tố"><button class="btn" id="rzUp" aria-label="Tăng">+</button></div>
        <div class="row"><b id="rzV" style="font:700 22px Oswald,sans-serif;color:#ffe2a0;flex:1;align-self:center">${fmt(my.minTo)}</b><button class="btn pri" id="rzGo">${my.cur === 0 ? 'Cược' : 'Tố tới'}</button></div></div>
      <div class="row"><button class="btn red" id="aFold">Bỏ bài</button><button class="btn grn" id="aCall">${callLbl}</button>${my.canRaise ? `<button class="btn pri" id="aRaise">${my.cur === 0 ? 'Cược' : 'Tố'}</button>` : ''}</div>`;
    $('#aFold').onclick = () => { if (my.canCheck) { modal(`<h2>Bỏ bài?</h2><p class="note">Bạn có thể xem bài miễn phí. Vẫn muốn bỏ?</p><div class="row"><button class="btn" data-x>Thôi</button><button class="btn red" id="ff">Bỏ bài</button></div>`, () => $('#ff').onclick = () => { closeModal(); send({ t: 'act', a: 'fold' }); }); } else send({ t: 'act', a: 'fold' }); };
    $('#aCall').onclick = () => send({ t: 'act', a: my.canCheck ? 'check' : 'call' });
    if (my.canRaise) {
      const r = $('#rzR'), v = $('#rzV');
      const setV = x => { x = Math.max(my.minTo, Math.min(my.maxTo, Math.round(x))); r.value = x; raiseVal = x; v.textContent = x >= my.maxTo ? 'All-in ' + fmt(x) : fmt(x); };
      setV(raiseVal || my.minTo);
      // Snap to the small blind while dragging, but always let the far end mean all-in.
      r.oninput = () => { const x = +r.value, q = st.table.sb; setV(x >= my.maxTo ? x : Math.round(x / q) * q); };
      $('#rzDn').onclick = () => setV(raiseVal - st.table.bb);
      $('#rzUp').onclick = () => setV(raiseVal + st.table.bb);
      const potAfterCall = st.pot + my.toCall;
      $('#rz').querySelectorAll('[data-p]').forEach(b => b.onclick = () => setV({ min: my.minTo, half: my.cur + potAfterCall / 2, pot: my.cur + potAfterCall, all: my.maxTo }[b.dataset.p]));
      $('#aRaise').onclick = () => { const z = $('#rz'); z.hidden = !z.hidden; raiseOpen = !z.hidden; };
      $('#rzGo').onclick = () => { const x = raiseVal; send(x >= my.maxTo ? { t: 'act', a: 'allin' } : { t: 'act', a: 'raise', to: x }); };
    }
    return;
  }
  lastTurnNo = ''; // the next turn is a new one, even on the same street
  const inHandNow = st.street >= 0 && s.inHand && !s.folded;
  box.innerHTML = `<div class="wait">
     <span class="note">${s.stack === 0 && !s.inHand ? 'Hết chip trên bàn.' : inHandNow ? 'Đang trong ván.' : s.sitOut ? 'Bạn đang tạm nghỉ.' : 'Chờ ván tiếp theo.'}</span>
     <div class="row">${s.stack < st.table.max && !(st.street >= 0 && s.inHand) ? '<button class="btn pri" id="rebuy">Mua thêm</button>' : ''}
     <button class="btn" id="sitout">${s.sitOut ? 'Chơi tiếp' : 'Tạm nghỉ'}</button></div></div>`;
  const rb = $('#rebuy'); if (rb) rb.onclick = () => askRebuy();
  $('#sitout').onclick = () => send({ t: 'sitout', v: !s.sitOut });
}

async function askSit(i) {
  await refreshMe();
  const T = st.table, hi = Math.min(T.max, me ? me.chips : 0);
  if (hi < T.min) return modal(`<h2>Chưa đủ chip</h2><p class="note">Bàn này cần mua vào ít nhất ${fmt(T.min)} chip, ví bạn có ${fmt(me ? me.chips : 0)}. Nhận Rương chip ở sảnh hoặc chọn bàn mù nhỏ hơn.</p><button class="btn" data-x>Đóng</button>`);
  buyModal('Ngồi ghế ' + (i + 1), T.min, hi, Math.min(hi, Math.max(T.min, T.bb * 50)), amt => send({ t: 'sit', seat: i, amount: amt }));
}
async function askRebuy() {
  await refreshMe();
  const T = st.table, s = st.seats[st.me];
  const lo = Math.max(1, T.min - s.stack), hi = Math.min(T.max - s.stack, me ? me.chips : 0);
  if (hi < lo) return toast('Ví không đủ chip để mua thêm');
  buyModal('Mua thêm chip', lo, hi, hi, amt => send({ t: 'rebuy', amount: amt }));
}
function buyModal(title, lo, hi, def, done) {
  modal(`<h2>${esc(title)}</h2><p class="note">Ví: ${fmt(me ? me.chips : 0)} chip. Chip trên bàn sẽ về ví khi bạn rời bàn.</p>
    <div class="amt" style="display:flex;gap:8px;align-items:center"><input type="range" id="buyR" min="${lo}" max="${hi}" step="${Math.max(1, st.table.sb)}" value="${def}" aria-label="Số chip mua vào"><b id="buyV" style="font:700 22px Oswald,sans-serif;color:#ffe2a0;min-width:5em;text-align:right">${fmt(def)}</b></div>
    <div class="row"><button class="btn" data-x>Hủy</button><button class="btn pri" id="buyGo">Xác nhận</button></div>`, () => {
    $('#buyR').oninput = () => $('#buyV').textContent = fmt($('#buyR').value);
    $('#buyR').oninput(); // show the value the slider really holds
    $('#buyGo').onclick = () => { done(+$('#buyR').value); closeModal(); setTimeout(refreshMe, 800); };
  });
}
function showEmote(seat, i) {
  const el = document.querySelector(`[data-seat="${seat}"] .plate`);
  if (!el || !EMOTES[i]) return;
  const b = document.createElement('div'); b.className = 'bubble'; b.textContent = EMOTES[i]; el.appendChild(b);
  setTimeout(() => b.remove(), 3000);
}

/* ---------- boot ---------- */
if (token) enterLobby().catch(() => show('reg')); else show('reg');
}
