const API = "./app.php";

async function apiGet(path, params={}) {
  const url = new URL(API, window.location.href);
  url.searchParams.set("path", path);
  Object.entries(params).forEach(([k,v]) => url.searchParams.set(k, v));
  const r = await fetch(url);
  if(!r.ok) throw new Error("API GET failed");
  return r.json();
}
async function apiSend(path, method, body) {
  const url = new URL(API, window.location.href);
  url.searchParams.set("path", path);
  const r = await fetch(url, {
    method,
    headers: { "Content-Type":"application/json" },
    body: body ? JSON.stringify(body) : null
  });
  const j = await r.json().catch(()=> ({}));
  if(!r.ok) throw new Error(j.error || "API failed");
  return j;
}


// app.js
import { exportState, importStateFromFile } from "./storage.js";
import {
  ROOMS, SOURCES, dow,
  startOfDay, addDays, toISODate, sameDay,
  parseLocalDateTime, formatDateHuman, formatTimeHuman,
  minutesBetween, clamp, intersects, uid,
  monthDaysCount, sourceMeta, money
} from "./ui.js";

const CELL_W = 44;

/* ----------------------------- DOM helpers ----------------------------- */
const $ = (id) => document.getElementById(id);
const on = (el, evt, fn) => el && el.addEventListener(evt, fn);

/* ------------------------------- DOM refs ------------------------------ */
const gridEl = $("grid");
const rangeStartEl = $("rangeStart");
const rangeEndEl = $("rangeEnd");
const searchEl = $("search");

const monthPickEl = $("monthPick");
const rangeDaysEl = $("rangeDays");
const viewModeEl = $("viewMode");
const rangeControlsEl = $("rangeControls");
const rangeSepEl = $("rangeSep");

const clientFilterTop = $("clientFilterTop");
const activeClientPill = $("activeClientPill");

// Booking modal
const modalBack = $("modalBack");
const modalTitle = $("modalTitle");
const formError = $("formError");
const deleteBtn = $("deleteBtn");

const roomsMultiEl = $("roomsMulti");
const fSource = $("fSource");
const fStatus = $("fStatus");
const fStartDate = $("fStartDate");
const fStartTime = $("fStartTime");
const fEndDate = $("fEndDate");
const fEndTime = $("fEndTime");
const fNotes = $("fNotes");
const fName = $("fName");
const fPhone = $("fPhone");
const fDoc = $("fDoc");

const fDiscount = $("fDiscount");
const fManualTotal = $("fManualTotal");
const fPrepay = $("fPrepay");

const calcTotalEl = $("calcTotal");
const finalTotalEl = $("finalTotal");
const prepayViewEl = $("prepayView");
const balanceViewEl = $("balanceView");
const priceHintEl = $("priceHint");

// Prices modal
const pricesBtn = $("pricesBtn");
const pricesBack = $("pricesBack");
const pRoom = $("pRoom");
const pStart = $("pStart");
const pEnd = $("pEnd");
const pPrice = $("pPrice");
const addPriceBtn = $("addPrice");
const closePricesBtn = $("closePrices");
const priceListEl = $("priceList");

/* ------------------------------- State -------------------------------- */
let bookings = [];
let rates = [];

const toUiRoomId = (roomId) => {
  if (typeof roomId === "string" && roomId.startsWith("room-")) return roomId;
  return `room-${roomId}`;
};

const toApiRoomId = (roomId) => {
  if (typeof roomId === "number") return roomId;
  if (typeof roomId === "string" && roomId.startsWith("room-")) {
    return Number(roomId.replace("room-", ""));
  }
  return Number(roomId);
};

function mapBookingFromApi(b) {
  return {
    ...b,
    roomIds: (b.roomIds || []).map(toUiRoomId),
  };
}

function mapRateFromApi(r) {
  return {
    id: r.id,
    roomId: toUiRoomId(r.room_id),
    startDate: r.start_date,
    endDate: r.end_date,
    price: Number(r.price || 0),
  };
}

async function reloadFromApi() {
  const [roomsRes, bookingsRes, ratesRes] = await Promise.all([
    apiGet("rooms"),
    apiGet("bookings"),
    apiGet("rates"),
  ]);

  if (Array.isArray(roomsRes.rooms) && roomsRes.rooms.length) {
    ROOMS.splice(0, ROOMS.length, ...roomsRes.rooms.map((r) => ({
      id: toUiRoomId(r.id),
      name: r.name || `Номер ${r.id}`
    })));
    fillPriceRoomSelect();
  }

  bookings = Array.isArray(bookingsRes.bookings) ? bookingsRes.bookings.map(mapBookingFromApi) : [];
  rates = Array.isArray(ratesRes.rates) ? ratesRes.rates.map(mapRateFromApi) : [];
}

