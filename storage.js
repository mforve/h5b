export const LS_KEY = "hotel_calendar_pms_v2";

export function loadState(){
  try{
    const raw = localStorage.getItem(LS_KEY);
    if(!raw) return { bookings: [], rates: [] };
    const data = JSON.parse(raw);
    return {
      bookings: Array.isArray(data.bookings) ? data.bookings : [],
      rates: Array.isArray(data.rates) ? data.rates : [],
    };
  }catch{
    return { bookings: [], rates: [] };
  }
}

export function saveState(state){
  try{
    localStorage.setItem(LS_KEY, JSON.stringify(state));
  }catch{}
}

export function exportState(state){
  const blob = new Blob([JSON.stringify(state, null, 2)], {type:"application/json"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const d = new Date();
  const pad2 = (n)=> String(n).padStart(2,"0");
  a.href = url;
  a.download = `hotel-state-${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function importStateFromFile(file){
  const text = await file.text();
  const data = JSON.parse(text);
  const bookings = Array.isArray(data.bookings) ? data.bookings : [];
  const rates = Array.isArray(data.rates) ? data.rates : [];
  return { bookings, rates };
}
