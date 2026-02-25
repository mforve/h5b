export const ROOMS = Array.from({length: 11}, (_, i) => ({ id: "room-" + (i+1), name: "Номер " + (i+1) }));

export const SOURCES = [
  { key: "site",    label: "Сайт",    bg: "rgba(37,99,235,.14)", fg: "#1e3a8a", border: "rgba(37,99,235,.30)" },
  { key: "booking", label: "Booking", bg: "rgba(2,132,199,.16)", fg: "#0c4a6e", border: "rgba(2,132,199,.30)" },
  { key: "airbnb",  label: "Airbnb",  bg: "rgba(239,68,68,.14)", fg: "#7f1d1d", border: "rgba(239,68,68,.30)" },
  { key: "phone",   label: "Телефон", bg: "rgba(16,185,129,.16)", fg: "#065f46", border: "rgba(16,185,129,.30)" },
  { key: "other",   label: "Другое",  bg: "rgba(245,158,11,.16)", fg: "#7c2d12", border: "rgba(245,158,11,.30)" },
];

export const pad2 = (n)=> String(n).padStart(2,"0");
export const startOfDay = (d)=> { const x=new Date(d); x.setHours(0,0,0,0); return x; };
export const addDays = (d, days)=> { const x=new Date(d); x.setDate(x.getDate()+days); return x; };
export const toISODate = (d)=> `${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`;
export const sameDay = (a,b)=> a.getFullYear()===b.getFullYear() && a.getMonth()===b.getMonth() && a.getDate()===b.getDate();
export const minutesBetween = (a,b)=> Math.round((b.getTime()-a.getTime())/60000);
export const clamp = (n,min,max)=> Math.max(min, Math.min(max,n));
export const dow = ["Вс","Пн","Вт","Ср","Чт","Пт","Сб"];

export function parseLocalDateTime(dateStr, timeStr){
  const [y,m,d] = dateStr.split("-").map(Number);
  const [hh,mm] = timeStr.split(":").map(Number);
  return new Date(y, (m||1)-1, d||1, hh||0, mm||0, 0, 0);
}

export function formatDateHuman(d){
  return `${pad2(d.getDate())}.${pad2(d.getMonth()+1)}.${d.getFullYear()}`;
}
export function formatTimeHuman(d){
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function intersects(aStart,aEnd,bStart,bEnd){
  return aStart < bEnd && bStart < aEnd;
}

export function uid(){
  return crypto.randomUUID?.() || (Math.random().toString(16).slice(2)+Date.now().toString(16));
}

export function monthDaysCount(d){
  const y = d.getFullYear();
  const m = d.getMonth();
  return new Date(y, m+1, 0).getDate();
}

export function sourceMeta(key){
  return SOURCES.find(s=>s.key===key) || SOURCES[0];
}

export function money(n){
  const x = Number(n || 0);
  if (!isFinite(x)) return "0";
  return x.toFixed(2).replace(/\.00$/, "");
}