let anchorDate = startOfDay(new Date());
let viewMode = viewModeEl?.value || "period"; // period | month
let rangeDays = Number(rangeDaysEl?.value || 40);

let query = "";
let clientFilterKey = null; // normalized "name||phone"

let editingId = null;
let currentSelectedRoomIds = [];

/**
 * drag selection supports rectangle (rooms x days):
 * { startRoomIdx, endRoomIdx, startDayIdx, endDayIdx }
 */
let drag = null;

/* ------------------------- Init: selects/options ------------------------ */
function fillSourceSelect() {
  if (!fSource) return;
  fSource.innerHTML = "";
  for (const s of SOURCES) {
    const opt = document.createElement("option");
    opt.value = s.key;
    opt.textContent = s.label;
    fSource.appendChild(opt);
  }
}

function fillPriceRoomSelect() {
  if (!pRoom) return;
  pRoom.innerHTML = "";
  for (const r of ROOMS) {
    const opt = document.createElement("option");
    opt.value = r.id;
    opt.textContent = r.name;
    pRoom.appendChild(opt);
  }
}

fillSourceSelect();
fillPriceRoomSelect();

/* ------------------------------- Storage ------------------------------- */
function save() {
  // Data is persisted to MySQL through API requests.
}

/* ---------------------------- View / Days ------------------------------ */
function getVisibleDays() {
  const start = startOfDay(anchorDate);
  const daysCount = (viewMode === "month") ? monthDaysCount(start) : rangeDays;
  return Array.from({ length: daysCount }, (_, i) => addDays(start, i));
}

function setGridWidth(daysCount) {
  if (!gridEl) return;
  gridEl.style.width = `calc(var(--leftW) + (${daysCount} * var(--cellW)))`;
}

/* --------------------------- Client dropdown --------------------------- */
function normalizeClientKey(name, phone) {
  return `${(name || "").trim()}||${(phone || "").trim()}`.toLowerCase();
}

function buildClientsIndex() {
  const map = new Map(); // key -> {name, phone, count, last}
  for (const b of bookings) {
    const name = (b.client?.fullName || "").trim();
    const phone = (b.client?.phone || "").trim();
    if (!name && !phone) continue;

    const key = normalizeClientKey(name, phone);
    const item = map.get(key) || { name, phone, count: 0, last: 0 };
    item.count += 1;

    const t = new Date(b.startISO).getTime();
    if (t > item.last) item.last = t;

    map.set(key, item);
  }

  return Array.from(map.entries())
    .map(([key, v]) => ({ key, ...v }))
    .sort((a, b) => b.last - a.last);
}

function renderClientDropdown() {
  if (!clientFilterTop) return;

  const list = buildClientsIndex();
  const current = clientFilterKey || "";

  clientFilterTop.innerHTML = "";
  const optAll = document.createElement("option");
  optAll.value = "";
  optAll.textContent = "Клиент: все";
  clientFilterTop.appendChild(optAll);

  for (const c of list) {
    const opt = document.createElement("option");
    opt.value = c.key;
    opt.textContent = `${c.name || "Без имени"} ${c.phone || ""}`.trim() + ` (${c.count})`;
    if (opt.value === current) opt.selected = true;
    clientFilterTop.appendChild(opt);
  }

  updateClientPill();
}

function updateClientPill() {
  if (!activeClientPill) return;

  if (!clientFilterKey) {
    activeClientPill.style.display = "none";
    activeClientPill.textContent = "";
    return;
  }

  const list = buildClientsIndex();
  const c = list.find(x => x.key === clientFilterKey);

  activeClientPill.style.display = "inline-flex";
  activeClientPill.textContent = `Фильтр: ${(c?.name || "").trim()} ${(c?.phone || "").trim()}`.trim();
}

/* ------------------------------ Filtering ------------------------------ */
function applyFilters(list) {
  const q = query.trim().toLowerCase();

  return list.filter(b => {
    if (clientFilterKey) {
      const key = normalizeClientKey(b.client?.fullName, b.client?.phone);
      if (key !== clientFilterKey) return false;
    }

    if (!q) return true;

    const roomsText = (b.roomIds || [])
      .map(id => ROOMS.find(r => r.id === id)?.name || id)
      .join(" ")
      .toLowerCase();

    const name = (b.client?.fullName || "").toLowerCase();
    const phone = (b.client?.phone || "").toLowerCase();
    const notes = (b.notes || "").toLowerCase();
    const src = (b.source || "").toLowerCase();

    return (
      roomsText.includes(q) ||
      name.includes(q) ||
      phone.includes(q) ||
      notes.includes(q) ||
      src.includes(q)
    );
  });
}

function bookingsByRoom(list) {
  const map = new Map();
  ROOMS.forEach(r => map.set(r.id, []));
  for (const b of list) {
    for (const roomId of (b.roomIds || [])) {
      if (!map.has(roomId)) map.set(roomId, []);
      map.get(roomId).push(b);
    }
  }
  map.forEach(arr => arr.sort((a, b) => new Date(a.startISO) - new Date(b.startISO)));
  return map;
}

/* ------------------------------- Pricing ------------------------------- */
/**
 * Rate period:
 * { id, roomId, startDate:"YYYY-MM-DD", endDate:"YYYY-MM-DD", price:number }
 */
function getNightlyPrice(roomId, dateISO) {
  let found = null;
  for (const r of rates) {
    if (r.roomId !== roomId) continue;
    if (r.startDate <= dateISO && dateISO < r.endDate) found = r; // last wins
  }
  return found ? Number(found.price || 0) : 0;
}

function calcBookingTotalForRooms(roomIds, startISO, endISO) {
  const start = new Date(startISO);
  const end = new Date(endISO);

  const sDay = startOfDay(start);
  const eDay = startOfDay(end);
  const nights = Math.max(0, Math.round((eDay - sDay) / 86400000));

  let total = 0;
  const missing = [];

  for (let i = 0; i < nights; i++) {
    const d = addDays(sDay, i);
    const iso = toISODate(d);
    for (const roomId of roomIds) {
      const p = getNightlyPrice(roomId, iso);
      total += p;
      if (p === 0) missing.push({ roomId, iso });
    }
  }

  return { total, nights, missing };
}

/* ------------------------------- Modals -------------------------------- */
function showError(msg) {
  if (!formError) return;
  formError.style.display = msg ? "block" : "none";
  formError.textContent = msg || "";
}

function openModal() {
  if (!modalBack) return;
  modalBack.style.display = "flex";
  showError("");
}

function closeModal() {
  if (!modalBack) return;
  modalBack.style.display = "none";
  showError("");
}

/* ----------------------- Rooms multi-select UI ------------------------- */
function renderRoomsMulti(selectedIds) {
  if (!roomsMultiEl) return;
  roomsMultiEl.innerHTML = "";

  ROOMS.forEach(r => {
    const chip = document.createElement("label");
    chip.className = "roomChip" + (selectedIds.includes(r.id) ? " sel" : "");
    chip.innerHTML = `<input type="checkbox" ${selectedIds.includes(r.id) ? "checked" : ""}/> <span>${r.name}</span>`;

    chip.addEventListener("click", (e) => {
      e.preventDefault();
      const idx = selectedIds.indexOf(r.id);
      if (idx >= 0) selectedIds.splice(idx, 1);
      else selectedIds.push(r.id);

      renderRoomsMulti(selectedIds);
      recalcTotalsLive();
    });

    roomsMultiEl.appendChild(chip);
  });
}

function setDefaults(roomIdOrIds, startDateISO, endDateISO) {
  currentSelectedRoomIds = Array.isArray(roomIdOrIds)
    ? [...roomIdOrIds]
    : [roomIdOrIds || ROOMS[0].id];

  renderRoomsMulti(currentSelectedRoomIds);

  if (fSource) fSource.value = "site";
  if (fStatus) fStatus.value = "confirmed";

  if (fStartDate) fStartDate.value = startDateISO || toISODate(new Date());
  if (fStartTime) fStartTime.value = "14:00";
  if (fEndDate) fEndDate.value = endDateISO || toISODate(addDays(new Date(), 1));
  if (fEndTime) fEndTime.value = "12:00";

  if (fName) fName.value = "";
  if (fPhone) fPhone.value = "";
  if (fDoc) fDoc.value = "";
  if (fNotes) fNotes.value = "";

  if (fDiscount) fDiscount.value = "0";
  if (fManualTotal) fManualTotal.value = "";
  if (fPrepay) fPrepay.value = "";

  recalcTotalsLive();
}

function openCreate(roomIds, dayIdxFrom, dayIdxTo) {
  const days = getVisibleDays();
  const d1 = Math.min(dayIdxFrom, dayIdxTo);
  const d2 = Math.max(dayIdxFrom, dayIdxTo);
  const s = days[d1];
  const e = addDays(days[d2], 1);

  editingId = null;
  if (modalTitle) modalTitle.textContent = "Новая бронь";
  if (deleteBtn) deleteBtn.style.display = "none";

  setDefaults(roomIds, toISODate(s), toISODate(e));
  openModal();
}

function openEdit(id) {
  const b = bookings.find(x => x.id === id);
  if (!b) return;

  editingId = id;
  if (modalTitle) modalTitle.textContent = "Редактировать бронь";
  if (deleteBtn) deleteBtn.style.display = "inline-flex";

  currentSelectedRoomIds = [...(b.roomIds || [])];
  if (!currentSelectedRoomIds.length) currentSelectedRoomIds = [ROOMS[0].id];
  renderRoomsMulti(currentSelectedRoomIds);

  if (fSource) fSource.value = b.source || "site";
  if (fStatus) fStatus.value = b.status || "confirmed";

  const s = new Date(b.startISO);
  const e = new Date(b.endISO);

  if (fStartDate) fStartDate.value = toISODate(s);
  if (fStartTime) fStartTime.value = `${String(s.getHours()).padStart(2, "0")}:${String(s.getMinutes()).padStart(2, "0")}`;
  if (fEndDate) fEndDate.value = toISODate(e);
  if (fEndTime) fEndTime.value = `${String(e.getHours()).padStart(2, "0")}:${String(e.getMinutes()).padStart(2, "0")}`;

  if (fName) fName.value = b.client?.fullName || "";
  if (fPhone) fPhone.value = b.client?.phone || "";
  if (fDoc) fDoc.value = b.client?.documentId || "";
  if (fNotes) fNotes.value = b.notes || "";

  if (fDiscount) fDiscount.value = String(b.discountPct ?? 0);
  if (fManualTotal) fManualTotal.value = (b.manualTotal != null ? String(b.manualTotal) : "");
  if (fPrepay) fPrepay.value = (b.prepayment != null ? String(b.prepayment) : "");

  recalcTotalsLive();
  openModal();
}

function validateAndBuild() {
  if (!currentSelectedRoomIds.length) return { ok: false, msg: "Выберите хотя бы один номер" };
  if (!fName?.value.trim()) return { ok: false, msg: "Укажите имя клиента" };
  if (!fPhone?.value.trim()) return { ok: false, msg: "Укажите телефон клиента" };

  const start = parseLocalDateTime(fStartDate.value, fStartTime.value);
  const end = parseLocalDateTime(fEndDate.value, fEndTime.value);
  if (isNaN(start.getTime())) return { ok: false, msg: "Некорректная дата/время заезда" };
  if (isNaN(end.getTime())) return { ok: false, msg: "Некорректная дата/время выезда" };
  if (end <= start) return { ok: false, msg: "Выезд должен быть позже заезда" };

  // conflicts per selected room
  const relevant = bookings.filter(b => b.status !== "cancelled" && b.id !== editingId);
  for (const roomId of currentSelectedRoomIds) {
    for (const b of relevant) {
      if (!(b.roomIds || []).includes(roomId)) continue;
      const bs = new Date(b.startISO);
      const be = new Date(b.endISO);
      if (intersects(start, end, bs, be)) {
        const roomName = ROOMS.find(r => r.id === roomId)?.name || roomId;
        return { ok: false, msg: `Конфликт по ${roomName}: ${b.client?.fullName || ""}` };
      }
    }
  }

  const discountPct = Math.max(0, Math.min(100, Number(fDiscount?.value || 0)));
  const manualRaw = (fManualTotal?.value || "").trim();
  const manualTotal = manualRaw === "" ? null : Number(manualRaw);
  const prepay = Number(fPrepay?.value || 0);

  const calc = calcBookingTotalForRooms(currentSelectedRoomIds, start.toISOString(), end.toISOString());
  const discounted = calc.total * (1 - discountPct / 100);
  const finalTotal = (manualTotal != null && isFinite(manualTotal)) ? manualTotal : discounted;

  const created = editingId
    ? (bookings.find(b => b.id === editingId)?.createdAtISO || new Date().toISOString())
    : new Date().toISOString();

  return {
    ok: true,
    booking: {
      id: editingId || uid(),
      roomIds: [...currentSelectedRoomIds],
      source: fSource?.value || "site",
      status: fStatus?.value || "confirmed",
      startISO: start.toISOString(),
      endISO: end.toISOString(),
      client: {
        fullName: fName.value.trim(),
        phone: fPhone.value.trim(),
        documentId: fDoc?.value.trim() ? fDoc.value.trim() : undefined,
      },
      notes: fNotes?.value.trim() ? fNotes.value.trim() : undefined,

      discountPct,
      manualTotal: (manualTotal != null && isFinite(manualTotal)) ? manualTotal : null,
      prepayment: isFinite(prepay) ? prepay : 0,

      computedTotal: calc.total,
      finalTotal,

      createdAtISO: created,
    }
  };
}

async function upsertBooking(b) {
  const payload = {
    ...b,
    roomIds: (b.roomIds || []).map(toApiRoomId),
  };

  if (editingId) await apiSend(`bookings/${editingId}`, "PUT", payload);
  else await apiSend("bookings", "POST", payload);

  await reloadFromApi();
}

/* ------------------------- Live totals recalculation ------------------- */
function recalcTotalsLive() {
  try {
    const start = parseLocalDateTime(fStartDate.value, fStartTime.value);
    const end = parseLocalDateTime(fEndDate.value, fEndTime.value);

    if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start) {
      if (calcTotalEl) calcTotalEl.textContent = "0";
      if (finalTotalEl) finalTotalEl.textContent = "0";
      if (prepayViewEl) prepayViewEl.textContent = money(fPrepay?.value);
      if (balanceViewEl) balanceViewEl.textContent = "0";
      if (priceHintEl) priceHintEl.textContent = "";
      return;
    }

    const calc = calcBookingTotalForRooms(currentSelectedRoomIds, start.toISOString(), end.toISOString());
    const discountPct = Math.max(0, Math.min(100, Number(fDiscount?.value || 0)));
    const discounted = calc.total * (1 - discountPct / 100);

    const manual = (fManualTotal?.value || "").trim() === "" ? null : Number(fManualTotal.value);
    const final = (manual != null && isFinite(manual)) ? manual : discounted;

    const prepay = Number(fPrepay?.value || 0);
    const balance = final - (isFinite(prepay) ? prepay : 0);

    if (calcTotalEl) calcTotalEl.textContent = money(calc.total);
    if (finalTotalEl) finalTotalEl.textContent = money(final);
    if (prepayViewEl) prepayViewEl.textContent = money(prepay);
    if (balanceViewEl) balanceViewEl.textContent = money(balance);

    if (priceHintEl) {
      if (calc.missing.length) {
        const sample = calc.missing
          .slice(0, 3)
          .map(x => `${ROOMS.find(r => r.id === x.roomId)?.name || x.roomId} ${x.iso}`)
          .join(", ");
        priceHintEl.textContent = `Есть дни без цены (считаются 0). Пример: ${sample}${calc.missing.length > 3 ? "…" : ""}`;
      } else {
        priceHintEl.textContent = `Ночей: ${calc.nights} · Номеров: ${currentSelectedRoomIds.length}`;
      }
    }
  } catch {
    // ignore
  }
}

/* ------------------------------ Prices modal --------------------------- */
function openPrices() {
  if (!pricesBack) return;
  pricesBack.style.display = "flex";

  const today = startOfDay(new Date());
  if (pStart) pStart.value = toISODate(today);
  if (pEnd) pEnd.value = toISODate(addDays(today, 7));
  if (pPrice) pPrice.value = "";

  renderPricesList();
}

function closePrices() {
  if (!pricesBack) return;
  pricesBack.style.display = "none";
}

function renderPricesList() {
  if (!priceListEl || !pRoom) return;

  const roomId = pRoom.value || ROOMS[0].id;
  const list = rates
    .filter(r => r.roomId === roomId)
    .sort((a, b) => (a.startDate || "").localeCompare(b.startDate || ""));

  priceListEl.innerHTML = "";

  if (!list.length) {
    priceListEl.innerHTML = `<div class="small">Периодов пока нет.</div>`;
    return;
  }

  for (const r of list) {
    const el = document.createElement("div");
    el.className = "priceItem";
    el.innerHTML = `
      <div>
        <div><b>${money(r.price)}</b> за ночь</div>
        <div class="meta">${r.startDate} → ${r.endDate}</div>
      </div>
      <button class="btn danger">Удалить</button>
    `;

    const btn = el.querySelector("button");
    btn.addEventListener("click", () => {
      if (!confirm("Удалить период цены?")) return;
      apiSend(`rates/${r.id}`, "DELETE")
        .then(reloadFromApi)
        .then(() => {
          renderPricesList();
          recalcTotalsLive();
          render(); // чтобы цены в ячейках обновились
        })
        .catch(() => alert("Не удалось удалить период цены"));
    });

    priceListEl.appendChild(el);
  }
}

/* ---------------------------- Rendering grid --------------------------- */
function bookingToSpan(b, gridStart, daysCount) {
  const s = new Date(b.startISO);
  const e = new Date(b.endISO);

  const rangeStart = new Date(gridStart);
  const rangeEnd = addDays(gridStart, daysCount);
  if (!(s < rangeEnd && e > rangeStart)) return null;

  const startDayIndex = Math.floor(minutesBetween(rangeStart, s) / (60 * 24));
  const endDayIndex = Math.ceil(minutesBetween(rangeStart, e) / (60 * 24));

  const left = clamp(startDayIndex, 0, daysCount) * CELL_W;
  const right = clamp(endDayIndex, 0, daysCount) * CELL_W;

  return { left, width: Math.max(14, right - left), start: s, end: e };
}

function isCellSelected(roomIdx, dayIdx) {
  if (!drag) return false;
  const r1 = Math.min(drag.startRoomIdx, drag.endRoomIdx);
  const r2 = Math.max(drag.startRoomIdx, drag.endRoomIdx);
  const d1 = Math.min(drag.startDayIdx, drag.endDayIdx);
  const d2 = Math.max(drag.startDayIdx, drag.endDayIdx);
  return roomIdx >= r1 && roomIdx <= r2 && dayIdx >= d1 && dayIdx <= d2;
}

function render() {
  if (!gridEl) return;

  const days = getVisibleDays();
  const daysCount = days.length;
  setGridWidth(daysCount);

  if (rangeStartEl) rangeStartEl.textContent = formatDateHuman(days[0]);
  if (rangeEndEl) rangeEndEl.textContent = formatDateHuman(days[days.length - 1]);

  // sync month picker
  if (monthPickEl) {
    const m = `${days[0].getFullYear()}-${String(days[0].getMonth() + 1).padStart(2, "0")}`;
    monthPickEl.value = m;
  }

  // show/hide range controls for month view
  const isMonth = viewMode === "month";
  if (rangeControlsEl) rangeControlsEl.style.display = isMonth ? "none" : "inline-flex";
  if (rangeSepEl) rangeSepEl.style.display = isMonth ? "none" : "block";

  const filtered = applyFilters(bookings);
  const map = bookingsByRoom(filtered);

  // Header
  const header = document.createElement("div");
  header.className = "gridHeader";

  const leftHead = document.createElement("div");
  leftHead.className = "leftHead";
  leftHead.innerHTML = `<div class="t1">Номер</div><div class="t2">Календарь</div>`;
  header.appendChild(leftHead);

  const daysHead = document.createElement("div");
  daysHead.className = "daysHead";
  daysHead.style.width = `${daysCount * CELL_W}px`;

  days.forEach(d => {
    const el = document.createElement("div");
    el.className = "dayH";
    if ([0, 6].includes(d.getDay())) el.classList.add("weekend");
    if (sameDay(d, new Date())) el.classList.add("today");
    el.innerHTML = `<div class="dow">${dow[d.getDay()]}</div><div style="font-weight:800; font-size:13px;">${d.getDate()}</div>`;
    daysHead.appendChild(el);
  });

  header.appendChild(daysHead);

  // Body
  const body = document.createElement("div");

  ROOMS.forEach((room, roomIdx) => {
    const row = document.createElement("div");
    row.className = "roomRow";

    const left = document.createElement("div");
    left.className = "roomLeft";
    left.innerHTML = `
      <div>
        <div class="roomName">${room.name}</div>
        <div class="roomId">${room.id}</div>
      </div>
      <button class="btn" title="Добавить бронь">＋</button>
    `;

    left.querySelector("button").addEventListener("click", () => {
      openCreate([room.id], 0, 0);
    });

    const cells = document.createElement("div");
    cells.className = "cells";
    cells.style.width = `${daysCount * CELL_W}px`;

    days.forEach((d, di) => {
      const c = document.createElement("div");
      c.className = "cell";

      if ([0, 6].includes(d.getDay())) c.classList.add("weekend");
      if (sameDay(d, new Date())) c.classList.add("today");
      if (isCellSelected(roomIdx, di)) c.classList.add("sel");

      c.title = "Выделить: " + formatDateHuman(d);

      // show price in cell (if >0)
      const iso = toISODate(d);
      const price = getNightlyPrice(room.id, iso);
      if (price > 0) {
        const p = document.createElement("div");
        p.className = "cellPrice";
        p.textContent = money(price);
        c.appendChild(p);
      }

      c.addEventListener("mousedown", () => {
        drag = { startRoomIdx: roomIdx, endRoomIdx: roomIdx, startDayIdx: di, endDayIdx: di };
        render();
      });

      c.addEventListener("mouseenter", () => {
        if (!drag) return;
        drag.endRoomIdx = roomIdx;
        drag.endDayIdx = di;
        render();
      });

      cells.appendChild(c);
    });

    const bars = document.createElement("div");
    bars.className = "bars";

    (map.get(room.id) || []).forEach(b => {
      const span = bookingToSpan(b, days[0], daysCount);
      if (!span) return;

      const src = sourceMeta(b.source || "site");
      const bar = document.createElement("div");

      bar.className = "bar" + (b.status === "cancelled" ? " cancelled" : "");
      bar.style.left = (span.left + 2) + "px";
      bar.style.width = Math.max(14, span.width - 4) + "px";
      bar.style.setProperty("--bar-bg", src.bg);
      bar.style.setProperty("--bar-fg", src.fg);
      bar.style.setProperty("--bar-border", src.border);

      const name = document.createElement("div");
      name.className = "name";
      name.textContent = b.client?.fullName || "Без имени";

      const time = document.createElement("div");
      time.className = "time";
      time.textContent = `${formatTimeHuman(span.start)}–${formatTimeHuman(span.end)}`;

      bar.appendChild(name);
      bar.appendChild(time);

      const final = Number(b.finalTotal || 0);
      const pre = Number(b.prepayment || 0);
      const bal = final - pre;

      bar.title =
        `${src.label}\n` +
        `${b.client?.fullName || ""} (${b.client?.phone || ""})\n` +
        `${formatDateHuman(span.start)} ${formatTimeHuman(span.start)} → ${formatDateHuman(span.end)} ${formatTimeHuman(span.end)}\n` +
        `Номера: ${(b.roomIds || []).map(id => ROOMS.find(r => r.id === id)?.name || id).join(", ")}\n` +
        `Итого: ${money(final)} · Предоплата: ${money(pre)} · Остаток: ${money(bal)}`;

      bar.addEventListener("click", () => openEdit(b.id));
      bars.appendChild(bar);
    });

    cells.appendChild(bars);

    row.appendChild(left);
    row.appendChild(cells);
    body.appendChild(row);
  });

  gridEl.innerHTML = "";
  gridEl.appendChild(header);
  gridEl.appendChild(body);
}

/* ------------------------------ Event wiring --------------------------- */
// Finish selection rectangle -> create booking for multiple rooms
window.addEventListener("mouseup", () => {
  if (!drag) return;

  const r1 = Math.min(drag.startRoomIdx, drag.endRoomIdx);
  const r2 = Math.max(drag.startRoomIdx, drag.endRoomIdx);
  const d1 = Math.min(drag.startDayIdx, drag.endDayIdx);
  const d2 = Math.max(drag.startDayIdx, drag.endDayIdx);

  const selectedRoomIds = ROOMS.slice(r1, r2 + 1).map(r => r.id);

  drag = null;
  render();

  openCreate(selectedRoomIds, d1, d2);
});

// Top navigation
on($("prev"), "click", () => {
  if (viewMode === "month") {
    anchorDate = startOfDay(new Date(anchorDate.getFullYear(), anchorDate.getMonth() - 1, 1));
  } else {
    anchorDate = addDays(anchorDate, -7);
  }
  render();
});
on($("next"), "click", () => {
  if (viewMode === "month") {
    anchorDate = startOfDay(new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 1, 1));
  } else {
    anchorDate = addDays(anchorDate, +7);
  }
  render();
});
on($("today"), "click", () => {
  anchorDate = startOfDay(new Date());
  render();
});

// Search / client filter
on(searchEl, "input", (e) => {
  query = e.target.value || "";
  render();
});

on(clientFilterTop, "change", () => {
  clientFilterKey = clientFilterTop.value || null;
  updateClientPill();
  render();
});

// View controls
on(rangeDaysEl, "change", () => {
  rangeDays = Number(rangeDaysEl.value || 40);
  render();
});

on(viewModeEl, "change", () => {
  viewMode = viewModeEl.value || "period";
  if (viewMode === "month") {
    anchorDate = startOfDay(new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1));
  }
  render();
});

on(monthPickEl, "change", () => {
  const [y, m] = (monthPickEl.value || "").split("-").map(Number);
  if (!y || !m) return;
  anchorDate = startOfDay(new Date(y, m - 1, 1));
  render();
});

// New booking
on($("newBooking"), "click", () => {
  editingId = null;
  if (modalTitle) modalTitle.textContent = "Новая бронь";
  if (deleteBtn) deleteBtn.style.display = "none";
  setDefaults([ROOMS[0].id], toISODate(new Date()), toISODate(addDays(new Date(), 1)));
  openModal();
});

// Booking modal close/save/delete
on($("closeModal"), "click", closeModal);
on($("cancelBtn"), "click", closeModal);
on(modalBack, "click", (e) => { if (e.target === modalBack) closeModal(); });

on($("saveBtn"), "click", async () => {
  const res = validateAndBuild();
  if (!res.ok) { showError(res.msg); return; }

  try {
    showError("");
    await upsertBooking(res.booking);
    closeModal();
    render();
    renderClientDropdown();
  } catch (e) {
    showError(e?.message || "Не удалось сохранить бронь");
  }
});

on(deleteBtn, "click", async () => {
  if (!editingId) return;
  if (!confirm("Удалить бронь?")) return;

  try {
    await apiSend(`bookings/${editingId}`, "DELETE");
    await reloadFromApi();
    closeModal();
    render();
    renderClientDropdown();
  } catch (e) {
    showError(e?.message || "Не удалось удалить бронь");
  }
});

// Live totals recalculation (inputs)
[
  fStartDate, fStartTime, fEndDate, fEndTime,
  fDiscount, fManualTotal, fPrepay
].forEach(el => on(el, "input", recalcTotalsLive));

// Prices modal
on(pricesBtn, "click", openPrices);
on(closePricesBtn, "click", closePrices);
on(pricesBack, "click", (e) => { if (e.target === pricesBack) closePrices(); });
on(pRoom, "change", renderPricesList);

on(addPriceBtn, "click", () => {
  const roomId = pRoom?.value;
  const s = pStart?.value;
  const e = pEnd?.value;
  const price = Number(pPrice?.value || 0);

  if (!roomId || !s || !e || !(e > s)) {
    alert("Проверь: номер + даты (конец должен быть позже начала).");
    return;
  }
  if (!(price >= 0)) {
    alert("Цена должна быть >= 0");
    return;
  }

  apiSend("rates", "POST", {
    room_id: toApiRoomId(roomId),
    start_date: s,
    end_date: e,
    price,
  })
    .then(reloadFromApi)
    .then(() => {
      renderPricesList();
      recalcTotalsLive();
      render(); // чтобы цены появились в ячейках
    })
    .catch((e) => alert(e?.message || "Не удалось сохранить цену"));
});

// Export / Import / Clear
on($("exportBtn"), "click", () => exportState({ bookings, rates }));

const importFile = $("importFile");
on($("importBtn"), "click", () => importFile && importFile.click());
on(importFile, "change", async () => {
  const file = importFile.files && importFile.files[0];
  if (!file) return;
  try {
    await importStateFromFile(file);
    alert("Импорт JSON в режиме MySQL отключён. Используйте API для миграции данных.");
  } catch {
    // ignore
  }
  importFile.value = "";
});

on($("clearBtn"), "click", () => {
  alert("Массовая очистка через UI отключена в режиме MySQL.");
});

// Prices list initial render safety
function ensurePriceListInit() {
  if (!pRoom || !priceListEl) return;
  renderPricesList();
}

/* ------------------------------- Init --------------------------------- */
async function init() {
  try {
    await reloadFromApi();
  } catch (e) {
    console.error("API init failed", e);
    alert("Не удалось загрузить данные из MySQL API");
  }

  render();
  renderClientDropdown();
  ensurePriceListInit();
  updateClientPill();
  recalcTotalsLive();
}

init();
